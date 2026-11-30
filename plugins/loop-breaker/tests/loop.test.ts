import { expect, test } from "claude-code/testing";
import { normalize } from "../hooks/rules.mjs";

test("normalize", async () => {
  expect(normalize("pytest -x  2>&1 | tail -20")).toBe("pytest -x");
});

function setup(on) {
  const seen = { notified: 0 };
  on("ui.notify", () => {
    seen.notified += 1;
    return { value: { isSent: true } };
  });
  on("prompt.submit", ($, e) => ({ text: e.text }));
  on("tool.call", ($, e) => (e.tool === "Bash" ? { isError: true, result: "Exit code 1", text: "Exit code 1" } : { result: { ok: true } }));
  return seen;
}

test("the third failure of the same command adds a stop note without a notification", async ($, on) => {
  const seen = setup(on);
  for (let i = 1; i <= 2; i += 1) {
    const out = await $.tool.call({ tool: "Bash", command: "pytest -x | tail -20" });
    expect(out.context).toBeUndefined();
  }
  const third = await $.tool.call({ tool: "Bash", command: "pytest -x 2>&1" });
  expect(third.context?.[0]).toContain("failed 3 times");
  expect(seen.notified).toBe(0);
  await $.prompt.submit({ text: "try again", origin: { kind: "composer" } });
  expect((await $.tool.call({ tool: "Bash", command: "pytest -x" })).context).toBeUndefined();
});

test("undoing an earlier edit is pointed out", async ($, on) => {
  setup(on);
  await $.tool.call({ tool: "Edit", file_path: "/r/a.py", old_string: "x = 1", new_string: "x = 2" });
  const back = await $.tool.call({ tool: "Edit", file_path: "/r/a.py", old_string: "x = 2", new_string: "x = 1" });
  expect(back.context?.[0]).toContain("undoes an earlier edit");
});

test("a changing error is progress; searches and debug-line removal are not loops", async ($, on) => {
  let n = 0;
  on("ui.notify", () => ({ value: { isSent: true } }));
  on("prompt.submit", ($, e) => ({ text: e.text }));
  on("tool.call", ($, e) => {
    if (e.tool !== "Bash") return { result: { ok: true } };
    n += 1;
    return { isError: true, result: `Exit code 1\nE   AssertionError: case ${n}`, text: `Exit code 1\nE   AssertionError: case ${n}` };
  });
  for (let i = 0; i < 3; i += 1) {
    const out = await $.tool.call({ tool: "Bash", command: "pytest tests/x.py" });
    expect(out.context).toBeUndefined();
  }
  for (let i = 0; i < 3; i += 1) expect((await $.tool.call({ tool: "Bash", command: "grep -rn foo src" })).context).toBeUndefined();
  await $.tool.call({ tool: "Edit", file_path: "/r/d.py", old_string: "x = 1", new_string: "x = 1\nprint(x)" });
  const cleanup = await $.tool.call({ tool: "Edit", file_path: "/r/d.py", old_string: "x = 1\nprint(x)", new_string: "x = 1" });
  expect(cleanup.context).toBeUndefined();
});
