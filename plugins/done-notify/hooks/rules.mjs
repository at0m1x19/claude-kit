export const DEFAULT_AFTER_SECONDS = 30;

/** The first readable line of an answer, without markdown, cut to `max` characters. */
export function headline(answer, max = 140) {
  const line = String(answer ?? "")
    .split("\n")
    .map((l) => l.replace(/^\s*(#+|[-*>]|\d+\.)\s*/, "").replace(/[*_`]/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim())
    .find((l) => l.length > 0 && !/^[|─━-]+$/.test(l)) ?? "";
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Notification text for a finished turn, or null when none is due. */
export function turnNotice(e, afterSeconds) {
  if (e.agentId !== undefined || e.isAborted || e.durationMs < afterSeconds * 1000) return null;
  const minutes = Math.round(e.durationMs / 60000);
  const took = minutes >= 1 ? `${minutes} min` : `${Math.round(e.durationMs / 1000)} s`;
  if (e.reason === "error") return `Stopped on an error after ${took}.`;
  return `${headline(e.answer) || "Done."} (${took})`;
}

export function afterSecondsFrom(raw) {
  const n = raw?.doneNotify?.afterSeconds;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : DEFAULT_AFTER_SECONDS;
}
