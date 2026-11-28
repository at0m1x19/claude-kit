// reply-quote: paste a piece of Claude's answer into the prompt and it lands as
// a `> quote` with the cursor under it, ready for your comment. Repeat for as
// many pieces as you like, then send: Claude is told to answer each quote.
//
// Only pastes that come from this conversation (recent answers and tool output)
// are turned into quotes; anything else is pasted as is. /quote off turns it off.
//
// The host reads on(...) and $.noun.method(...) from source, so they are
// spelled literally, and helpers that take $ are top-level functions here.

import { corpusOf, formatQuote, hasQuote, isFromTranscript, REPLY_CONTEXT } from "./text.mjs";

const RECENT = 40;

let enabled = true;
let quotedInDraft = false;

export function register(on) {
  on("session.start", async ($, e, next) => {
    const saved = await $.store.get("enabled");
    enabled = saved !== false;
    await $.command.register({
      name: "quote",
      description: "reply-quote: pasting part of an answer makes it a > quote (on | off | status)",
      argumentHint: "[on|off]",
      immediate: true,
    });
    return next(e);
  });

  on("command.run", { command: "quote" }, async ($, e) => {
    const arg = String(e.args ?? "").trim().toLowerCase();
    if (arg === "on" || arg === "off") {
      enabled = arg === "on";
      await $.store.set("enabled", enabled);
    }
    return {
      text: enabled
        ? "on: select part of an answer, paste it into the prompt (Cmd+V), it becomes a quote; write your comment under it"
        : "off: pastes go in as is (/quote on to turn it back on)",
    };
  });

  on("prompt.edit", async ($, e, next) => {
    if (!enabled || e.key !== undefined || e.origin?.kind !== "composer") {
      return next(e);
    }
    const pasted = String(e.inputText ?? "");
    if (pasted.length < 12 || !/\s/.test(pasted.trim()) || pasted.trimStart().startsWith("/")) {
      return next(e);
    }
    const recent = await $.session.messages({ last: RECENT });
    if (!Array.isArray(recent) || !isFromTranscript(pasted, corpusOf(recent))) {
      return next(e);
    }
    quotedInDraft = true;
    return next({ ...e, inputText: formatQuote(pasted, e.text.slice(0, e.start)) });
  });
  // No .catch on purpose: a hook that fails before next() is skipped, so the
  // paste then lands as is and is never lost.

  on("prompt.submit", async ($, e, next) => {
    if (!quotedInDraft || e.isMeta || e.command || (e.origin !== undefined && e.origin.kind !== "composer")) {
      return next(e);
    }
    quotedInDraft = false;
    if (!hasQuote(e.text)) {
      return next(e);
    }
    return next({ ...e, context: [...(e.context ?? []), REPLY_CONTEXT] });
  });
}
