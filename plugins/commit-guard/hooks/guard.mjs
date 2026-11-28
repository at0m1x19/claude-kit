import { approvedBy, messageFiles, outgoingText, ownWords, requiredApprovals, textProblems } from "./rules.mjs";

const PHRASES = {
  commit: '"commit" / "закоммить"',
  push: '"push" / "запушь"',
  publish: '"post" / "publish" / "запости" / "create a PR"',
};
const USER_ORIGINS = new Set(["composer", "bridge", "sdk"]);

let messages = null;

export function register(on) {
  on("prompt.submit", async ($, e, next) => {
    const fromUser = !e.isMeta && (e.origin === undefined || USER_ORIGINS.has(e.origin.kind));
    const text = e.command ? `${e.command.name} ${e.command.args}`.trim() : e.text;
    if (fromUser && e.turnId !== undefined) messages = [...(messages ?? []), text];
    else if (fromUser) messages = [text];
    else if (e.turnId === undefined) messages = [];
    return next(e);
  });

  on("attribution.text", { kind: ["commit", "pr"] }, () => ({ text: "" }));

  on("tool.call", { tool: "AskUserQuestion" }, async ($, e, next) => {
    const ran = await next(e);
    if (next.origin.plugin !== "engine" || e.agentId !== undefined || ran.isError || ran.deny !== undefined) return ran;
    if (ran.result?.afkTimeoutMs !== undefined) return ran;
    const answers = Object.values(ran.result?.answers ?? {}).map(String).filter(Boolean);
    if (answers.length > 0) messages = [...(messages ?? []), answers.join("\n")];
    return ran;
  });

  on("tool.call", { tool: "Bash" }, guardBash).catch(($, e, next) => (next.called
    ? next(e)
    : { deny: `commit-guard failed (${next.error.message}), so this command was not run. Tell the user.` }));
}

async function guardBash($, e, next) {
  const command = String(e.command ?? "");
  const needed = requiredApprovals(command);
  if (needed.length === 0) return next(e);

  const said = messages ?? [await promptFromTranscript($)];
  const missing = needed.filter((kind) => !approvedBy(kind, said));
  if (missing.length > 0) {
    $.ui.toast(`commit-guard: blocked ${missing.join(" + ")} without your approval`);
    return {
      deny: `commit-guard blocked this command: it needs ${missing.join(" and ")} approval that the user's latest message does not give. `
        + `Do not retry it or work around it. Finish the work, summarise it, and wait: the user approves by writing ${missing.map((k) => PHRASES[k]).join(", ")} in their own message. `
        + "Approval is per action: commit does not imply push, and push does not imply committing uncommitted work.",
    };
  }

  let outgoing = outgoingText(command);
  for (const file of messageFiles(command)) {
    try {
      outgoing += `\n${await $.fs.read(file)}`;
    } catch {
      // an unreadable file is checked by git or gh itself
    }
  }
  const problems = textProblems(outgoing, command);
  if (problems.length > 0) {
    return { deny: `commit-guard blocked this command: ${problems.join("; ")}. Fix the text and run it again.` };
  }
  return next(e);
}

async function promptFromTranscript($) {
  const rows = await $.session.messages({ last: 50 });
  if ("deny" in rows) return "";
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row.role !== "user" || (row.toolResults?.length ?? 0) > 0) continue;
    return ownWords(row.text);
  }
  return "";
}
