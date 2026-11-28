import { expect, test } from "claude-code/testing";
import { afterSecondsFrom, headline, turnNotice } from "../hooks/rules.mjs";

function setup(on, config: object | null = null) {
  const sent: { text: string; title?: string }[] = [];
  on("ui.notify", ($, e) => {
    sent.push({ text: e.text, title: e.title });
    return { value: { isSent: true, channel: "terminal" } };
  });
  on("session.cwd", () => ({ value: "/work/claude-kit" }));
  on("process.run", () => ({ value: { exitCode: 0, stdout: "fix/login\n", stderr: "" } }));
  on("env.get", () => ({ value: "/home/me" }));
  on("fs.read", () => (config ? { value: JSON.stringify(config) } : { deny: "no file" }));
  on("turn.complete", ($, e) => ({ text: e.answer }));
  on("tool.call", () => ({ result: { answers: {} } }));
  return sent;
}

const turn = (over: object) => ({ answer: "## Done\n\nAll **21** tests pass.", durationMs: 95000, isAborted: false, turnId: "t1", reason: "answer", ...over });

test("a long turn notifies with repo, branch and the answer's first line", async ($, on) => {
  const sent = setup(on);
  await $.turn.complete(turn({}));
  expect(sent).toEqual([{ text: "Done (2 min)", title: "claude-kit · fix/login" }]);
});

test("short, aborted and subagent turns stay quiet", async ($, on) => {
  const sent = setup(on);
  await $.turn.complete(turn({ durationMs: 4000 }));
  await $.turn.complete(turn({ isAborted: true, reason: "aborted" }));
  await $.turn.complete(turn({ agentId: "a1" }));
  expect(sent.length).toBe(0);
});

test("the threshold comes from claude-kit.json", async ($, on) => {
  const sent = setup(on, { doneNotify: { afterSeconds: 2 } });
  await $.turn.complete(turn({ durationMs: 4000 }));
  expect(sent.length).toBe(1);
});

test("a question notifies", async ($, on) => {
  const sent = setup(on);
  await $.tool.call({ tool: "AskUserQuestion", questions: [{ question: "Public or private?", header: "Repo", options: [{ label: "a", description: "" }, { label: "b", description: "" }], multiSelect: false }] });
  expect(sent[0].text).toBe("Waiting for your answer: Public or private?");
});

test("headline and notice text", async () => {
  expect(headline("\n\n- **Fixed** the [login](http://x) test\nmore")).toBe("Fixed the login test");
  expect(turnNotice(turn({ reason: "error" }), 30)).toBe("Stopped on an error after 2 min.");
});

test("a blank or wrong-typed afterSeconds keeps the default", async () => {
  for (const v of [null, "", [], "10", true]) expect(afterSecondsFrom({ doneNotify: { afterSeconds: v } })).toBe(30);
  expect(afterSecondsFrom({ doneNotify: { afterSeconds: 0 } })).toBe(0);
});
