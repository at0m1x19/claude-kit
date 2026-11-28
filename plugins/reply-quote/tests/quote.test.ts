import { expect, test } from "claude-code/testing";

const ANSWER = "Sessions keep running after you close agent view or the terminal. They run locally on your Mac, so AWS SSO works the same as now.";
const SELECTION = "● Sessions keep running after you close agent view or\n  the terminal.";

function setup(on, opts: { stored?: unknown; messages?: unknown } = {}) {
  const saved = new Map<string, unknown>();
  if (opts.stored !== undefined) saved.set("enabled", opts.stored);
  on("store.get", ($, e) => ({ value: saved.get(e.key) }));
  on("store.set", ($, e) => {
    saved.set(e.key, e.value);
    return { value: undefined };
  });
  on("command.register", () => ({ value: undefined }));
  on("session.start", () => ({ cwd: "/work" }));
  on("session.messages", () => ({
    value: opts.messages ?? [
      { role: "user", text: "how does it work?", toolUses: [] },
      { role: "assistant", text: ANSWER, toolUses: [] },
    ],
  }));
  // Claude Code's own behaviour for an edit: apply the splice, cursor after it
  on("prompt.edit", ($, e) => ({
    text: e.text.slice(0, e.start) + e.inputText + e.text.slice(e.end),
    cursor: e.start + e.inputText.length,
  }));
  on("prompt.submit", ($, e) => ({ text: e.text, context: e.context }));
  return saved;
}

const paste = (text: string, inputText: string) => ({
  origin: { kind: "composer" }, text, cursor: text.length, start: text.length, end: text.length, inputText,
});

test("pasting part of an answer inserts a quote", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit(paste("", SELECTION));
  expect(box.text).toBe("> Sessions keep running after you close agent view or\n> the terminal.\n");
  expect(box.cursor).toBe(box.text.length);
});

test("a second quote after a comment gets a blank line before it", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const draft = "> Sessions keep running\nwhat if the laptop sleeps?";
  const box = await $.prompt.edit(paste(draft, "They run locally on your Mac"));
  expect(box.text).toBe(`${draft}\n\n> They run locally on your Mac\n`);
});

test("a paste from elsewhere goes in as is", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const log = "E   AssertionError: expected 200, got 500\nE   assert 500 == 200";
  const box = await $.prompt.edit(paste("look: ", log));
  expect(box.text).toBe(`look: ${log}`);
});

test("typed keys are never touched", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit({ ...paste("", "Sessions keep running after you"), key: { name: "x" } });
  expect(box.text).toBe("Sessions keep running after you");
});

test("submit with quotes tells Claude how to read them", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit(paste("", SELECTION));
  const sent = await $.prompt.submit({ text: `${box.text}what if the laptop sleeps?`, origin: { kind: "composer" } });
  expect(sent.context?.[0]).toContain("replying inline");
  const plain = await $.prompt.submit({ text: "just a question", origin: { kind: "composer" } });
  expect(plain.context).toBeUndefined();
});

test("/quote off is saved and stops quoting", async ($, on) => {
  const saved = setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const reply = await $.command.run({ command: "quote", args: "off" });
  expect(reply.text).toContain("off");
  expect(saved.get("enabled")).toBe(false);
  const box = await $.prompt.edit(paste("", SELECTION));
  expect(box.text).toBe(SELECTION);
});

test("a stored off survives a new session", async ($, on) => {
  setup(on, { stored: false });
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit(paste("", SELECTION));
  expect(box.text).toBe(SELECTION);
});

test("tool output counts as part of the conversation", async ($, on) => {
  setup(on, {
    messages: [
      { role: "assistant", text: "Running the tests", toolUses: [{ tool: "Bash", input: {}, text: "FAILED tests/test_login.py::test_redirect - TimeoutError" }] },
    ],
  });
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit(paste("", "FAILED tests/test_login.py::test_redirect - TimeoutError"));
  expect(box.text).toBe("> FAILED tests/test_login.py::test_redirect - TimeoutError\n");
});

test("a background notification between paste and Enter does not eat the quote", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit(paste("", SELECTION));
  await $.prompt.submit({ text: "<task-notification>agent done</task-notification>", origin: { kind: "task-notification" } });
  const sent = await $.prompt.submit({ text: `${box.text}what if the laptop sleeps?`, origin: { kind: "composer" } });
  expect(sent.context?.[0]).toContain("replying inline");
});
