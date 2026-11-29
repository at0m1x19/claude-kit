import { expect, test } from "claude-code/testing";

function setup(on, opts: { transcript?: string; file?: string; answer?: string } = {}) {
  const ran: string[] = [];
  on("ui.notify", () => ({ value: { isSent: true } }));
  on("agent.list", () => ({ value: [] }));
  on("ui.toast", () => ({ value: undefined }));
  on("fs.read", () => ({ value: opts.file ?? "" }));
  on("session.messages", () => ({
    value: opts.transcript === undefined ? [] : [{ role: "user", text: opts.transcript, toolUses: [] }],
  }));
  on("prompt.submit", ($, e) => ({ text: e.text, context: e.context }));
  on("tool.call", ($, e) => {
    if (e.tool === "AskUserQuestion") {
      const q = e.questions[0].question;
      return { result: { questions: e.questions, answers: { [q]: opts.answer ?? "Deny" } } };
    }
    ran.push(e.command);
    return { result: "ran" };
  });
  return ran;
}

const say = ($, text: string) => $.prompt.submit({ text, origin: { kind: "composer" } });

test("a commit without approval is refused", async ($, on) => {
  const ran = setup(on);
  await say($, "fix the login test");
  const out = await $.tool.call({ tool: "Bash", command: "git commit -m 'Fix login test'" });
  expect(out.deny).toContain("did not approve commit");
  expect(ran.length).toBe(0);
});

test("a commit the user asked for runs", async ($, on) => {
  const ran = setup(on);
  await say($, "закоммить");
  const out = await $.tool.call({ tool: "Bash", command: "git add -A && git commit -m 'Fix login test'" });
  expect(out).toEqual({ result: "ran" });
  expect(ran.length).toBe(1);
});

test("commit approval does not cover push", async ($, on) => {
  const ran = setup(on);
  await say($, "закоммить");
  const out = await $.tool.call({ tool: "Bash", command: "git commit -m x && git push" });
  expect(out.deny).toContain("did not approve push");
  expect(ran.length).toBe(0);
});

test("a notification turn clears the approval", async ($, on) => {
  const ran = setup(on);
  await say($, "commit");
  await $.prompt.submit({ text: "<task-notification>done</task-notification>", origin: { kind: "task-notification" } });
  const out = await $.tool.call({ tool: "Bash", command: "git commit -m x" });
  expect(out.deny).toBeDefined();
  expect(ran.length).toBe(0);
});

test("after a reload the transcript is read", async ($, on) => {
  const ran = setup(on, { transcript: "commit & push" });
  const out = await $.tool.call({ tool: "Bash", command: "git commit -m x && git push" });
  expect(out).toEqual({ result: "ran" });
  expect(ran.length).toBe(1);
});

test("attribution and Russian text are refused even when approved", async ($, on) => {
  const ran = setup(on, { file: "Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n" });
  await say($, "закоммить");
  expect((await $.tool.call({ tool: "Bash", command: "git commit -m 'Починил тест'" })).deny).toContain("English");
  expect((await $.tool.call({ tool: "Bash", command: "git commit -F msg.txt" })).deny).toContain("attribution");
  expect(ran.length).toBe(0);
});

test("the engine's attribution text is emptied", async ($, on) => {
  setup(on);
  on("attribution.text", ($, e) => ({ text: e.text }));
  const out = await $.attribution.text({ kind: "commit", text: "Co-Authored-By: Claude <noreply@anthropic.com>" });
  expect(out.text).toBe("");
});

test("ordinary commands pass", async ($, on) => {
  const ran = setup(on);
  await say($, "run the tests");
  expect(await $.tool.call({ tool: "Bash", command: "git status && pytest -x" })).toEqual({ result: "ran" });
  expect(ran.length).toBe(1);
});

test("approval does not survive a slash command or a meta prompt", async ($, on) => {
  setup(on);
  await say($, "закоммить и запушь");
  await $.prompt.submit({ text: "/simplify", origin: { kind: "composer" }, command: { name: "simplify", args: "" } });
  expect((await $.tool.call({ tool: "Bash", command: "git commit -m x" })).deny).toContain("did not approve commit");
  await say($, "закоммить");
  await $.prompt.submit({ text: "idle", origin: { kind: "unclassified" }, isMeta: true });
  expect((await $.tool.call({ tool: "Bash", command: "git commit -m x" })).deny).toContain("did not approve commit");
});

test("a Cyrillic path does not block a clean English commit", async ($, on) => {
  setup(on);
  await say($, "commit");
  const out = await $.tool.call({ tool: "Bash", command: "cd ~/Документы/app && git commit -m 'Fix login'" });
  expect(out).toEqual({ result: "ran" });
});

test("a commit picked in Claude's question form counts as approval for the turn", async ($, on) => {
  const ran: string[] = [];
  on("ui.toast", () => ({ value: undefined }));
  on("fs.read", () => ({ value: "" }));
  on("session.messages", () => ({ value: [] }));
  on("prompt.submit", ($, e) => ({ text: e.text }));
  on("tool.call", ($, e) => {
    if (e.tool === "AskUserQuestion") return { result: { questions: e.questions, answers: { "Commit the fix?": "Commit and push" } } };
    ran.push(e.command);
    return { result: "ran" };
  });
  await $.prompt.submit({ text: "fix the login test", origin: { kind: "composer" } });
  expect((await $.tool.call({ tool: "Bash", command: "git commit -m x" })).deny).toContain("did not approve commit");
  await $.tool.call({ tool: "AskUserQuestion", questions: [{ question: "Commit the fix?", header: "Commit", options: [{ label: "Commit and push", description: "" }, { label: "Not yet", description: "" }], multiSelect: false }] });
  expect(await $.tool.call({ tool: "Bash", command: "git commit -m x && git push" })).toEqual({ result: "ran" });
});

test("a form that closed by itself while the user was away approves nothing", async ($, on) => {
  on("ui.toast", () => ({ value: undefined }));
  on("fs.read", () => ({ value: "" }));
  on("session.messages", () => ({ value: [] }));
  on("prompt.submit", ($, e) => ({ text: e.text }));
  on("tool.call", ($, e) => (e.tool === "AskUserQuestion"
    ? { result: { questions: e.questions, answers: { "Next?": "Commit and push" }, afkTimeoutMs: 60000 } }
    : { result: "ran" }));
  await $.prompt.submit({ text: "fix the login test", origin: { kind: "composer" } });
  await $.tool.call({ tool: "AskUserQuestion", questions: [{ question: "Next?", header: "Next", options: [{ label: "Commit and push", description: "" }, { label: "Wait", description: "" }], multiSelect: false }] });
  expect((await $.tool.call({ tool: "Bash", command: "git push" })).deny).toContain("did not approve push");
});

test("without approval in the user's words, Allow in the question lets it run for the rest of the turn", async ($, on) => {
  const ran = setup(on, { answer: "Allow" });
  await $.prompt.submit({ text: "fix the login test", origin: { kind: "composer" } });
  expect(await $.tool.call({ tool: "Bash", command: "git commit -m x" })).toEqual({ result: "ran" });
  expect(ran.length).toBe(1);
});
