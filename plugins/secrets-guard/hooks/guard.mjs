import { bashExposure, isSecretPath, tokensIn } from "./rules.mjs";

const ALLOW = "Allow";
const DENY = "Deny";

function failClosed($, e, next) {
  return next.called
    ? next(e)
    : { deny: `secrets-guard failed (${next.error.message}), so this call was not run. Tell the user.` };
}

export function register(on) {
  on("tool.call", { tool: "Read" }, async ($, e, next) => {
    const home = (await $.env.get("HOME")) ?? "";
    if (!isSecretPath(e.file_path, home)) return next(e);
    return hold($, e, next, `read ${e.file_path}`, "this file usually holds credentials");
  }).catch(failClosed);

  on("tool.call", { tool: ["Edit", "Write"] }, async ($, e, next) => {
    const home = (await $.env.get("HOME")) ?? "";
    const added = e.tool === "Write" ? e.content : e.new_string;
    const tokens = tokensIn(added);
    if (tokens.length > 0) {
      return hold($, e, next, `write a ${tokens.join(", ")} into ${e.file_path}`, "a literal credential in a file can end up in git");
    }
    if (isSecretPath(e.file_path, home)) {
      return hold($, e, next, `edit ${e.file_path}`, "this file usually holds credentials");
    }
    return next(e);
  }).catch(failClosed);

  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const home = (await $.env.get("HOME")) ?? "";
    const command = String(e.command ?? "");
    const tokens = tokensIn(command);
    if (tokens.length > 0) {
      return hold($, e, next, `run a command with a literal ${tokens.join(", ")}`, "the credential would be stored in the transcript and may be sent on");
    }
    const exposed = bashExposure(command, home);
    if (exposed.length > 0) {
      return hold($, e, next, `run a command that shows ${exposed.join(", ")}`, "its output would put credentials into the conversation");
    }
    return next(e);
  }).catch(failClosed);
}

async function hold($, e, next, what, why) {
  const who = await asker($, e);
  try {
    await $.ui.notify(`${who} wants to ${what}`, { title: "secrets-guard needs your answer" });
  } catch {}
  let answer = DENY;
  try {
    answer = await $.ui.ask(`secrets-guard: ${who} wants to ${what}.\n${why}.\n\nAllow it this once?`, {
      header: "secrets",
      options: [ALLOW, DENY],
    });
  } catch {}
  if (answer === ALLOW) return next(e);
  const reply = answer === DENY ? "" : String(answer ?? "").trim();
  if (reply) {
    return {
      deny: `secrets-guard: the user did not allow this (${what}: ${why}) and wrote instead: "${reply}". `
        + "Answer them before anything else. If you are a subagent, stop your task now and give that answer as your final report, so the main session can relay it. "
        + "Do not retry the call unless they allow it.",
    };
  }
  return {
    deny: `secrets-guard: the user did not allow this (${what}: ${why}). Do not retry it or work around it; if the task needs the value, ask the user to provide what is needed.`,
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
