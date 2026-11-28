import { expect, test } from "claude-code/testing";
import { corpusOf, formatQuote, hasQuote, isFromTranscript, normalize, quoteLines } from "../hooks/text.mjs";

const answer = [
  "## Как выбрать",
  "",
  "- **cmux** если хочешь, чтобы было как сейчас (6-7 живых вкладок), только удобнее.",
  "- **Ghostty + `claude agents`** если готов перейти на модель *раздал задачи*.",
  "",
  "| | cmux | Ghostty |",
  "|---|---|---|",
  "| Изоляция задач | Сам ничего не делает | Сессия сама уходит в worktree |",
].join("\n");
const corpus = corpusOf([{ role: "user", text: "q", toolUses: [] }, { role: "assistant", text: answer, toolUses: [] }]);

test("normalize makes the rendered view and the markdown equal", async () => {
  expect(normalize("● • cmux если хочешь")).toBe("cmux если хочешь");
  expect(normalize("**cmux** если `хочешь`")).toBe("cmux если хочешь");
  expect(normalize("see [the docs](https://x.y/z) now")).toBe("see the docs now");
});

test("a selection from the rendered answer is recognised", async () => {
  // what a terminal selection of the rendered list looks like: marker, indentation, wrap
  const rendered = "  ● cmux если хочешь, чтобы было как сейчас (6-7 живых вкладок),\n    только удобнее.";
  expect(isFromTranscript(rendered, corpus)).toBe(true);
  const tableRow = "│ Изоляция задач │ Сам ничего не делает │ Сессия сама уходит в worktree │";
  expect(isFromTranscript(tableRow, corpus)).toBe(true);
});

test("pastes from elsewhere are left alone", async () => {
  expect(isFromTranscript("Traceback (most recent call last):\n  File \"x.py\", line 3", corpus)).toBe(false);
  expect(isFromTranscript("short", corpus)).toBe(false);
  expect(isFromTranscript("cmux если", corpus)).toBe(false); // under 12 chars of words
});

test("quote lines drop markers, frames and shared indentation", async () => {
  // Claude Code draws an answer as "● text" with wrapped lines indented under the text
  expect(quoteLines("\n● first line\n  second line\n\n\n  third\n    nested\n")).toEqual(["first line", "second line", "", "third", "  nested"]);
  const long = Array.from({ length: 60 }, (_, i) => `line ${i}`).join("\n");
  const q = quoteLines(long);
  expect(q.length).toBe(40);
  expect(q[36]).toBe("…");
  expect(q[39]).toBe("line 59");
});

test("formatQuote spaces quotes apart and leaves the cursor on a fresh line", async () => {
  expect(formatQuote("a b c d e f", "")).toBe("> a b c d e f\n");
  expect(formatQuote("a b c d e f", "my comment")).toBe("\n\n> a b c d e f\n");
  expect(formatQuote("a b c d e f", "my comment\n")).toBe("\n> a b c d e f\n");
  expect(formatQuote("one\n\ntwo", "x\n\n")).toBe("> one\n>\n> two\n");
});

test("hasQuote", async () => {
  expect(hasQuote("> quoted\ncomment")).toBe(true);
  expect(hasQuote("a > b")).toBe(false);
});
