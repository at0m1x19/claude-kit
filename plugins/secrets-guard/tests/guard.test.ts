import { expect, test } from "claude-code/testing";

function setup(on, answer = "Deny") {
  const seen = { asked: [] as string[], ran: [] as string[] };
  on("env.get", () => ({ value: "/Users/me" }));
  on("tool.call", ($, e) => {
    if (e.tool === "AskUserQuestion") {
      const q = e.questions[0].question;
      seen.asked.push(q);
      return { result: { answers: { [q]: answer } } };
    }
    seen.ran.push(e.tool);
    return { result: "ok" };
  });
  return seen;
}

test("reading .env asks and is refused on Deny", async ($, on) => {
  const seen = setup(on);
  const out = await $.tool.call({ tool: "Read", file_path: "/repo/.env" });
  expect(out.deny).toContain("did not allow");
  expect(seen.asked[0]).toContain(".env");
  expect(seen.ran.length).toBe(0);
});

test("Allow lets it through once", async ($, on) => {
  const seen = setup(on, "Allow");
  expect(await $.tool.call({ tool: "Bash", command: "cat .env" })).toEqual({ result: "ok" });
  expect(seen.ran).toEqual(["Bash"]);
});

test("writing a literal token asks", async ($, on) => {
  const seen = setup(on);
  const out = await $.tool.call({ tool: "Write", file_path: "/repo/config.py", content: `KEY = "sk-ant-${"x".repeat(30)}"` });
  expect(out.deny).toBeDefined();
  expect(seen.asked[0]).toContain("Anthropic API key");
});

test("ordinary calls pass without a question", async ($, on) => {
  const seen = setup(on);
  expect(await $.tool.call({ tool: "Read", file_path: "/repo/src/app.py" })).toEqual({ result: "ok" });
  expect(await $.tool.call({ tool: "Edit", file_path: "/repo/src/app.py", old_string: "a", new_string: "b" })).toEqual({ result: "ok" });
  expect(await $.tool.call({ tool: "Bash", command: "pytest -x" })).toEqual({ result: "ok" });
  expect(seen.asked.length).toBe(0);
});
