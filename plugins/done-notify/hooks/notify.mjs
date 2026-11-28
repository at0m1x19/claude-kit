import { afterSecondsFrom, headline, turnNotice } from "./rules.mjs";

let afterSeconds = null;

export function register(on) {
  on("turn.complete", async ($, e, next) => {
    const done = await next(e);
    afterSeconds ??= afterSecondsFrom(await readConfig($));
    const text = turnNotice(e, afterSeconds);
    if (text) await $.ui.notify(text, { title: await where($) });
    return done;
  });

  on("tool.call", { tool: "AskUserQuestion" }, async ($, e, next) => {
    if (e.agentId === undefined) {
      const question = headline(e.questions?.[0]?.question ?? "", 160);
      await $.ui.notify(`Waiting for your answer: ${question}`, { title: await where($) });
    }
    return next(e);
  });
}

async function where($) {
  const cwd = await $.session.cwd();
  const repo = cwd.split("/").pop() || "claude";
  const git = await $.process.run(["git", "branch", "--show-current"], { cwd, timeoutMs: 3000 });
  const branch = git.exitCode === 0 ? git.stdout.trim() : "";
  return branch ? `${repo} · ${branch}` : repo;
}

async function readConfig($) {
  try {
    return JSON.parse(await $.fs.read(`${(await $.env.get("HOME")) ?? ""}/.claude/claude-kit.json`));
  } catch {
    return null;
  }
}
