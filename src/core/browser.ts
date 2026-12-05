import { spawn } from "node:child_process";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parseEvents, trackingUrl } from "./events.js";
import { dataDir } from "./store.js";
import type { FetchResult } from "./types.js";

// linkcorreios only releases the tracking data after a Cloudflare Turnstile
// widget resolves in the page. Turnstile rejects headless Chrome, so this
// drives a regular Chrome window (under Xvfb when the host has no display)
// through the DevTools protocol and reads the result from the DOM.
//
// The debugging port is fixed on purpose: with --remote-debugging-port=0 Chrome
// sets navigator.webdriver and Turnstile answers "Verification failed".

const LAUNCH_TIMEOUT_MS = 20_000;
const CDP_TIMEOUT_MS = 15_000;
const BROWSER_LOCK_WAIT_MS = 150_000;
const BROWSER_LOCK_STALE_MS = 10 * 60_000;

export interface BrowserOptions {
  chromeBin: string;
  profileDir: string;
  /** Unprivileged user that owns the Chrome process when the caller is root. */
  runAsUser?: string;
  runAsHome?: string;
  xvfb: boolean;
  debugPort: number;
  pageTimeoutMs: number;
}

export function resolveBrowserOptions(env: NodeJS.ProcessEnv = process.env): BrowserOptions {
  const mac = process.platform === "darwin";
  const root = process.getuid?.() === 0;
  const runAsHome = env.RASTREIO_CHROME_HOME ?? "/var/lib/rastreio-correios";
  return {
    chromeBin:
      env.RASTREIO_CHROME_BIN ??
      (mac ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : "google-chrome"),
    profileDir: env.RASTREIO_CHROME_PROFILE ?? (root ? join(runAsHome, "profile") : join(dataDir(), "chrome-profile")),
    // Chrome refuses to keep its sandbox as root, and the page loads third-party scripts.
    runAsUser: root ? (env.RASTREIO_CHROME_USER ?? "rastreio") : undefined,
    runAsHome: root ? runAsHome : undefined,
    xvfb: !mac && !env.DISPLAY,
    debugPort: Number(env.RASTREIO_CHROME_PORT ?? 9338),
    pageTimeoutMs: 60_000,
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type CdpParams = Record<string, unknown>;

class Cdp {
  private nextId = 0;
  private readonly pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private readonly handlers = new Map<string, (params: any) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (message) => {
      const data = JSON.parse(String(message.data));
      if (data.id === undefined) {
        this.handlers.get(data.method)?.(data.params);
        return;
      }
      const waiter = this.pending.get(data.id);
      if (!waiter) return;
      this.pending.delete(data.id);
      if (data.error) waiter.reject(new Error(data.error.message));
      else waiter.resolve(data.result);
    });
    socket.addEventListener("close", () => {
      for (const waiter of this.pending.values()) waiter.reject(new Error("conexão com o Chrome encerrada"));
      this.pending.clear();
    });
  }

  static connect(url: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      socket.addEventListener("open", () => resolve(new Cdp(socket)), { once: true });
      socket.addEventListener("error", () => reject(new Error("não consegui conectar ao Chrome")), { once: true });
    });
  }

  send<T = any>(method: string, params: CdpParams = {}): Promise<T> {
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`o Chrome não respondeu a ${method}`));
      }, CDP_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  on(event: string, handler: (params: any) => void): void {
    this.handlers.set(event, handler);
  }

  close(): void {
    this.socket.close();
  }
}

/** Only the tracking site and the Turnstile challenge load; ads and analytics stay out. */
export function isAllowedUrl(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return true;
  const host = url.hostname;
  return host === "linkcorreios.com.br" || host.endsWith(".linkcorreios.com.br") || host === "challenges.cloudflare.com";
}

interface BrowserSession {
  page: Cdp;
  close: () => Promise<void>;
}

async function launch(options: BrowserOptions): Promise<BrowserSession> {
  let argv = [
    options.chromeBin,
    `--remote-debugging-port=${options.debugPort}`,
    `--user-data-dir=${options.profileDir}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1280,900",
    "about:blank",
  ];
  if (options.xvfb) argv = ["xvfb-run", "-a", "-s", "-screen 0 1280x900x24", ...argv];
  if (options.runAsUser) argv = ["runuser", "-u", options.runAsUser, "--", ...argv];
  else await mkdir(dirname(options.profileDir), { recursive: true, mode: 0o700 });

  const debugUrl = `http://127.0.0.1:${options.debugPort}`;
  const browserInfo = (): Promise<{ webSocketDebuggerUrl: string } | undefined> =>
    fetch(`${debugUrl}/json/version`).then(
      (response) => response.json() as Promise<{ webSocketDebuggerUrl: string }>,
      () => undefined,
    );
  if (await browserInfo()) throw new Error(`a porta ${options.debugPort} já está em uso por outro Chrome`);

  const child = spawn(argv[0], argv.slice(1), {
    detached: true,
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, ...(options.runAsHome ? { HOME: options.runAsHome } : {}) },
  });
  let stderrTail = "";
  child.stderr.on("data", (chunk) => {
    stderrTail = (stderrTail + String(chunk)).slice(-2000);
  });
  let exited = false;
  let spawnError: Error | undefined;
  child.once("exit", () => {
    exited = true;
  });
  child.once("error", (error) => {
    spawnError = error;
    exited = true;
  });

  const kill = () => {
    if (exited || child.pid === undefined) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  };

  try {
    let browser: { webSocketDebuggerUrl: string } | undefined;
    const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
    while (!browser) {
      if (exited) {
        const reason = spawnError?.message ?? stderrTail.trim().split("\n").at(-1) ?? "sem mensagem";
        throw new Error(`o Chrome não iniciou: ${reason}`);
      }
      if (Date.now() > deadline) throw new Error("o Chrome não abriu a porta de depuração a tempo");
      await sleep(200);
      browser = await browserInfo();
    }
    const browserUrl = browser.webSocketDebuggerUrl;
    const target = (await fetch(`${debugUrl}/json/new?about:blank`, { method: "PUT" }).then((response) =>
      response.json(),
    )) as { webSocketDebuggerUrl: string };
    const page = await Cdp.connect(target.webSocketDebuggerUrl);
    await page.send("Page.enable");
    page.on("Fetch.requestPaused", ({ requestId, request }) => {
      const reply = isAllowedUrl(request.url)
        ? page.send("Fetch.continueRequest", { requestId })
        : page.send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" });
      reply.catch(() => {});
    });
    await page.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });

    return {
      page,
      close: async () => {
        // A clean exit lets Chrome flush the session cookie that spares the next challenge.
        try {
          const control = await Cdp.connect(browserUrl);
          await control.send("Browser.close").catch(() => {});
          control.close();
        } catch {
          // fall through to the kill below
        }
        page.close();
        const deadline = Date.now() + 5_000;
        while (!exited && Date.now() < deadline) await sleep(100);
        kill();
      },
    };
  } catch (error) {
    kill();
    throw error;
  }
}

const PROBE = `(() => {
  const all = [...document.querySelectorAll("ul.linha_status")];
  const history = all.filter((list) => !list.closest(".card-header"));
  return JSON.stringify({
    href: location.href,
    ready: document.readyState,
    challenge: !!document.querySelector(".cf-turnstile"),
    items: (history.length ? history : all).map((list) =>
      [...list.querySelectorAll("li")].map((item) => item.textContent.replace(/\\s+/g, " ").trim()).filter(Boolean),
    ),
  });
})()`;

interface PageProbe {
  href: string;
  ready: string;
  challenge: boolean;
  items: string[][];
}

async function fetchOne(page: Cdp, code: string, timeoutMs: number): Promise<FetchResult> {
  await page.send("Page.navigate", { url: trackingUrl(code) });
  const deadline = Date.now() + timeoutMs;
  let sawChallenge = false;
  let settledPolls = 0;
  while (Date.now() < deadline) {
    await sleep(500);
    // Evaluation fails while the challenge form is being submitted; just poll again.
    const probe = await page
      .send("Runtime.evaluate", { expression: PROBE, returnByValue: true })
      .then((reply): PageProbe | undefined => (reply.result?.value ? JSON.parse(reply.result.value) : undefined))
      .catch(() => undefined);
    if (!probe || !probe.href.includes(code)) {
      settledPolls = 0;
      continue;
    }
    if (probe.items.length > 0) {
      const events = parseEvents(probe.items);
      if (events.length === 0) return { ok: false, error: "a estrutura da página de rastreio mudou" };
      return { ok: true, events };
    }
    if (probe.challenge) {
      sawChallenge = true;
      settledPolls = 0;
      continue;
    }
    // No challenge and no events for a few seconds: the object has no events yet.
    if (probe.ready === "complete" && ++settledPolls >= 8) return { ok: true, events: [] };
  }
  return {
    ok: false,
    error: sawChallenge
      ? "o desafio do Cloudflare não foi resolvido a tempo"
      : "a página de rastreio não carregou a tempo",
  };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** One Chrome per profile: the scheduled check and the agent tools take turns. */
async function acquireBrowserLock(): Promise<() => Promise<void>> {
  await mkdir(dataDir(), { recursive: true, mode: 0o700 });
  const path = join(dataDir(), "browser.lock");
  const deadline = Date.now() + BROWSER_LOCK_WAIT_MS;
  for (;;) {
    try {
      const handle = await open(path, "wx");
      await handle.writeFile(String(process.pid));
      await handle.close();
      return () => rm(path, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
    const holder = Number(await readFile(path, "utf8").catch(() => ""));
    const age = await stat(path).then((s) => Date.now() - s.mtimeMs, () => 0);
    if ((holder && !isAlive(holder)) || age > BROWSER_LOCK_STALE_MS) {
      await rm(path, { force: true });
      continue;
    }
    if (Date.now() > deadline) throw new Error("outra consulta de rastreio ainda está em andamento");
    await sleep(1000);
  }
}

/** Opens one Chrome, reads the tracking page of each code in turn, and closes it. */
export async function fetchTrackingPages(
  codes: string[],
  overrides: Partial<BrowserOptions> = {},
): Promise<Map<string, FetchResult>> {
  const results = new Map<string, FetchResult>();
  if (codes.length === 0) return results;
  const options = { ...resolveBrowserOptions(), ...overrides };
  let release: (() => Promise<void>) | undefined;
  let session: BrowserSession | undefined;
  try {
    release = await acquireBrowserLock();
    session = await launch(options);
    for (const [index, code] of codes.entries()) {
      if (index > 0) await sleep(1500);
      results.set(code, await fetchOne(session.page, code, options.pageTimeoutMs));
    }
  } catch (error) {
    for (const code of codes) {
      if (!results.has(code)) results.set(code, { ok: false, error: messageOf(error) });
    }
  } finally {
    await session?.close();
    await release?.();
  }
  return results;
}
