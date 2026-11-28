import { expect, test } from "claude-code/testing";
import { corpusOf, formatQuote, hasQuote, isFromTranscript, normalize, quoteLines } from "../hooks/text.mjs";

const answer = [
  "## How to choose",
  "",
  "- **cmux** if you want it like now (6-7 live tabs), just more convenient.",
  "- **Ghostty + `claude agents`** if you are ready to switch to *hand out tasks*.",
  "",
  "| | cmux | Ghostty |",
  "|---|---|---|",
  "| Task isolation | Does nothing itself | Session moves into a worktree |",
].join("\n");
const corpus = corpusOf([{ role: "user", text: "q", toolUses: [] }, { role: "assistant", text: answer, toolUses: [] }]);

test("normalize makes the rendered view and the markdown equal", async () => {
  expect(normalize("● • cmux if you want")).toBe("cmux if you want");
  expect(normalize("**cmux** if you `want`")).toBe("cmux if you want");
  expect(normalize("see [the docs](https://x.y/z) now")).toBe("see the docs now");
});

test("a selection from the rendered answer is recognised", async () => {
  // what a terminal selection of the rendered list looks like: marker, indentation, wrap
  const rendered = "  ● cmux if you want it like now (6-7 live tabs),\n    just more convenient.";
  expect(isFromTranscript(rendered, corpus)).toBe(true);
  const tableRow = "│ Task isolation │ Does nothing itself │ Session moves into a worktree │";
  expect(isFromTranscript(tableRow, corpus)).toBe(true);
});

test("pastes from elsewhere are left alone", async () => {
  expect(isFromTranscript("Traceback (most recent call last):\n  File \"x.py\", line 3", corpus)).toBe(false);
  expect(isFromTranscript("short", corpus)).toBe(false);
  expect(isFromTranscript("cmux if", corpus)).toBe(false); // under 12 chars of words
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
