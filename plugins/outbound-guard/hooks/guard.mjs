import { needsKubeContext, normalizeConfig } from "./cloud.mjs";
import { isLocalServer } from "./mcp.mjs";
import { isOutbound, judge, question, refusal, SUBAGENT_DENY } from "./outbound.mjs";
import { messageFiles, outboundActions, ownWords, requiredApprovals } from "./publish.mjs";

const USER_ORIGINS = new Set(["composer", "bridge", "sdk", "slack-ping"]);
const ACTION_COMMANDS = /^(commit|push|pr|publish|commit[-_](and[-_])?push([-_]pr)?|commit[-_]pr|push[-_]pr|create[-_]pr|open[-_]pr)$/i;
const SHIP_COMMANDS = /^(ship|ship-local|steward)$/i;
const YES = /^(yes|yep|yeah|sure|ok|okay|go|go ahead|do it|approve|approved|confirm|y|да|ага|ок|давай|конечно)\b/i;
const GUARDED = ["Bash", "Monitor", /^mcp__/];
const MAX_LOG = 15;

let messages = null;
let approved = new Set();
const pending = new Map();
let config = null;
let configSource = "defaults";
const log = [];

export function register(on) {
  on("session.start", async ($, e, next) => {
    await $.command.register({
      name: "guard",
      description: "outbound-guard: show what it guards, this turn's approvals and recent decisions (/guard reload re-reads config)",
      argumentHint: "[reload]",
      immediate: true,
    });
    return next(e);
  });

  on("command.run", { command: "guard" }, async ($, e) => {
    if (String(e.args ?? "").trim() === "reload") config = null;
    await ensureConfig($);
    return { text: describe() };
  });

  on("prompt.submit", async ($, e, next) => {
    const fromUser = !e.isMeta && (e.origin === undefined || USER_ORIGINS.has(e.origin.kind));
    const action = !e.command ? "" : SHIP_COMMANDS.test(e.command.name) ? "push, create a PR"
      : ACTION_COMMANDS.test(e.command.name) ? e.command.name.split(/[-_:]+/).join(", ") : "";
    const text = e.command ? [action, e.command.args].filter(Boolean).join(", ") : e.text;
    if (fromUser && e.turnId !== undefined) {
      messages = [...(messages ?? []), text];
    } else {
      messages = fromUser ? [text] : e.turnId === undefined ? [] : messages;
      if (e.turnId === undefined) {
        approved = new Set();
        pending.clear();
      }
    }
    return next(e);
  });

  on("attribution.text", { kind: ["commit", "pr"] }, () => ({ text: "" }));

  on("tool.call", { tool: "AskUserQuestion" }, async ($, e, next) => {
    const ran = await next(e);
    if (next.origin.plugin !== "engine" || e.agentId !== undefined || ran.isError || ran.deny !== undefined) return ran;
    if (ran.result?.afkTimeoutMs !== undefined) return ran;
    const picked = Object.entries(ran.result?.answers ?? {}).map(([q, a]) => (YES.test(String(a).trim()) && !/\s(or|или)\s/i.test(q)
      ? `${a}. ${asRequest(q)}` : String(a)));
    const typed = typeof ran.result?.response === "string" ? [ran.result.response] : [];
    const answers = [...picked, ...typed].filter(Boolean);
    if (answers.length > 0) messages = [...(messages ?? []), answers.join("\n")];
    return ran;
  });

  on("tool.check", { tool: GUARDED }, check).catch(($, e) => (e.agentId !== undefined
    ? { decision: "deny", reason: "outbound-guard could not judge this subagent call (its check failed), so it was refused." }
    : { decision: "ask", reason: "outbound-guard could not judge this call (its check failed), so it asks instead." }));

  on("tool.run", { tool: GUARDED }, async ($, e, next) => {
    const keys = e.tool_use_id === undefined ? undefined : pending.get(e.tool_use_id);
    if (keys) {
      pending.delete(e.tool_use_id);
      for (const k of keys) approved.add(k);
      remember("allowed", keys.join(", "));
    }
    return next(e);
  });
}

function asRequest(question) {
  return question.trim().replace(/\?+\s*$/, "")
    .replace(/^(should|shall|can|may|could) (i|we) /i, "")
    .replace(/^(do you )?want me to /i, "")
    .replace(/^would you like me to /i, "")
    .replace(/^(is it )?(ok|okay|fine|alright|safe) (to|if i) /i, "")
    .replace(/^(are you )?ready (for me )?to /i, "")
    .replace(/^(мне )?(можно|стоит|нужно|надо) /i, "");
}

function asCall(e) {
  const command = e.input?.command;
  const shell = e.tool === "Bash" || e.tool === "Monitor" || (typeof command === "string" && isLocalServer(e.tool, config.localMcpServers));
  if (shell) return { tool: "Bash", input: { command: String(command ?? "") } };
  return { tool: e.tool, input: e.input, isReadOnly: e.isReadOnly };
}

async function check($, e, next) {
  await ensureConfig($);
  const call = asCall(e);
  if (call.tool === "Bash") {
    const command = call.input.command;
    if (requiredApprovals(command).length > 0) {
      const texts = [];
      for (const file of messageFiles(command)) {
        try {
          texts.push(await $.fs.read(file));
        } catch {}
      }
      const refused = refusal(command, texts);
      if (refused) return deny(refused, command);
    }
  }
  const ctx = await context($, call);
  if (!isOutbound(call, ctx)) return next(e);
  if (e.agentId !== undefined) return deny(SUBAGENT_DENY, label(call));
  const verdict = judge(call, ctx);
  if (verdict.deny) return deny(verdict.deny, label(call));
  const needs = verdict.needs.filter((n) => !approved.has(n.key));
  if (needs.length === 0) return next(e);
  if (e.tool_use_id !== undefined) pending.set(e.tool_use_id, needs.map((n) => n.key));
  remember("asked", label(call));
  return { decision: "ask", reason: question(needs) };
}

async function context($, call) {
  const ctx = { config, messages: messages ?? [await promptFromTranscript($)], currentBranch: null, kubeContext: null };
  if (call.tool !== "Bash") return ctx;
  const command = call.input.command;
  ctx.cwd = await $.session.cwd();
  ctx.envAwsProfile = (await $.env.get("AWS_PROFILE")) ?? (await $.env.get("AWS_DEFAULT_PROFILE")) ?? null;
  if (outboundActions(command).some((a) => a.kind === "push")) {
    const git = (args) => $.process.run(["git", ...args], { cwd: ctx.cwd, timeoutMs: 3000 });
    const branch = await git(["branch", "--show-current"]);
    ctx.currentBranch = branch.exitCode === 0 ? branch.stdout.trim() : null;
    const range = ["-n", "50", "HEAD", "--not", "--remotes"];
    const notes = await git(["log", "--format=%B", ...range]);
    const patch = await git(["log", "-p", "--format=", ...range]);
    ctx.pushed = {
      messages: notes.exitCode === 0 ? notes.stdout : "",
      added: patch.exitCode === 0 ? patch.stdout.slice(0, 2_000_000).split("\n").filter((l) => /^\+(?!\+\+)/.test(l)).join("\n") : "",
    };
  }
  if (needsKubeContext(command)) {
    try {
      const kube = await $.process.run(["kubectl", "config", "current-context"], { cwd: ctx.cwd, timeoutMs: 5000 });
      ctx.kubeContext = kube.exitCode === 0 ? kube.stdout.trim() : null;
    } catch {}
  }
  return ctx;
}

function deny(reason, what) {
  remember("blocked", what);
  return { decision: "deny", reason };
}

function label(call) {
  return call.tool === "Bash" ? String(call.input?.command ?? "").replace(/\s+/g, " ").slice(0, 80) : call.tool;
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

async function ensureConfig($) {
  if (config !== null) return;
  const home = await $.env.get("HOME");
  const path = `${(await $.env.get("CLAUDE_CONFIG_DIR")) ?? `${home ?? ""}/.claude`}/claude-kit.json`;
  let raw = null;
  try {
    if (await $.fs.exists(path)) {
      raw = JSON.parse(await $.fs.read(path));
      configSource = path;
    } else {
      configSource = `defaults (no ${path})`;
    }
  } catch (error) {
    configSource = `defaults (could not read ${path}: ${String(error?.message ?? error).slice(0, 120)})`;
  }
  config = normalizeConfig(raw);
}

function remember(what, text) {
  log.unshift(`${new Date().toISOString().slice(11, 19)}  ${what.padEnd(8)} ${text}`);
  log.length = Math.min(log.length, MAX_LOG);
}

function describe() {
  return [
    "outbound-guard asks before: git push, gh/glab posts and merges, writes to forge, chat and ticket APIs or CLIs,",
    "package publishes, prod cloud changes, and MCP tools that are not reads.",
    `config: ${configSource}`,
    `protected branches: ${config.protectedBranches.join(", ")}`,
    `prod AWS profiles: ${config.prodAwsProfiles.join(", ")}`,
    `local MCP servers (never asked): ${config.localMcpServers.join(", ")}`,
    `approved this turn: ${approved.size > 0 ? [...approved].join(", ") : "nothing"}`,
    log.length > 0 ? `recent:\n${log.join("\n")}` : "no decisions yet in this session",
  ].join("\n");
}
