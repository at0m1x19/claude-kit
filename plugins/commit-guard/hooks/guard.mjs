import { approvedBy, messageFiles, outgoingText, ownWords, requiredApprovals, textProblems } from "./rules.mjs";

const PHRASES = {
  commit: '"commit" / "закоммить"',
  push: '"push" / "запушь"',
  publish: '"post" / "publish" / "запости" / "create a PR"',
};
const USER_ORIGINS = new Set(["composer", "bridge", "sdk"]);
const WHAT = {
  commit: "commit (change git history on this machine)",
  push: "push to the remote server",
  publish: "post to GitHub or GitLab (a PR, issue, comment or release)",
};
const ALLOW = "Allow";
const DENY = "Deny";
const ACTION_COMMANDS = /^(commit|push|pr|publish|ship|commit[-_](and[-_])?push([-_]pr)?|commit[-_]pr|push[-_]pr|create[-_]pr|open[-_]pr)$/i;
const YES = /^(yes|yep|yeah|sure|ok|okay|go|go ahead|do it|approve|approved|confirm|y|да|ага|ок|давай|конечно)\b/i;

let messages = null;

export function register(on) {
  on("prompt.submit", async ($, e, next) => {
    const fromUser = !e.isMeta && (e.origin === undefined || USER_ORIGINS.has(e.origin.kind));
    const action = e.command && ACTION_COMMANDS.test(e.command.name) ? e.command.name.split(/[-_:]+/).join(", ") : "";
    const text = e.command ? [action, e.command.args].filter(Boolean).join(", ") : e.text;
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
    const picked = Object.entries(ran.result?.answers ?? {}).map(([q, a]) => (YES.test(String(a).trim()) && !/\s(or|или)\s/i.test(q)
      ? `${a}. ${q.replace(/\?+\s*$/, "")}` : String(a)));
    const typed = typeof ran.result?.response === "string" ? [ran.result.response] : [];
    const answers = [...picked, ...typed].filter(Boolean);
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

  let outgoing = outgoingText(command);
  for (const file of messageFiles(command)) {
    try {
      outgoing += `\n${await $.fs.read(file)}`;
    } catch {}
  }
  const problems = textProblems(outgoing, command);
  if (problems.length > 0) {
    return { deny: `commit-guard blocked this command: ${problems.join("; ")}. Fix the text and run it again.` };
  }

  const said = messages ?? [await promptFromTranscript($)];
  const missing = needed.filter((kind) => !approvedBy(kind, said));
  if (missing.length === 0) return next(e);
  return hold($, e, next, command, missing);
}

async function hold($, e, next, command, missing) {
  const who = await asker($, e);
  const what = missing.map((k) => WHAT[k]).join(" and ");
  try {
    await $.ui.notify(`${who} wants to ${missing.join(" + ")}`, { title: "commit-guard needs your answer" });
  } catch {}
  const question = [
    `${who} wants to ${what}, and your messages in this turn do not clearly ask for that.`,
    "",
    "Command:",
    `    ${(command.length > 600 ? `${command.slice(0, 600)}…` : command).replace(/\n/g, "\n    ")}`,
    "",
    "Allow: let it run (and count as your approval for the rest of this turn). Deny: Claude waits for you. Or type a question under Other.",
  ].join("\n");
  let answer = DENY;
  try {
    answer = await $.ui.ask(question, { header: "git", options: [ALLOW, DENY] });
  } catch {}
  if (answer === ALLOW || YES.test(String(answer ?? "").trim())) {
    messages = [...(messages ?? []), missing.join(" and ")];
    return next(e);
  }
  $.ui.toast(`commit-guard: held ${missing.join(" + ")}`);
  const reply = answer === DENY ? "" : String(answer ?? "").trim();
  if (reply) {
    return { deny: `commit-guard: the user did not approve ${missing.join(" and ")} and wrote instead: "${reply}". Answer them before anything else.` };
  }
  return {
    deny: `commit-guard: the user did not approve ${missing.join(" and ")} for this command. Do not retry it or work around it. `
      + `Finish the work, summarise it, and wait: they approve by writing ${missing.map((k) => PHRASES[k]).join(", ")} or by allowing it when asked. `
      + "Approval is per action: commit does not imply push, and push does not imply committing uncommitted work.",
  };
}

async function asker($, e) {
  if (e.agentId === undefined) return "Claude";
  try {
    const agent = (await $.agent.list()).find((a) => a.id === e.agentId);
    if (agent?.description) return `Subagent "${agent.description}"`;
  } catch {}
  return "A subagent";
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
