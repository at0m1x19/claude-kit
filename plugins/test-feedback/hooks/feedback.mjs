import { LONG_OUTPUT_LINES, condense, isTestCommand, isTestFile, runCommand, testPatterns } from "./rules.mjs";

let nudged = new Set();

export function register(on) {
  on("prompt.submit", async ($, e, next) => {
    nudged = new Set();
    return next(e);
  });

  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const ran = await next(e);
    if (ran.deny !== undefined || !isTestCommand(e.command)) return ran;
    const output = ran.isError ? String(ran.text ?? ran.result ?? "") : `${ran.result?.stdout ?? ""}${ran.result?.stderr ? `\n${ran.result.stderr}` : ""}`;
    if (output.split("\n").length <= LONG_OUTPUT_LINES) return ran;
    const logPath = `${(await $.env.get("TMPDIR")) ?? "/tmp"}/claude-kit/test-output-${Date.now()}.log`.replace(/\/{2,}/g, "/");
    await $.fs.write(logPath, output);
    const short = condense(output, logPath);
    if (short === null) return ran;
    const exit = ran.isError ? /^Exit code \d+/.exec(output)?.[0] ?? "Exit code non-zero" : null;
    const stdout = exit ? `${exit}\n${short}` : short;
    const base = ran.isError ? { interrupted: false } : ran.result;
    return { result: { ...base, stdout, stderr: "" }, context: ran.context };
  });

  on("tool.call", { tool: ["Edit", "Write"] }, async ($, e, next) => {
    const ran = await next(e);
    if (ran.deny !== undefined || ran.isError || nudged.has(e.file_path)) return ran;
    nudged.add(e.file_path);
    const note = await relatedTests($, e.file_path);
    return note ? { ...ran, context: [...(ran.context ?? []), note] } : ran;
  });
}

async function relatedTests($, file) {
  const cwd = await $.session.cwd();
  const rel = file.startsWith(`${cwd}/`) ? file.slice(cwd.length + 1) : file;
  let pkg = null;
  try {
    pkg = JSON.parse(await $.fs.read(`${cwd}/package.json`));
  } catch {
    // no package.json: not a JS project
  }
  if (isTestFile(rel)) {
    return `test-feedback: ${rel} is a test file. Run it (${runCommand([rel], pkg)}) before you finish.`;
  }
  const patterns = testPatterns(rel);
  if (patterns.length === 0) return null;
  const found = await $.process.run(["git", "ls-files", "--", ...patterns], { cwd, timeoutMs: 5000 });
  if (found.exitCode !== 0) return null;
  const tests = found.stdout.split("\n").filter(Boolean).slice(0, 5);
  if (tests.length === 0) return null;
  return `test-feedback: tests that cover ${rel}: ${tests.join(", ")}. Run them (${runCommand(tests, pkg)}) before you finish.`;
}
