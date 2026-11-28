// reply-quote text helpers: pure functions, no mods API.

const BOX = /[─━│┃┌┐└┘├┤┬┴┼╭╮╯╰═║╔╗╚╝╠╣╦╩╬▏▕]/g;
const LINE_MARKER = /^\s*(?:(?:[-*+•●○◦▪▫■□⎿⏺✻✔✘›»]|\d+[.)])\s+)+/gm;

/** Text reduced to words, so the rendered terminal view and the markdown source compare equal. */
export function normalize(text) {
  return String(text ?? "")
    .replace(BOX, " ")
    .replace(LINE_MARKER, "")
    .replace(/\]\([^)]*\)/g, "]") // [label](url) → label
    .replace(/[*_`#>|~[\]]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** The searchable text of recent messages: Claude's answers, plus tool calls' outputs. */
export function corpusOf(messages) {
  const parts = [];
  for (const m of messages ?? []) {
    if (m.role === "assistant") {
      parts.push(m.text ?? "");
      for (const t of m.toolUses ?? []) parts.push(t.text ?? "");
    }
    for (const r of m.toolResults ?? []) parts.push(r.text ?? "");
  }
  return normalize(parts.join("\n"));
}

/**
 * True when the pasted text came from the conversation. The whole selection
 * matching is the easy case; a selection across paragraphs, tables or lists can
 * render differently, so it also passes when most of its lines are found.
 */
export function isFromTranscript(pasted, corpus) {
  const whole = normalize(pasted);
  if (whole.length < 12 || corpus.length === 0) return false;
  if (corpus.includes(whole)) return true;
  const lines = String(pasted).split("\n").map(normalize).filter((l) => l.length >= 6);
  if (lines.length < 2) return false;
  const found = lines.filter((l) => corpus.includes(l)).length;
  return found / lines.length >= 0.6;
}

/** The selection as quote lines: markers, frames and shared indentation removed. */
export function quoteLines(pasted, maxLines = 40) {
  let lines = String(pasted).replace(/\r\n?/g, "\n").split("\n")
    .map((l) => l.replace(BOX, "").replace(/\s+$/, "").replace(/^(\s*)[⏺●⎿]\s?/, (m, sp) => sp + " ".repeat(m.length - sp.length)));
  while (lines.length > 0 && lines[0].trim() === "") lines.shift();
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
  const indents = lines.filter((l) => l.trim() !== "").map((l) => l.match(/^\s*/)[0].length);
  const cut = indents.length > 0 ? Math.min(...indents) : 0;
  lines = lines.map((l) => l.slice(cut));
  lines = lines.filter((l, i) => !(l.trim() === "" && lines[i - 1]?.trim() === ""));
  if (lines.length > maxLines) {
    lines = [...lines.slice(0, maxLines - 4), "…", ...lines.slice(-3)];
  }
  return lines;
}

/**
 * What goes into the prompt box in place of the raw paste: a blank line before
 * the quote when the draft already has text, the quote, then a new line where
 * the cursor lands for the reply.
 */
export function formatQuote(pasted, before) {
  const body = quoteLines(pasted).map((l) => (l.trim() === "" ? ">" : `> ${l}`)).join("\n");
  let lead = "";
  if (before.length > 0 && !before.endsWith("\n\n")) {
    lead = before.endsWith("\n") ? "\n" : "\n\n";
  }
  return `${lead}${body}\n`;
}

/** True when a submitted prompt still holds a quote this mod inserted. */
export function hasQuote(text) {
  return /(^|\n)> \S/.test(String(text ?? ""));
}

export const REPLY_CONTEXT =
  "The user is replying inline to fragments of earlier output in this conversation: each block starting with `>` is a quote, and the text right after it is the user's comment on that quote. Address each quote and its comment, in order.";
