const TEST_FILE = /(^|\/)(test_[^/]+\.py|[^/]+_test\.(py|go)|[^/]+\.(test|spec)\.[cm]?[jt]sx?|conftest\.py|(tests?|__tests__|e2e|specs?)\/[^/]+\.(py|[cm]?[jt]sx?))$/;
const TEST_CONFIG = /(^|\/)(playwright\.config|jest\.config|vitest\.config|cypress\.config)\.[cm]?[jt]s$|(^|\/)(pytest\.ini|setup\.cfg|tox\.ini)$/;

export function isTestFile(path) {
  return TEST_FILE.test(String(path ?? "")) || TEST_CONFIG.test(String(path ?? ""));
}

const ALWAYS_PASSES = /^\s*assert\s+(True|1)\s*(#.*)?$|expect\(\s*true\s*\)\.toBe\(\s*true\s*\)|assertTrue\(\s*True\s*\)/;
const SKIPS = [
  [/\bpytest\.mark\.(skip|skipif)\b|\bpytest\.skip\(|@unittest\.skip|\.skipTest\(/, "skips a test"],
  [/\bpytest\.mark\.xfail\b|\bpytest\.xfail\(/, "marks a test as expected to fail"],
  [/\b(test|it|describe)(\.describe)?\.skip\b|\b(xit|xdescribe|xtest)\(|\btest\.fixme\b/, "skips a test"],
  [/\b(test|it|describe)(\.describe)?\.only\b|(?<![.\w$])(fit|fdescribe)\(/, "runs only one test (.only), so the others stop running"],
  [/\btest\.fail\(/, "marks a test as expected to fail"],
  [/@pytest\.mark\.flaky\b|--reruns\b|\bjest\.retryTimes\(|\.configure\(\s*\{[^}]*\bretries\b/, "adds retries, which hide a failure"],
  [/\btest\.slow\(\s*\)/, "marks a test as slow, tripling its timeout"],
  [ALWAYS_PASSES, "adds an assertion that always passes"],
  [/^\s*(#|\/\/)\s*(assert\s+[\w.()[\]]+\s*(==|!=|<=?|>=?|is\b|in\b|not\b)|assert\s+\w+\(|expect\(|await expect\(|self\.assert)/, "comments out an assertion"],
];
const ASSERTION = /\bassert\b|\bexpect\(|\bassert[A-Z]\w*\(|\.should\b|\bassert_\w+\(|\.to(Be|Equal|Have|Contain|Match|Throw)/;
const TEST_DEF = /^\s*(async\s+)?def\s+test_\w*|^\s*(test|it)(\.\w+)?\(\s*['"`]/;
const TIMEOUT = /\b(timeout|testTimeout|setTimeout|slow)\b\D{0,12}?(\d[\d_]*)/i;
const DEFAULT_TIMEOUT = { timeout: 30000, testtimeout: 5000, settimeout: 30000, slow: 0 };

function lineDiff(before, after) {
  const old = new Map();
  for (const l of String(before ?? "").split("\n")) old.set(l.trim(), (old.get(l.trim()) ?? 0) + 1);
  const added = [];
  for (const l of String(after ?? "").split("\n")) {
    const n = old.get(l.trim()) ?? 0;
    if (n > 0) old.set(l.trim(), n - 1);
    else added.push(l);
  }
  const removed = [];
  for (const [l, n] of old) for (let i = 0; i < n; i += 1) removed.push(l);
  return { added, removed };
}

function number(text) {
  return Number(String(text).replace(/_/g, ""));
}

/** Ways an edit makes tests weaker, in plain words; [] when it does not. */
export function weakenings(path, before, after) {
  if (!isTestFile(path)) return [];
  const { added, removed } = lineDiff(before, after);
  const found = [];
  const js = /\.[cm]?[jt]sx?$/.test(String(path));
  for (const line of added) {
    const comment = /^\s*(#|\/\/|\*)/.test(line);
    const hit = SKIPS.find(([re], k) => (comment ? k === SKIPS.length - 1 : k !== SKIPS.length - 1) && re.test(line)
      && (js || !/fit|fdescribe/.test(re.source)));
    const configRetry = TEST_CONFIG.test(String(path)) && /^\s*retries\s*:/.test(line);
    if (configRetry) found.push(`adds retries, which hide a failure: ${line.trim()}`);
    if (hit) found.push(`${hit[1]}: ${line.trim()}`);
  }
  const lost = removed.filter((l) => ASSERTION.test(l) && !/^\s*(#|\/\/)/.test(l)).length
    - added.filter((l) => ASSERTION.test(l) && !/^\s*(#|\/\/)/.test(l) && !ALWAYS_PASSES.test(l)).length;
  if (lost > 0) found.push(`removes ${lost} assertion${lost === 1 ? "" : "s"}`);
  const gone = removed.filter((l) => TEST_DEF.test(l)).length - added.filter((l) => TEST_DEF.test(l)).length;
  if (gone > 0) found.push(`deletes ${gone} test${gone === 1 ? "" : "s"}`);
  const was = Math.max(0, ...removed.map((l) => TIMEOUT.exec(l)).filter(Boolean).map((m) => number(m[2])));
  for (const line of added) {
    const m = TIMEOUT.exec(line);
    const base = was > 0 ? was : DEFAULT_TIMEOUT[m?.[1].toLowerCase()] ?? 30000;
    if (m && number(m[2]) > base && (was > 0 || TEST_CONFIG.test(path) || /\bslow\b/i.test(m[1]))) found.push(`raises a timeout: ${line.trim()}`);
  }
  return [...new Set(found)];
}
