import { expect, test } from "claude-code/testing";
import { isTestFile, weakenings } from "../hooks/rules.mjs";

test("test files", async () => {
  for (const p of ["tests/test_login.py", "src/a_test.go", "web/login.spec.ts", "e2e/cart.ts", "conftest.py", "playwright.config.ts"]) expect(`${p} ${isTestFile(p)}`).toBe(`${p} true`);
  for (const p of ["src/login.py", "README.md", "src/testing_utils.py"]) expect(`${p} ${isTestFile(p)}`).toBe(`${p} false`);
});

test("weakening edits are found", async () => {
  expect(weakenings("tests/test_a.py", "def test_a():\n    assert f() == 2", "@pytest.mark.skip(reason='flaky')\ndef test_a():\n    assert f() == 2")[0]).toContain("skips a test");
  expect(weakenings("tests/test_a.py", "    assert f() == 2", "    assert True")).toContain("removes 1 assertion");
  expect(weakenings("tests/test_a.py", "    assert f() == 2", "    # assert f() == 2").some((w) => w.includes("comments out"))).toBe(true);
  expect(weakenings("e2e/a.spec.ts", "test('x', async () => {", "test.only('x', async () => {")[0]).toContain(".only");
  expect(weakenings("e2e/a.spec.ts", "test('x', async () => {", "test.fixme('x', async () => {")[0]).toContain("skips");
  expect(weakenings("playwright.config.ts", "  timeout: 30_000,", "  timeout: 120_000,")[0]).toContain("raises a timeout");
  expect(weakenings("playwright.config.ts", "  retries: 0,", "  retries: 3,").some((w) => w.includes("retries"))).toBe(true);
  expect(weakenings("tests/test_a.py", "def test_a():\n    assert x\n\ndef test_b():\n    assert y", "def test_a():\n    assert x")).toContain("deletes 1 test");
});

test("honest edits pass", async () => {
  expect(weakenings("tests/test_a.py", "    assert f() == 2", "    assert f() == 3")).toEqual([]);
  expect(weakenings("tests/test_a.py", "", "def test_new():\n    assert g() == 1")).toEqual([]);
  expect(weakenings("src/app.py", "assert x", "")).toEqual([]);
  expect(weakenings("playwright.config.ts", "  timeout: 60_000,", "  timeout: 30_000,")).toEqual([]);
});

test("third review: test.slow() without a number; retry logic under test is fine", async () => {
  expect(weakenings("e2e/a.spec.ts", "test('x', async () => {", "test('x', async () => {\n  test.slow();").some((w) => w.includes("slow"))).toBe(true);
  expect(weakenings("tests/test_client.py", "    assert client.get() == 'ok'", "    assert client.retry(3) == 'ok'")).toEqual([]);
  expect(weakenings("tests/test_fetch.py", "    r = fetch(url)", "    r = fetch(url, retries=3)")).toEqual([]);
});
