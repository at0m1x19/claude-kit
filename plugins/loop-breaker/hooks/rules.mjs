export const FAIL_LIMIT = 3;

/** A command with noise removed, so `pytest -x | tail -20` and `pytest -x 2>&1` count as the same run. */
export function normalize(command) {
  return String(command ?? "")
    .replace(/\s*2>&1/g, "")
    .replace(/(\s*\|\s*(tail|head)(\s+-n)?\s*-?\d*)+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const FAILED_OUTPUT = /\b[1-9]\d* (failed|errors?)\b|^FAILED\b|^FAIL\b|^ERROR\b|\b[1-9]\d* failing\b/m;
const EXPECTED_NONZERO = /^(grep|egrep|fgrep|rg|ag|diff|cmp|test|\[|\[\[|curl|wget|ping|nc|pgrep|pkill|which|command|type|sleep|until|while|git\s+(diff|grep|ls-files|rev-parse|show-ref|merge-base))\b/;

export function failed(ran) {
  if (ran.isError) return true;
  const text = `${String(ran.result?.stdout ?? "")}\n${String(ran.result?.stderr ?? "")}`;
  return /^Exit code (?!0\b)/.test(text) || FAILED_OUTPUT.test(text);
}

/** Commands whose non-zero exit is an answer rather than a failure: searches, diffs, health polls. */
export function expectedToFail(command) {
  return EXPECTED_NONZERO.test(normalize(command));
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
