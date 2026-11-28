import { FAIL_LIMIT, failed, normalize, retryNote, revertNote } from "./rules.mjs";

const failures = new Map();
const edits = new Map();
const reverts = new Map();

function failOpen($, e, next) {
  return next(e);
}

export function register(on) {
  on("prompt.submit", async ($, e, next) => {
    if (e.origin === undefined || e.origin.kind === "composer") {
      failures.clear();
      edits.clear();
      reverts.clear();
    }
    return next(e);
  });

  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const ran = await next(e);
    if (ran.deny !== undefined) return ran;
    const key = `${e.agentId ?? "main"}:${normalize(e.command)}`;
    if (!failed(ran)) {
      failures.delete(key);
      return ran;
    }
    const times = (failures.get(key) ?? 0) + 1;
    failures.set(key, times);
    if (times < FAIL_LIMIT) return ran;
    if (times === FAIL_LIMIT) await notify($, `The same command failed ${times} times: ${normalize(e.command).slice(0, 80)}`);
    return { ...ran, context: [...(ran.context ?? []), retryNote(normalize(e.command), times)] };
  }).catch(failOpen);

  on("tool.call", { tool: "Edit" }, async ($, e, next) => {
    const ran = await next(e);
    if (ran.deny !== undefined || ran.isError) return ran;
    const key = `${e.agentId ?? "main"}:${e.file_path}`;
    const past = edits.get(key) ?? [];
    const undoes = past.some((p) => p.old === e.new_string && p.new === e.old_string);
    edits.set(key, [...past, { old: e.old_string, new: e.new_string }].slice(-20));
    if (!undoes) return ran;
    const times = (reverts.get(key) ?? 0) + 1;
    reverts.set(key, times);
    if (times === 2) await notify($, `Claude keeps undoing its own edits in ${e.file_path}`);
    return { ...ran, context: [...(ran.context ?? []), revertNote(e.file_path, times)] };
  }).catch(failOpen);
}

async function notify($, text) {
  try {
    await $.ui.notify(text, { title: "loop-breaker: Claude may be stuck" });
  } catch {}
}
