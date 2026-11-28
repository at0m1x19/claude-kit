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
  // No .catch: a hook that fails before next() is skipped, so the paste still lands.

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
