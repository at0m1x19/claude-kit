import { expect, test } from "claude-code/testing";

const ANSWER = "Сессии продолжают работать после закрытия agent view или терминала. Они работают локально на твоём Mac, так что AWS SSO будет работать как сейчас.";
const SELECTION = "● Сессии продолжают работать после закрытия agent view или\n  терминала.";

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
      { role: "user", text: "как это работает?", toolUses: [] },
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
  expect(box.text).toBe("> Сессии продолжают работать после закрытия agent view или\n> терминала.\n");
  expect(box.cursor).toBe(box.text.length);
});

test("a second quote after a comment gets a blank line before it", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const draft = "> Сессии продолжают работать\nа если ноут уснёт?";
  const box = await $.prompt.edit(paste(draft, "Они работают локально на твоём Mac"));
  expect(box.text).toBe(`${draft}\n\n> Они работают локально на твоём Mac\n`);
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
  const box = await $.prompt.edit({ ...paste("", "Сессии продолжают работать после"), key: { name: "x" } });
  expect(box.text).toBe("Сессии продолжают работать после");
});

test("submit with quotes tells Claude how to read them", async ($, on) => {
  setup(on);
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit(paste("", SELECTION));
  const sent = await $.prompt.submit({ text: `${box.text}а если ноут уснёт?`, origin: { kind: "composer" } });
  expect(sent.context?.[0]).toContain("replying inline");
  const plain = await $.prompt.submit({ text: "просто вопрос", origin: { kind: "composer" } });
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
      { role: "assistant", text: "Запускаю тесты", toolUses: [{ tool: "Bash", input: {}, text: "FAILED tests/test_login.py::test_redirect - TimeoutError" }] },
    ],
  });
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/work" });
  const box = await $.prompt.edit(paste("", "FAILED tests/test_login.py::test_redirect - TimeoutError"));
  expect(box.text).toBe("> FAILED tests/test_login.py::test_redirect - TimeoutError\n");
});
