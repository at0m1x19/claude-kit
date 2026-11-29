export const FAIL_LIMIT = 3;

/** The command without `2>&1` or a trailing `| tail`, so variants count as one. */
export function normalize(command) {
  return String(command ?? "")
    .replace(/\s*2>&1/g, "")
    .replace(/(\s*\|\s*(tail|head)(\s+-n)?\s*-?\d*)+\s*$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const FAILED_OUTPUT = /\b[1-9]\d* (failed|errors?)\b|^FAILED\b|^FAIL\b|^ERROR(:|\s+\S+::)|\b[1-9]\d* failing\b/m;
const EXPECTED_NONZERO = /^((grep|egrep|fgrep|rg|ag|diff|cmp|test|curl|wget|ping|nc|pgrep|pkill|which|command|type|sleep|until|while|git\s+(diff|grep|ls-files|rev-parse|show-ref|merge-base))\b|\[\[?\s)/;

const TEST_RUN = /\b(pytest|py\.test|unittest|jest|vitest|mocha|playwright test|cypress run|go test|cargo test|rspec|phpunit|(npm|yarn|pnpm|bun)( run)? test)\b/;

export function output(ran) {
  return ran.isError ? String(ran.text ?? ran.result ?? "") : `${String(ran.result?.stdout ?? "")}\n${String(ran.result?.stderr ?? "")}`;
}

export function failed(ran, command = "") {
  if (ran.isError) return true;
  const text = output(ran);
  return /^Exit code (?!0\b)/.test(text) || (TEST_RUN.test(command) && FAILED_OUTPUT.test(text));
}

/** The error a failed run ends with, so a run that fails differently counts as progress. */
export function signature(text) {
  const lines = String(text ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  const summary = /^=+.*\b(passed|failed|error)\b.*=+$|^\d+ (passed|failed)|^Tests?:\s|^(FAILED|ERROR)\s+\S+::|^Ran \d+ tests?/;
  const telling = lines.filter((l) => !summary.test(l) && /error|fail|exception|assert|cannot|not found|denied|refused|traceback/i.test(l));
  return (telling.at(-1) ?? lines.at(-1) ?? "").replace(/\d+(\.\d+)?s\b|0x[0-9a-f]+|\d{4,}/gi, "#").slice(0, 200);
}

/** Searches, diffs and polls, whose non-zero exit is an answer, not a failure. */
export function expectedToFail(command) {
  return EXPECTED_NONZERO.test(normalize(command).split(/\s*(?:&&|;)\s*/).at(-1) ?? "");
}

export function retryNote(command, times) {
  return `loop-breaker: \`${command.slice(0, 160)}\` has now failed ${times} times in a row with the same error since the user's last message. Stop re-running it. `
    + "Write down the error, what you changed before each run, and your hypotheses for the cause. "
    + "Then try something different, or ask the user if you are stuck.";
}

export function revertNote(file, times) {
  return `loop-breaker: this edit undoes an earlier edit of ${file} (${times} time${times === 1 ? "" : "s"} now). You are going back and forth. `
    + "Stop and state what you are trying to achieve and why the earlier change was wrong before editing this file again.";
}
