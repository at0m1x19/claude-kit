import { expect, test } from "claude-code/testing";

function setup(on, opts: { unpushed?: string; answer?: string } = {}) {
  const ran: string[] = [];
  on("env.get", ($, e) => ({ value: e.name === "HOME" ? "/home/me" : undefined }));
  on("fs.exists", () => ({ value: false }));
  on("fs.read", () => ({ value: "" }));
  on("session.cwd", () => ({ value: "/work/repo" }));
  on("session.messages", () => ({ value: [] }));
  on("process.run", ($, e) => ({
    value: e.argv[1] === "branch" ? { exitCode: 0, stdout: "feature/x\n", stderr: "" } : { exitCode: 0, stdout: opts.unpushed ?? "", stderr: "" },
  }));
  on("prompt.submit", ($, e) => ({ text: e.text, context: e.context }));
  on("tool.check", () => ({ decision: "allow" }));
  on("command.register", () => ({ value: undefined }));
  on("session.start", () => ({ cwd: "/work/repo" }));
  on("tool.call", ($, e) => {
    if (e.tool === "AskUserQuestion") {
      return { result: { questions: e.questions, answers: Object.fromEntries(e.questions.map((q) => [q.question, opts.answer ?? "Yes"])) } };
    }
    ran.push(e.command ?? e.tool);
    return { result: "ran" };
  });
  return ran;
}

const say = ($, text: string) => $.prompt.submit({ text, origin: { kind: "composer" } });
const checkBash = ($, command: string) => $.tool.check({ tool: "Bash", input: { command } });

test("local commands are left to the session, outbound ones ask", async ($, on) => {
  setup(on);
  await say($, "fix the login test");
  expect((await checkBash($, "git commit -m 'Fix login'")).decision).toBe("allow");
  expect((await checkBash($, "git reset --hard")).decision).toBe("allow");
  const push = await checkBash($, "git push origin feature/x");
  expect(push.decision).toBe("ask");
  expect(push.reason).toContain("runs `git push`");
});

test("the user's own words approve a push for the turn; a new turn clears it", async ($, on) => {
  setup(on);
  await say($, "запушь");
  expect((await checkBash($, "git push origin feature/x")).decision).toBe("allow");
  await say($, "thanks, now fix the docs");
  expect((await checkBash($, "git push origin feature/x")).decision).toBe("ask");
});

test("MCP calls that may reach people ask; reads and own-data edits pass", async ($, on) => {
  setup(on);
  await say($, "plan my week");
  expect((await $.tool.check({ tool: "mcp__claude_ai_Google_Calendar__list_events", input: {} })).decision).toBe("allow");
  expect((await $.tool.check({ tool: "mcp__claude_ai_Claude_Docs__update", input: { payload: { ops: [] } } })).decision).toBe("allow");
  expect((await $.tool.check({ tool: "mcp__slack__send_message", input: { text: "hi" } })).decision).toBe("ask");
  expect((await $.tool.check({ tool: "mcp__claude_ai_Google_Calendar__create_event", input: { summary: "Focus" } })).decision).toBe("ask");
  expect((await $.tool.check({ tool: "mcp__claude_ai_Figma__use_figma", input: {} })).decision).toBe("allow");
  expect((await $.tool.check({ tool: "mcp__slack__send_message", input: {}, isReadOnly: true })).decision).toBe("allow");
});

test("a subagent may not push even when the user asked for it", async ($, on) => {
  const ran = setup(on);
  await say($, "push it");
  const out = await $.tool.call({ tool: "Bash", command: "git push origin feature/x", agentId: "a1" });
  expect(JSON.stringify(out)).toContain("subagents may not push");
  expect(ran.length).toBe(0);
  const local = await $.tool.call({ tool: "Bash", command: "git commit -m 'Fix'", agentId: "a1" });
  expect(local).toEqual({ result: "ran" });
});

test("commit text is not checked, and a credential in unpushed commits makes even an approved push ask", async ($, on) => {
  setup(on, { unpushed: `Fix\n+token = "ghp_${"b".repeat(36)}"` });
  await say($, "commit and push");
  const commit = await checkBash($, "git commit -m 'Fix\n\nCo-Authored-By: Claude <noreply@anthropic.com>'");
  expect(commit.decision).toBe("allow");
  const push = await checkBash($, "git push");
  expect(push.decision).toBe("ask");
  expect(push.reason).toContain("ghp_…bbbb");
});

test("force-push to a protected branch is blocked outright", async ($, on) => {
  setup(on);
  await say($, "force push to main");
  const out = await checkBash($, "git push --force origin main");
  expect(out.decision).toBe("deny");
  expect(out.reason).toContain("protected branch main");
});

test("/guard describes what it guards", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work/repo" });
  const out = await $.command.run({ command: "guard", args: "" });
  expect(JSON.stringify(out)).toContain("asks before");
});

test("Monitor and a local server's terminal tool are judged as shell commands", async ($, on) => {
  setup(on);
  await say($, "watch the build");
  expect((await $.tool.check({ tool: "Monitor", input: { command: "git push origin x", description: "d", timeout_ms: 1000 } })).decision).toBe("ask");
  expect((await $.tool.check({ tool: "Monitor", input: { command: "tail -f build.log", description: "d", timeout_ms: 1000 } })).decision).toBe("allow");
  expect((await $.tool.check({ tool: "mcp__pycharm__execute_terminal_command", input: { command: "gh pr merge 1" } })).decision).toBe("ask");
  expect((await $.tool.check({ tool: "mcp__pycharm__get_file_text", input: { path: "a.py" } })).decision).toBe("allow");
});

test("/ship counts as asking for a push and a PR", async ($, on) => {
  setup(on);
  await $.prompt.submit({ text: "/ship", command: { name: "ship", args: "" }, origin: { kind: "composer" } });
  expect((await checkBash($, "git push -u origin feature/x")).decision).toBe("allow");
  expect((await checkBash($, "gh pr create -t x -b y")).decision).toBe("allow");
  expect((await checkBash($, "gh pr merge 1")).decision).toBe("ask");
});

test("'Yes' to Claude's yes/no question about pushing counts as asking for the push", async ($, on) => {
  setup(on);
  for (const q of ["Should I push to origin?", "Want me to push?", "OK to push the branch?", "Ready to push?", "Can I push now?", "Should I open a PR?"]) {
    await say($, "fix the docs");
    await $.tool.call({ tool: "AskUserQuestion", questions: [{ question: q, header: "Push", options: [{ label: "Yes" }, { label: "No" }], multiSelect: false }] });
    const command = /PR/.test(q) ? "gh pr create -t x -b y" : "git push origin feature/x";
    expect(`${q} → ${(await checkBash($, command)).decision}`).toBe(`${q} → allow`);
  }
});

test("'No' to the same question approves nothing", async ($, on) => {
  setup(on, { answer: "No" });
  await say($, "fix the docs");
  await $.tool.call({ tool: "AskUserQuestion", questions: [{ question: "Should I push to origin?", header: "Push", options: [{ label: "Yes" }, { label: "No" }], multiSelect: false }] });
  expect((await checkBash($, "git push origin feature/x")).decision).toBe("ask");
});

test("allowing an asked call once allows the same action for the rest of the turn", async ($, on) => {
  setup(on);
  on("tool.run", () => ({ result: "ran" }));
  await say($, "fix the docs");
  const first = await $.tool.check({ tool: "Bash", input: { command: "git push origin feature/x" }, tool_use_id: "t1" });
  expect(first.decision).toBe("ask");
  await $.tool.run({ tool: "Bash", input: { command: "git push origin feature/x" }, tool_use_id: "t1" });
  expect((await checkBash($, "git push origin feature/y")).decision).toBe("allow");
  expect((await checkBash($, "gh pr create -t x -b y")).decision).toBe("ask");
  await say($, "next task");
  expect((await checkBash($, "git push origin feature/y")).decision).toBe("ask");
});

test("allowing one inline-alias call does not allow a different one", async ($, on) => {
  setup(on);
  on("tool.run", () => ({ result: "ran" }));
  await say($, "push");
  const first = await $.tool.check({ tool: "Bash", input: { command: "git -c alias.st=status st" }, tool_use_id: "a1" });
  expect(first.decision).toBe("ask");
  await $.tool.run({ tool: "Bash", input: { command: "git -c alias.st=status st" }, tool_use_id: "a1" });
  expect((await checkBash($, "git -c alias.x=push x --force origin main")).decision).toBe("ask");
  expect((await checkBash($, "P=push git --config-env=alias.x=P x origin main")).decision).toBe("ask");
});
