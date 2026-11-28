import { bashExposure, isSecretPath, masked, tokenMatches } from "./rules.mjs";

const ALLOW = "Allow";
const DENY = "Deny";
const FAKE_OK = "If these are made-up keys (for a test or an example), allowing is safe.";

function failClosed($, e, next) {
  return next.called
    ? next(e)
    : { deny: `secrets-guard failed (${next.error.message}), so this call was not run. Tell the user.` };
}

export function register(on) {
  on("tool.call", { tool: "Read" }, async ($, e, next) => {
    const home = (await $.env.get("HOME")) ?? "";
    if (!isSecretPath(e.file_path, home)) return next(e);
    return hold($, e, next, {
      what: `read ${e.file_path}`,
      details: [["File", e.file_path]],
      why: "Files like this usually hold passwords or keys. Whatever Claude reads goes into the chat and is sent to the model.",
    });
  }).catch(failClosed);

  on("tool.call", { tool: "Grep" }, async ($, e, next) => {
    const home = (await $.env.get("HOME")) ?? "";
    const target = [e.path, e.glob].find((p) => p && isSecretPath(p, home));
    const mode = e.output_mode ?? "files_with_matches";
    if (!target || mode === "files_with_matches" || mode === "count") return next(e);
    return hold($, e, next, {
      what: `search inside ${target}`,
      details: [["Search", `${e.pattern} in ${target}`]],
      why: "Files like this usually hold passwords or keys. Matching lines would go into the chat and be sent to the model.",
    });
  }).catch(failClosed);

  on("tool.call", { tool: ["Edit", "Write"] }, async ($, e, next) => {
    const home = (await $.env.get("HOME")) ?? "";
    const tokens = tokenMatches(e.tool === "Write" ? e.content : e.new_string);
    if (tokens.length > 0) {
      return hold($, e, next, {
        what: `write what looks like a real key into ${e.file_path}`,
        details: [["File", e.file_path], ["Looks like", keys(tokens)]],
        why: `A real key written into a file can end up in git and be seen by anyone with the repo. ${FAKE_OK}`,
      });
    }
    if (isSecretPath(e.file_path, home)) {
      return hold($, e, next, {
        what: `change ${e.file_path}`,
        details: [["File", e.file_path]],
        why: "Files like this usually hold passwords or keys; Claude would see and rewrite them.",
      });
    }
    return next(e);
  }).catch(failClosed);

  on("tool.call", { tool: "Bash" }, async ($, e, next) => {
    const home = (await $.env.get("HOME")) ?? "";
    const command = String(e.command ?? "");
    const tokens = tokenMatches(command);
    if (tokens.length > 0) {
      return hold($, e, next, {
        what: "run a command that contains what looks like a real key",
        details: [["Looks like", keys(tokens)], ["Command", preview(command)]],
        why: `Everything in a command is saved in the chat history and sent to the model, so a real key there counts as leaked. ${FAKE_OK}`,
      });
    }
    const exposed = bashExposure(command, home);
    if (exposed.length > 0) {
      return hold($, e, next, {
        what: "run a command that would show secrets",
        details: [["Would show", exposed.join(", ")], ["Command", preview(command)]],
        why: "Its output would put passwords or keys into the chat and send them to the model.",
      });
    }
    return next(e);
  }).catch(failClosed);
}

function keys(tokens) {
  return tokens.map((t) => `${t.name} (${t.masked})`).join(", ");
}

function preview(command) {
  const lines = masked(command).split("\n");
  const shown = lines.slice(0, 6).join("\n");
  const cut = shown.length > 500 ? `${shown.slice(0, 500)}…` : shown;
  return `\n    ${cut.replace(/\n/g, "\n    ")}${lines.length > 6 ? `\n    … ${lines.length - 6} more lines` : ""}`;
}

async function hold($, e, next, { what, details, why }) {
  const who = await asker($, e);
  try {
    await $.ui.notify(`${who} wants to ${what}`, { title: "secrets-guard needs your answer" });
  } catch {}
  const question = [
    `${who} wants to ${what}.`,
    "",
    ...details.map(([k, v]) => `${k}: ${v}`),
    "",
    `Why you are asked: ${why}`,
    "",
    "Allow: let it run this one time. Deny: Claude is told no and carries on without it. Or type a question under Other and Claude answers it first.",
  ].join("\n");
  let answer = DENY;
  try {
    answer = await $.ui.ask(question, { header: "secrets", options: [ALLOW, DENY] });
  } catch {}
  if (answer === ALLOW) return next(e);
  const reply = answer === DENY ? "" : String(answer ?? "").trim();
  if (reply) {
    return {
      deny: `secrets-guard: the user did not allow this (${what}) and wrote instead: "${reply}". `
        + "Answer them before anything else. If you are a subagent, stop your task now and give that answer as your final report, so the main session can relay it. "
        + "Do not retry the call unless they allow it.",
    };
  }
  return {
    deny: `secrets-guard: the user did not allow this (${what}). Do not retry it or work around it; if the task needs the value, ask the user to provide what is needed.`,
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
