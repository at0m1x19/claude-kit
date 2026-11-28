export const FAIL_LIMIT = 3;

/** A command with noise removed, so `pytest -x | tail -20` and `pytest -x 2>&1` count as the same run. */
export function normalize(command) {
  return String(command ?? "")
    .replace(/\s*2>&1/g, "")
    .replace(/\s*\|\s*(tail|head)(\s+-n)?\s*-?\d*\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function failed(ran) {
  if (ran.isError) return true;
  return /^Exit code [1-9]/.test(String(ran.result?.stdout ?? ""));
}

export function retryNote(command, times) {
  return `loop-breaker: \`${command.slice(0, 160)}\` has now failed ${times} times since the user's last message. Stop re-running it. `
    + "Write down the error, what you changed before each run, and your hypotheses for the cause. "
    + "Then try something different, or ask the user if you are stuck.";
}

export function revertNote(file, times) {
  return `loop-breaker: this edit undoes an earlier edit of ${file} (${times} time${times === 1 ? "" : "s"} now). You are going back and forth. `
    + "Stop and state what you are trying to achieve and why the earlier change was wrong before editing this file again.";
}
