import { expect, test } from "claude-code/testing";

// Common stubs: no config file, a session env, and tool calls answered in
// Claude Code's place. `answer` is what the person picks in the question.
function setup(on, opts: { answer?: string; awsProfile?: string; branch?: string; config?: object; envBroken?: boolean } = {}) {
  const seen = { asked: [] as string[], ran: [] as string[], toasts: [] as string[], notified: 0 };
  on("env.get", ($, e) => (opts.envBroken ? { deny: "env is off" } : { value: e.name === "HOME" ? "/home/me" : opts.awsProfile }));
  on("fs.exists", () => ({ value: opts.config !== undefined }));
  on("fs.read", () => ({ value: JSON.stringify(opts.config ?? {}) }));
  on("session.cwd", () => ({ value: "/work/repo" }));
  on("process.run", () => ({ value: { exitCode: 0, stdout: `${opts.branch ?? "feature/x"}\n`, stderr: "" } }));
  on("ui.toast", ($, e) => {
    seen.toasts.push(e.text);
    return { value: undefined };
  });
  on("ui.notify", () => {
    seen.notified += 1;
    return { value: { isSent: true } };
  });
  on("tool.call", ($, e) => {
    if (e.tool === "AskUserQuestion") {
      const q = e.questions[0].question;
      seen.asked.push(q);
      return { result: { answers: { [q]: opts.answer ?? "Cancel" } } };
    }
    seen.ran.push(e.command);
    return { result: "ran" };
  });
  return seen;
}

test("a safe command runs without a question", async ($, on) => {
  const seen = setup(on);
  const out = await $.tool.call({ tool: "Bash", command: "pytest tests/api -x" });
  expect(out).toEqual({ result: "ran" });
  expect(seen.asked.length).toBe(0);
});

test("a risky command waits for a question and runs on Run", async ($, on) => {
  const seen = setup(on, { answer: "Run" });
  const out = await $.tool.call({ tool: "Bash", command: "git reset --hard HEAD~1" });
  expect(out).toEqual({ result: "ran" });
  expect(seen.asked.length).toBe(1);
  expect(seen.asked[0]).toContain("git reset --hard HEAD~1");
  expect(seen.notified).toBe(1);
});

test("a risky command is refused on Cancel", async ($, on) => {
  const seen = setup(on, { answer: "Cancel" });
  const out = await $.tool.call({ tool: "Bash", command: "ENV=prod pytest tests/smoke" });
  expect(out.deny).toContain("did not approve");
  expect(seen.ran.length).toBe(0);
});

test("free text typed under Other refuses", async ($, on) => {
  const seen = setup(on, { answer: "yes, go ahead" });
  const out = await $.tool.call({ tool: "Bash", command: "rm -rf src" });
  expect(out.deny).toBeDefined();
  expect(seen.ran.length).toBe(0);
});

test("session AWS_PROFILE makes a destructive aws call a hard deny", async ($, on) => {
  const seen = setup(on, { awsProfile: "acme-prod-admin" });
  const out = await $.tool.call({ tool: "Bash", command: "aws s3 rm s3://reports/2026 --recursive" });
  expect(out.deny).toContain("prod-guard blocked");
  expect(seen.asked.length).toBe(0);
  expect(seen.toasts.length).toBe(1);
});

test("force-push uses the current branch from git", async ($, on) => {
  const seen = setup(on, { branch: "main" });
  const out = await $.tool.call({ tool: "Bash", command: "git push -f" });
  expect(out.deny).toContain("main");
  expect(seen.ran.length).toBe(0);
});

test("config file replaces the prod profile list", async ($, on) => {
  const seen = setup(on, { config: { prodAwsProfiles: ["live"] }, awsProfile: "acme-live" });
  const out = await $.tool.call({ tool: "Bash", command: "aws ec2 terminate-instances --instance-ids i-1" });
  expect(out.deny).toBeDefined();
  expect(seen.ran.length).toBe(0);
});

test("/guard reports config and decisions", async ($, on) => {
  setup(on, { answer: "Run" });
  on("command.register", () => ({ value: undefined }));
  on("session.start", () => ({ cwd: "/work/repo" }));
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work/repo" });
  await $.tool.call({ tool: "Bash", command: "git clean -fdx" });
  const out = await $.command.run({ command: "guard", args: "" });
  expect(out.text).toContain("prod AWS profiles: prod, production, prd");
  expect(out.text).toContain("ran");
  expect(out.text).toContain("git clean -f");
});

test("a broken guard fails closed", async ($, on) => {
  const seen = setup(on, { envBroken: true });
  const out = await $.tool.call({ tool: "Bash", command: "ls" });
  expect(out.deny).toContain("prod-guard failed");
  expect(seen.ran.length).toBe(0);
});

test("the question says who asks, why, and what the buttons do; a typed reply reaches Claude", async ($, on) => {
  const seen = setup(on, { answer: "what will this delete?" });
  on("agent.list", () => ({ value: [{ id: "a1", description: "Clean build dirs", subagentType: "general-purpose" }] }));
  const out = await $.tool.call({ tool: "Bash", command: "rm -rf src/old", agentId: "a1" });
  expect(seen.asked[0]).toContain('Subagent "Clean build dirs" wants to run');
  expect(seen.asked[0]).toContain("Why you are asked: it deletes a folder and everything in it");
  expect(seen.asked[0]).toContain("Cancel: Claude is told no");
  expect(out.deny).toContain('They wrote instead: "what will this delete?"');
  expect(seen.ran.length).toBe(0);
});
