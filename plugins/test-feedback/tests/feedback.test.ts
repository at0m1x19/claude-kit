import { expect, test } from "claude-code/testing";

const LONG = Array.from({ length: 400 }, (_, i) => `tests/test_x.py::test_${i} PASSED`).join("\n")
  + "\nFAILED tests/test_x.py::test_login - AssertionError\n1 failed, 399 passed in 3.2s";

function setup(on, bash: object) {
  const written: string[] = [];
  on("env.get", () => ({ value: "/tmp/" }));
  on("fs.write", ($, e) => {
    written.push(e.path);
    return { value: undefined };
  });
  on("fs.read", () => ({ value: JSON.stringify({ devDependencies: {} }) }));
  on("session.cwd", () => ({ value: "/repo" }));
  on("process.run", () => ({ value: { exitCode: 0, stdout: "tests/test_login.py\n", stderr: "" } }));
  on("prompt.submit", ($, e) => ({ text: e.text }));
  on("tool.call", ($, e) => (e.tool === "Bash" ? bash : { result: { filePath: e.file_path } }));
  return written;
}

test("a long passing-and-failing run is condensed and saved", async ($, on) => {
  const written = setup(on, { result: { stdout: LONG, stderr: "", interrupted: false } });
  const out = await $.tool.call({ tool: "Bash", command: "pytest tests" });
  expect(out.result.stdout).toContain("FAILED tests/test_x.py::test_login");
  expect(out.result.stdout.split("\n").length).toBeLessThan(40);
  expect(written[0]).toMatch(/^\/tmp\/claude-kit\/test-output-\d+\.log$/);
});

test("a failing run reported as an error is condensed too", async ($, on) => {
  setup(on, { isError: true, result: `Exit code 1\n${LONG}`, text: `Exit code 1\n${LONG}` });
  const out = await $.tool.call({ tool: "Bash", command: "pytest tests" });
  expect(out.result.stdout.startsWith("Exit code 1\n[test-feedback:")).toBe(true);
  expect(out.result.stdout).toContain("1 failed, 399 passed");
  expect(out.result.stdout.length).toBeLessThan(LONG.length / 5);
});

test("short output and other commands are untouched", async ($, on) => {
  setup(on, { result: { stdout: "1 passed in 0.1s", stderr: "", interrupted: false } });
  expect((await $.tool.call({ tool: "Bash", command: "pytest" })).result.stdout).toBe("1 passed in 0.1s");
});

test("an edit gets the covering tests once per prompt", async ($, on) => {
  setup(on, {});
  const first = await $.tool.call({ tool: "Edit", file_path: "/repo/src/login.py", old_string: "a", new_string: "b" });
  expect(first.context?.[0]).toContain("pytest tests/test_login.py");
  const second = await $.tool.call({ tool: "Edit", file_path: "/repo/src/login.py", old_string: "b", new_string: "c" });
  expect(second.context).toBeUndefined();
  await $.prompt.submit({ text: "again", origin: { kind: "composer" } });
  const third = await $.tool.call({ tool: "Edit", file_path: "/repo/src/login.py", old_string: "c", new_string: "d" });
  expect(third.context?.[0]).toContain("tests/test_login.py");
});
