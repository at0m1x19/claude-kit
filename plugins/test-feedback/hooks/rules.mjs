export const LONG_OUTPUT_LINES = 150;
const TAIL_LINES = 25;
const MAX_KEPT = 120;

const LAUNCHER = /^((\S+=\S*|sudo|env|time|nice|command|exec|timeout\s+\S+|npx|bunx|pnpx|uvx|uv run|poetry run|pipenv run|pdm run|hatch run|rye run|pnpm exec|yarn exec|bundle exec|dotenv( -\S+)*( --)?|docker(-compose| compose) (run|exec)( -\S+| --\S+)* \S+)\s+)*/;
const SCRIPT = "test(:[\\w:-]+|-(unit|e2e|integration|ci|all|api|ui|smoke|watch|headed))?";
const RUNNER = new RegExp("^(" + [
  "(\\S*/)?(pytest|py\\.test)", "python[0-9.]* -m (pytest|unittest)", "python[0-9.]* manage\\.py test", "tox( -e \\S*(py|test)\\S*)?(?! -e)",
  "nox( -s \\S*test\\S*)?(?! -s)", "playwright test", "jest", "vitest", "mocha", "ava", "cypress run", "go test", "cargo (test|nextest)",
  "mvn( \\S+)* (test|verify)", "(\\./)?gradlew?( \\S+)* (test|check)\\b", `make( \\S+)* (tests?|check|${SCRIPT})`,
  `(npm|yarn|pnpm|bun)( (-\\S+|--prefix \\S+|-C \\S+|-r|--filter \\S+|workspace \\S+))*( run)? ${SCRIPT}`,
  "bun test", "(pnpm|yarn|bun) (vitest|jest|mocha|playwright test|cypress run)", "rspec", "rake (test|spec)", "node --test",
  "(\\./vendor/bin/)?phpunit", "dotnet test", "swift test", "mix test", "ctest", "deno test",
].join("|") + ")(\\s|$)");

function withoutDataText(command) {
  const lines = String(command ?? "").split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    out.push(lines[i]);
    const doc = /<<-?\s*['"]?([A-Za-z_]\w*)['"]?/.exec(lines[i]);
    if (doc) {
      while (i + 1 < lines.length && lines[i + 1].trim() !== doc[1]) i += 1;
      i += 1;
    }
  }
  return out.join("\n").replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "''");
}

export function isTestCommand(command) {
  return withoutDataText(command)
    .split(/&&|\|\||[;|&\n]/)
    .map((part) => part.trim().replace(/^[({]+\s*/, "").replace(/\s*[)}]+$/, "").replace(LAUNCHER, "").replace(/^\S*\/(?=\S)/, ""))
    .some((part) => RUNNER.test(part));
}

const KEEP = [
  /^=+ (short test summary info|FAILURES|ERRORS) =+$/,
  /^_{3,} .* _{3,}$/,
  /^(FAILED|ERROR|XPASS)\b/,
  /^E\s{2,}/,
  /^\S+\.py:\d+: /,
  /Error\b|Exception\b|Traceback|AssertionError|assert /,
  /^\s*[✘×✗]\s/,
  /^\s*\d+\) \[/,
  /^\s*(Expected|Received|Call log):?/,
  /^\s*at .+:\d+:\d+\)?$/,
  /^--- FAIL|^FAIL\b|^panic:/,
  /(passed|failed|skipped|errors?|flaky)\b.*\bin \d|^\s*\d+ (passed|failed|skipped|flaky)/,
];

/** Keeps failures, errors and the summary of a long test run; null when it is short enough. */
export function condense(output, logPath) {
  const lines = String(output ?? "").split("\n");
  if (lines.length <= LONG_OUTPUT_LINES) return null;
  const tailFrom = lines.length - TAIL_LINES;
  const kept = [];
  let gap = false;
  lines.forEach((line, i) => {
    const keep = i >= tailFrom || KEEP.some((re) => re.test(line));
    if (keep && (kept.length < MAX_KEPT || i >= tailFrom)) {
      if (gap) kept.push("  …");
      kept.push(line);
      gap = false;
    } else {
      gap = true;
    }
  });
  return `[test-feedback: ${lines.length} lines cut to failures, errors and the summary; full output: ${logPath}]\n${kept.join("\n")}`;
}

/** True for a file that is itself a test. */
export function isTestFile(path) {
  const base = String(path).split("/").pop();
  return /^test_.+\.py$|_test\.(py|go)$|\.(test|spec)\.[cm]?[jt]sx?$/.test(base) || /(^|\/)(tests?|__tests__|e2e)\//.test(path) && /\.(py|[cm]?[jt]sx?)$/.test(base);
}

/** git ls-files patterns that find the tests of a source file. */
export function testPatterns(path) {
  const base = String(path).split("/").pop();
  const py = /^(.+)\.py$/.exec(base);
  if (py) return [`*test_${py[1]}.py`, `*${py[1]}_test.py`];
  const js = /^(.+)\.([cm]?[jt]sx?)$/.exec(base);
  if (js) return [`*${js[1]}.test.*`, `*${js[1]}.spec.*`];
  const go = /^(.+)\.go$/.exec(base);
  if (go) return [`*${go[1]}_test.go`];
  return [];
}

/** The command that runs the given test files. */
export function runCommand(files, pkg = null) {
  const list = files.join(" ");
  if (files.every((f) => f.endsWith(".py"))) return `pytest ${list}`;
  if (files.every((f) => f.endsWith(".go"))) return "go test ./...";
  const deps = { ...(pkg?.dependencies ?? {}), ...(pkg?.devDependencies ?? {}) };
  if (deps["@playwright/test"] && files.some((f) => /\.spec\./.test(f) || /(^|\/)e2e\//.test(f))) return `npx playwright test ${list}`;
  if (deps.vitest) return `npx vitest run ${list}`;
  if (deps.jest) return `npx jest ${list}`;
  return `the project's test runner on ${list}`;
}
