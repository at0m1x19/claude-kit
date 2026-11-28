import { afterSecondsFrom, headline, turnNotice } from "./rules.mjs";

export function register(on) {
  on("turn.complete", async ($, e, next) => {
    const done = await next(e);
    const text = turnNotice(e, afterSecondsFrom(await readConfig($)));
    if (text) {
      try {
        await $.ui.notify(text, { title: await where($) });
      } catch {}
    }
    return done;
  });

  on("tool.call", { tool: "AskUserQuestion" }, async ($, e, next) => {
    if (next.origin?.plugin !== undefined && next.origin.plugin !== "engine") return next(e);
    const question = headline(e.questions?.[0]?.question ?? "", 160);
    const text = e.agentId === undefined ? `Waiting for your answer: ${question}` : `A subagent is waiting for your answer: ${question}`;
    try {
      await $.ui.notify(text, { title: await where($) });
    } catch {}
    return next(e);
  });
}

async function where($) {
  const cwd = await $.session.cwd();
  const repo = cwd.split("/").pop() || "claude";
  try {
    const git = await $.process.run(["git", "branch", "--show-current"], { cwd, timeoutMs: 3000 });
    const branch = git.exitCode === 0 ? git.stdout.trim() : "";
    return branch ? `${repo} · ${branch}` : repo;
  } catch {
    return repo;
  }
}

async function readConfig($) {
  try {
    const dir = (await $.env.get("CLAUDE_CONFIG_DIR")) ?? `${(await $.env.get("HOME")) ?? ""}/.claude`;
    return JSON.parse(await $.fs.read(`${dir}/claude-kit.json`));
  } catch {
    return null;
  }
}
