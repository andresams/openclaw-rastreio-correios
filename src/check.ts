// Runs one round from the terminal (`npm run check`) and prints what the
// automation would deliver: the updates, or NO_REPLY when nothing changed.
// The automation itself calls the rastreio_check tool (scripts/automation.js).
import { fetchTrackingPages } from "./core/browser.js";
import { runRound } from "./core/round.js";

let output = "NO_REPLY";
try {
  const outcome = await runRound({ fetcher: fetchTrackingPages });
  if (outcome.notifications.length > 0) output = outcome.notifications.join("\n\n");
} catch {
  // already in check.log
}
process.stdout.write(`${output}\n`);
