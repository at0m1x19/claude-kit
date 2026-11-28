// prod-guard: holds risky Bash commands before they run.
//
//  deny  → the command never runs; Claude reads why (force-push to main,
//          destructive aws on a prod profile, rm -rf ~).
//  ask   → the session stops on a question ("Needs input" in agent view) and a
//          system notification goes out; the command runs only on "Run".
//  allow → passes on to Claude Code's usual permission check.
//
// Config: ~/.claude/claude-kit.json (shared with the status line). /guard shows
// what is loaded and the last decisions; /guard reload re-reads the file.
//
// The host reads on(...) and $.noun.method(...) from source, so they are
// spelled literally, and helpers that take $ are top-level functions here.

import { classify, needsCurrentBranch, needsKubeContext, normalizeConfig } from "./rules.mjs";

const RUN = "Run";
const CANCEL = "Cancel";
const MAX_LOG = 15;

let config = null;
let configSource = "defaults";
const log = [];

export function register(on) {
  on("session.start", async ($, e, next) => {
    await $.command.register({
      name: "guard",
      description: "prod-guard: show loaded rules and recent decisions (/guard reload re-reads config)",
      argumentHint: "[reload]",
      immediate: true,
    });
    return next(e);
  });

  on("command.run", { command: "guard" }, async ($, e) => {
    if (String(e.args ?? "").trim() === "reload") {
      config = null;
      await ensureConfig($);
      return { text: `config reloaded from ${configSource}` };
    }
    await ensureConfig($);
    return { text: describe() };
  });

  on("tool.call", { tool: "Bash" }, guardBash).catch(async ($, e, next) => {
    // Fail closed: if the guard itself breaks, the command does not run.
    return { deny: `prod-guard failed (${next.error.kind}: ${next.error.message}), so this command was not run. Tell the user; do not retry it unless they ask.` };
  });
}

async function guardBash($, e, next) {
  const command = String(e.command ?? "");
  await ensureConfig($);

  const envAwsProfile = (await $.env.get("AWS_PROFILE")) ?? (await $.env.get("AWS_DEFAULT_PROFILE")) ?? null;
  const cwd = await $.session.cwd();
  let currentBranch = null;
  if (needsCurrentBranch(command)) {
    const git = await $.process.run(["git", "branch", "--show-current"], { cwd, timeoutMs: 5000 });
    currentBranch = git.exitCode === 0 ? git.stdout.trim() : null;
  }

  let kubeContext = null;
  if (needsKubeContext(command)) {
    try {
      const kube = await $.process.run(["kubectl", "config", "current-context"], { cwd, timeoutMs: 5000 });
      kubeContext = kube.exitCode === 0 ? kube.stdout.trim() : null;
    } catch {}
  }

  const verdict = classify(command, { config, envAwsProfile, currentBranch, cwd, kubeContext });
  if (verdict.action === "allow") {
    return next(e);
  }

  if (verdict.action === "deny") {
    remember("deny", verdict.label);
    $.ui.toast(`prod-guard: blocked ${verdict.label}`);
    return {
      deny: `prod-guard blocked this command and it did not run: ${verdict.reason}. Command: ${command}. Do not retry it or work around it; explain to the user what you wanted to do and let them run it themselves if they really need to.`,
    };
  }

  const who = await asker($, e);
  try {
    await $.ui.notify(`${who}: ${verdict.label}: ${verdict.reason}`, { title: "prod-guard needs your answer" });
  } catch {}
  const question = [
    `${who} wants to run a command that prod-guard holds: ${verdict.label}.`,
    "",
    "Command:",
    `    ${(command.length > 600 ? `${command.slice(0, 600)}…` : command).replace(/\n/g, "\n    ")}`,
    "",
    `Why you are asked: it ${verdict.reason}.`,
    "",
    "Run: let it run this one time. Cancel: Claude is told no and carries on without it. Or type a question under Other and Claude answers it first.",
  ].join("\n");
  let answer = CANCEL;
  try {
    answer = await $.ui.ask(question, { header: "prod-guard", options: [RUN, CANCEL] });
  } catch {}
  if (answer === RUN) {
    remember("ran", verdict.label);
    return next(e);
  }
  remember("cancelled", verdict.label);
  const reply = answer === CANCEL ? "" : String(answer ?? "").trim();
  if (reply) {
    return {
      deny: `prod-guard held this command and the user did not approve it (${verdict.reason}). Command: ${command}. They wrote instead: "${reply}". `
        + "Answer them before anything else. If you are a subagent, stop your task now and give that answer as your final report, so the main session can relay it. "
        + "Do not retry the command unless they approve it.",
    };
  }
  return {
    deny: `prod-guard held this command and the user did not approve it (${verdict.reason}). Command: ${command}. Do not retry it unless the user asks you to.`,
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

async function ensureConfig($) {
  if (config !== null) {
    return;
  }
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

function remember(what, label) {
  log.unshift(`${new Date().toISOString().slice(11, 19)}  ${what.padEnd(9)} ${label}`);
  log.length = Math.min(log.length, MAX_LOG);
}

function describe() {
  const c = config;
  return [
    `config: ${configSource}`,
    `prod AWS profiles: ${c.prodAwsProfiles.join(", ") || "-"}`,
    `prod markers: ${[...c.prodMarkers, ...c.prodHosts].join(", ") || "-"}`,
    `protected branches: ${c.protectedBranches.join(", ") || "-"}`,
    `safe rm paths: ${c.safeRmPaths.length}`,
    "",
    log.length > 0 ? `recent:\n${log.join("\n")}` : "no decisions yet in this session",
  ].join("\n");
}
