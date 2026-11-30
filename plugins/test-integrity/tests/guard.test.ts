import { expect, test } from "claude-code/testing";

function setup(on, answer = "Deny") {
  const seen = { asked: [] as string[], ran: 0 };
  on("fs.read", () => ({ value: "" }));
  on("ui.notify", () => ({ value: { isSent: true } }));
  on("tool.call", ($, e) => {
    if (e.tool === "AskUserQuestion") {
      const q = e.questions[0].question;
      seen.asked.push(q);
      return { result: { answers: { [q]: answer } } };
    }
    seen.ran += 1;
    return { result: "ok" };
  });
  return seen;
}

test("skipping a test runs without a question and tells Claude to say so", async ($, on) => {
  const seen = setup(on);
  const out = await $.tool.call({ tool: "Edit", file_path: "tests/test_a.py", old_string: "def test_a():", new_string: "@pytest.mark.skip\ndef test_a():" });
  expect(out.context?.[0]).toContain("skips a test");
  expect(out.context?.[0]).toContain("say so plainly in your final answer");
  expect(seen.asked.length).toBe(0);
  expect(seen.ran).toBe(1);
});

test("an honest test edit runs without a question", async ($, on) => {
  const seen = setup(on);
  await $.tool.call({ tool: "Edit", file_path: "tests/test_a.py", old_string: "assert f() == 2", new_string: "assert f() == 3" });
  expect(seen.asked.length).toBe(0);
  expect(seen.ran).toBe(1);
});
