import { expect, test } from "claude-code/testing";
import { condense, isTestCommand, isTestFile, runCommand, testPatterns } from "../hooks/rules.mjs";

test("test commands", async () => {
  for (const c of ["pytest tests/api -x", "python -m pytest", "cd web && npx playwright test", "npm test", "npm run test:e2e", "go test ./...", "pnpm vitest run"]) {
    expect(`${c} → ${isTestCommand(c)}`).toBe(`${c} → true`);
  }
  for (const c of ["ls tests", "cat pytest.ini", "pip install pytest-xdist", "git commit -m 'fix test'"]) {
    expect(`${c} → ${isTestCommand(c)}`).toBe(`${c} → false`);
  }
});

test("a long pytest run is cut to failures and the summary", async () => {
  const passing = Array.from({ length: 300 }, (_, i) => `tests/test_api.py::test_case_${i} PASSED`);
  const out = [
    "============================= test session starts ==============================",
    ...passing,
    "=================================== FAILURES ===================================",
    "______________________________ test_login ______________________________",
    "E   AssertionError: expected 200, got 500",
    "tests/test_login.py:42: AssertionError",
    "=========================== short test summary info ============================",
    "FAILED tests/test_login.py::test_login - AssertionError: expected 200, got 500",
    "======================== 1 failed, 300 passed in 12.34s ========================",
  ].join("\n");
  const short = condense(out, "/tmp/log")!;
  expect(short).toContain("full output: /tmp/log");
  expect(short).toContain("E   AssertionError: expected 200, got 500");
  expect(short).toContain("1 failed, 300 passed in 12.34s");
  expect(short).not.toContain("test_case_10 PASSED");
  expect(short.split("\n").length).toBeLessThan(40);
  expect(condense("ok\n1 passed in 0.1s", "/tmp/log")).toBeNull();
});

test("test files and the patterns that find them", async () => {
  expect(isTestFile("tests/test_login.py")).toBe(true);
  expect(isTestFile("web/e2e/login.spec.ts")).toBe(true);
  expect(isTestFile("src/login.py")).toBe(false);
  expect(testPatterns("src/app/login.py")).toEqual(["*test_login.py", "*login_test.py"]);
  expect(testPatterns("web/src/Login.tsx")).toEqual(["*Login.test.*", "*Login.spec.*"]);
  expect(testPatterns("README.md")).toEqual([]);
});

test("run commands", async () => {
  expect(runCommand(["tests/test_login.py"])).toBe("pytest tests/test_login.py");
  expect(runCommand(["e2e/login.spec.ts"], { devDependencies: { "@playwright/test": "1" } })).toBe("npx playwright test e2e/login.spec.ts");
  expect(runCommand(["src/a.test.ts"], { devDependencies: { vitest: "1" } })).toBe("npx vitest run src/a.test.ts");
});

test("more runners, and mentions of a runner are not runs", async () => {
  for (const c of ["make test", "cargo test", "./gradlew test", "python -m unittest", "tox -e py312", "pnpm -r test", "uv run pytest -q", "timeout 600 pytest -x"]) {
    expect(`${c} → ${isTestCommand(c)}`).toBe(`${c} → true`);
  }
  for (const c of ["grep -rn pytest .", "pip install pytest", "cat package.json | grep vitest", "echo pytest"]) {
    expect(`${c} → ${isTestCommand(c)}`).toBe(`${c} → false`);
  }
});

test("fable review: quoted text and heredocs are not test runs; more runners", async () => {
  for (const c of ["git commit -m 'fix; npm test passes'", "make testdata", "tox -e docs", "nox -s lint", "yarn test-utils build", "cat <<EOF > s.sh\nnpm test\nEOF"]) {
    expect(`${JSON.stringify(c)} → ${isTestCommand(c)}`).toBe(`${JSON.stringify(c)} → false`);
  }
  for (const c of ["bundle exec rspec", "node --test", "rake test", "python manage.py test", "docker compose run app pytest"]) {
    expect(`${c} → ${isTestCommand(c)}`).toBe(`${c} → true`);
  }
});
