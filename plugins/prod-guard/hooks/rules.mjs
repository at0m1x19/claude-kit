// prod-guard rules: pure functions, no mods API. The hooks module (guard.mjs)
// feeds them a Bash command and gets back allow / ask / deny with a reason.

export const DEFAULT_CONFIG = Object.freeze({
  // AWS profiles whose name contains one of these tokens count as prod
  // (split on - _ . : /), e.g. "acme-prod-admin" matches "prod".
  prodAwsProfiles: ["prod", "production", "prd"],
  // Regexes (case-insensitive), matched where an environment is picked:
  // env values, URLs, --env-like flags, a bare argument such as `deploy.sh prod`.
  prodMarkers: ["\\b(prod|production|prd)\\b"],
  // Plain substrings, e.g. "app.example.com". Matched like prodMarkers.
  prodHosts: [],
  // Force-push to these is refused outright. "*" works as a glob.
  protectedBranches: ["main", "master", "develop", "release/*"],
  // rm -rf on these paths (or anything inside them) goes through without a question.
  safeRmPaths: [
    "node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache",
    ".ruff_cache", ".tox", "dist", "build", "coverage", "htmlcov", ".coverage",
    "allure-results", "allure-report", "test-results", "playwright-report",
    "screenshots", "videos", "traces", "reports", ".claude/worktrees", "/tmp",
  ],
});

export function normalizeConfig(raw) {
  const cfg = { ...DEFAULT_CONFIG };
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (Array.isArray(raw[key])) {
        cfg[key] = raw[key].filter((v) => typeof v === "string" && v.length > 0);
      }
    }
  }
  return cfg;
}

import { segments } from "./shell.mjs";

export { parseSegment, segments, splitCommand, stripHeredocs, tokenize } from "./shell.mjs";

// ---------------------------------------------------------------- matchers

function globToRegex(glob) {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`);
}

export function isProtectedBranch(branch, cfg) {
  if (!branch) return false;
  const b = branch.replace(/^refs\/heads\//, "");
  return cfg.protectedBranches.some((g) => globToRegex(g).test(b));
}

export function isProdProfile(profile, cfg) {
  if (!profile) return false;
  const parts = profile.toLowerCase().split(/[-_.:/]+/);
  return cfg.prodAwsProfiles.some((p) => parts.includes(p.toLowerCase()));
}

export function prodMarkerHit(text, cfg) {
  const hit = markerHit(text, cfg);
  if (hit) return hit;
  const lower = text.toLowerCase();
  for (const host of cfg.prodHosts) {
    if (lower.includes(host.toLowerCase())) return host;
  }
  return null;
}

function cleanPath(p) {
  return p.replace(/\/{2,}/g, "/").replace(/^\.\//, "").replace(/\/\*+$/, "").replace(/\/+$/, "");
}

export function isSafeRmTarget(target, cfg, cwd = null) {
  let t = cleanPath(target);
  if (cwd && t.startsWith(`${cwd}/`)) t = t.slice(cwd.length + 1);
  if (t === "" || t.includes("..") || /^[~$]/.test(t) || t === "*" || t === ".") return false;
  return cfg.safeRmPaths.some((raw) => {
    const s = cleanPath(raw);
    if (s.startsWith("/")) return t === s || t.startsWith(`${s}/`);
    if (t.startsWith("/")) return false;
    return t === s || t.endsWith(`/${s}`) || t.startsWith(`${s}/`) || t.includes(`/${s}/`);
  });
}

function isCatastrophicRmTarget(target) {
  const t = target.trim().replace(/\/{2,}/g, "/").replace(/(\/\.)+\/?$/, "").replace(/\/\*?$/, "");
  return ["", "~", "$HOME", "${HOME}"].includes(t);
}

// ---------------------------------------------------------------- rules

const allow = { action: "allow" };
const ask = (label, reason) => ({ action: "ask", label, reason });
const deny = (label, reason) => ({ action: "deny", label, reason });

function gitRule(seg, ctx) {
  const { args } = seg;
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  }
  const sub = args[i];
  const rest = args.slice(i + 1);
  const shortFlags = rest.filter((a) => /^-[a-zA-Z]+$/.test(a)).join("");
  if (sub === "push") return pushRule(rest, shortFlags, ctx);
  if (sub === "branch" && (shortFlags.includes("D")
      || ((shortFlags.includes("d") || rest.includes("--delete")) && (shortFlags.includes("f") || rest.includes("--force"))))) {
    return ask(`git branch ${rest.join(" ")}`, "deletes the branch, including commits not merged anywhere");
  }
  if (sub === "branch" && rest.some((a) => /^-[a-zA-Z]*[fMC]/.test(a) || a === "--force")) {
    const moved = rest.filter((a) => !a.startsWith("-")).find((b) => isProtectedBranch(b, ctx.config));
    if (moved) return ask(`git branch ${rest.join(" ")}`, `moves protected branch ${moved}; its commits may be lost`);
  }
  if (sub === "update-ref") {
    return ask(`git update-ref ${rest.join(" ")}`, "rewrites where a branch points; commits can be lost");
  }
  if (sub === "stash" && (rest[0] === "drop" || rest[0] === "clear")) {
    return ask(`git stash ${rest[0]}`, "deletes the stashed changes");
  }
  if (sub === "reset" && rest.includes("--hard")) {
    return ask("git reset --hard", "throws away all uncommitted changes; there is no undo");
  }
  if (sub === "clean") {
    const forced = rest.some((a) => a === "--force" || (/^-[a-zA-Z]+$/.test(a) && a.includes("f")));
    const dry = rest.some((a) => a === "--dry-run" || (/^-[a-zA-Z]+$/.test(a) && a.includes("n")));
    if (forced && !dry) return ask("git clean -f", "deletes files git does not track; there is no undo");
  }
  const discardReason = "throws away uncommitted changes in these files; there is no undo";
  if (sub === "checkout") {
    const dd = rest.indexOf("--");
    if (rest.includes(".") || rest.includes("-f") || rest.includes("--force") || (dd !== -1 && dd < rest.length - 1)) {
      return ask(`git checkout ${rest.join(" ")}`, discardReason);
    }
  }
  if (sub === "switch" && rest.some((a) => a === "-f" || a === "--force" || a === "--discard-changes")) {
    return ask(`git switch ${rest.join(" ")}`, discardReason);
  }
  if (sub === "restore") {
    const stagedOnly = (rest.includes("--staged") || rest.includes("-S")) && !rest.includes("--worktree") && !rest.includes("-W");
    if (!stagedOnly && rest.some((a) => !a.startsWith("-"))) {
      return ask(`git restore ${rest.join(" ")}`, discardReason);
    }
  }
  return allow;
}

const PUSH_VALUE_OPTS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);

function pushRule(rest, shortFlags, ctx) {
  const flags = [];
  const positional = [];
  for (let j = 0; j < rest.length; j += 1) {
    if (PUSH_VALUE_OPTS.has(rest[j])) {
      j += 1;
    } else if (rest[j].startsWith("-")) {
      flags.push(rest[j]);
    } else {
      positional.push(rest[j]);
    }
  }
  const refs = positional.slice(1);
  if (flags.includes("--mirror")) {
    return deny("git push --mirror", "overwrites and deletes branches on the remote, protected ones included");
  }
  const deleting = flags.includes("--delete") || shortFlags.includes("d");
  const deleted = deleting
    ? refs.map((r) => r.replace(/^\+/, "").split(":").pop())
    : refs.filter((r) => /^\+?:./.test(r)).map((r) => r.replace(/^\+?:/, ""));
  if (deleted.length > 0) {
    const protectedRef = deleted.find((b) => isProtectedBranch(b, ctx.config));
    if (protectedRef) return deny(`git push --delete → ${protectedRef}`, `deletes protected branch ${protectedRef} on the remote`);
    return ask(`git push --delete → ${deleted.join(", ")}`, "deletes a branch on the server");
  }
  const force = shortFlags.includes("f") || refs.some((r) => r.startsWith("+"))
    || flags.some((a) => a === "--force" || a.startsWith("--force-with-lease") || a === "--force-if-includes");
  if (!force) return allow;
  const targets = (refs.length > 0 ? refs : [""]).map((r) => {
    const ref = r.replace(/^\+/, "");
    const t = ref.includes(":") ? ref.split(":")[1] : ref;
    return !t || t === "HEAD" ? ctx.currentBranch ?? "" : t;
  });
  const protectedTarget = targets.find((t) => isProtectedBranch(t, ctx.config));
  if (protectedTarget) {
    return deny(`git push --force → ${protectedTarget}`, `force-push to protected branch ${protectedTarget}`);
  }
  const shown = targets.filter(Boolean).join(", ");
  return ask(`git push --force${shown ? ` → ${shown}` : ""}`, "force-push replaces the branch history on the server; other people's commits there can be lost");
}

function rmRule(seg, ctx) {
  const flags = seg.args.filter((a) => a.startsWith("-") && a !== "-");
  const recursive = flags.some((f) => f === "--recursive" || (/^-[^-]/.test(f) && /[rR]/.test(f)));
  if (!recursive) return allow;
  const targets = seg.args.filter((a) => !a.startsWith("-"));
  const label = `rm ${flags.join(" ")} ${targets.join(" ")}`.trim();
  if (targets.some(isCatastrophicRmTarget)) return deny(label, "deletes the root or home directory");
  if (targets.length > 0 && targets.every((t) => isSafeRmTarget(t, ctx.config, ctx.cwd))) return allow;
  return ask(label, "deletes a folder and everything in it; there is no undo");
}

const AWS_VALUE_OPTS = new Set([
  "--profile", "--region", "--output", "--endpoint-url", "--query", "--color", "--ca-bundle",
  "--cli-read-timeout", "--cli-connect-timeout", "--cli-binary-format", "--page-size", "--max-items",
  "--starting-token",
]);
const AWS_READ = /^(describe|list|get|head|batch-get|query|scan|search|lookup|filter|tail|wait|help|ls|presign|validate|estimate|simulate|test-)/;
const AWS_DESTRUCTIVE = /^(delete|terminate|remove|purge|deregister|detach|disable|revoke|cancel|stop|reset|rb|rm|mv|disassociate|release|abort|reject)/;

function awsRule(seg, ctx) {
  const { args } = seg;
  let profile = null;
  const positional = [];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a.startsWith("--profile=")) { profile = a.slice(10); continue; }
    if (a === "--profile") { profile = args[i + 1] ?? null; i += 1; continue; }
    if (a.startsWith("--")) {
      if (!a.includes("=") && AWS_VALUE_OPTS.has(a)) i += 1;
      continue;
    }
    if (a.startsWith("-")) continue;
    positional.push(a);
  }
  profile = [profile, seg.env.AWS_PROFILE, seg.env.AWS_DEFAULT_PROFILE,
    ctx.shellEnv?.AWS_PROFILE, ctx.shellEnv?.AWS_DEFAULT_PROFILE, ctx.envAwsProfile].find(Boolean) ?? null;
  if (!isProdProfile(profile, ctx.config)) return allow;

  const [service = "", op = ""] = positional;
  const label = `aws ${service} ${op} (profile ${profile})`.replace(/\s+/g, " ");
  if ((service === "sts" && op === "get-caller-identity") || (service === "sso" && op === "login")
      || service === "configure" || service === "help" || service === "") {
    return allow;
  }
  const syncDelete = service === "s3" && op === "sync" && args.includes("--delete");
  if (AWS_DESTRUCTIVE.test(op) || syncDelete) {
    return deny(label, `destructive operation in a prod AWS account (profile ${profile})`);
  }
  if (AWS_READ.test(op)) return allow;
  return ask(label, `changes something in a production AWS account (profile ${profile})`);
}

const HTTP_CLIENTS = new Set(["curl", "wget", "http", "https", "xh", "httpie"]);

function httpIsMutating(seg) {
  const a = seg.args;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    if ((x === "-X" || x === "--request") && a[i + 1] && a[i + 1].toUpperCase() !== "GET" && a[i + 1].toUpperCase() !== "HEAD") return true;
    if (/^-X(?!GET|HEAD)[A-Z]+$/.test(x)) return true;
    if (/^(-d|--data.*|-F|--form|--json|-T|--upload-file|--post-data|--post-file|--method=(?!GET|HEAD).*)$/.test(x)) return true;
    if (seg.cmd !== "curl" && seg.cmd !== "wget" && /^(POST|PUT|PATCH|DELETE)$/.test(x)) return true;
  }
  return false;
}

const TERRAFORM_RISKY = new Set(["apply", "destroy", "import", "taint"]);
const HELM_RISKY = new Set(["install", "upgrade", "uninstall", "delete", "rollback"]);
const KUBECTL_RISKY = new Set(["delete", "apply", "replace", "patch", "scale", "drain", "cordon", "rollout", "edit", "set"]);

// Commands whose text is not checked for prod markers: they read, edit local
// files, or talk to git/GitHub. aws is covered by its own profile rule.
const NO_MARKER_CHECK = new Set([
  "cat", "less", "more", "head", "tail", "grep", "egrep", "rg", "ag", "ls", "find", "fd", "tree",
  "echo", "printf", "cd", "pwd", "which", "type", "wc", "sort", "uniq", "diff", "jq", "yq",
  "sed", "awk", "cut", "tr", "git", "gh", "glab", "code", "open", "touch", "mkdir", "cp", "mv",
  "ln", "chmod", "stat", "file", "du", "df", "ps", "kill", "sleep", "true", "false", "test", "[",
  "aws", "export", "source", ".", "set", "unset", "read", "tee", "xxd", "base64", "date",
]);

const ENV_FLAG = /env|stage|profile|context|cluster|namespace|host|url|endpoint|server|settings|dbname|database|uri|dsn/i;
const DB_CLIENTS = new Set(["psql", "pg_dump", "pg_restore", "pg_dumpall", "mysql", "mysqldump", "mariadb", "mongo", "mongosh",
  "mongodump", "mongorestore", "redis-cli", "sqlcmd", "clickhouse-client", "cqlsh", "dropdb", "createdb"]);
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/;

function markerHit(text, cfg) {
  for (const src of cfg.prodMarkers) {
    try {
      const m = new RegExp(src, "i").exec(text);
      if (m) return m[0];
    } catch {
      // a broken regex in the config is skipped, not fatal
    }
  }
  return null;
}

/** Prod markers in what picks an environment: env values, URLs, --env-like flags, a bare `prod` argument. */
export function prodTargetHit(seg, cfg) {
  const lower = seg.text.toLowerCase();
  const host = cfg.prodHosts.find((h) => lower.includes(h.toLowerCase()));
  if (host) return host;
  const values = Object.entries(seg.env).filter(([k]) => k !== "NODE_ENV").map(([, v]) => v);
  const { args } = seg;
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const flag = /^--?([A-Za-z][\w-]*)(?:=(.*))?$/.exec(a);
    if (flag) {
      if (ENV_FLAG.test(flag[1])) {
        if (flag[2] !== undefined) values.push(flag[2]);
        else if (args[i + 1] !== undefined) values.push(args[i + 1]);
      }
    } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(a)) {
      values.push(/^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(a)[1]);
    } else if (ASSIGNMENT.test(a)) {
      values.push(ASSIGNMENT.exec(a)[2]);
    } else if (!(args[i - 1] ?? "").startsWith("-")) {
      const hit = markerHit(a, cfg);
      if (hit && hit.length === a.length) return hit;
    }
  }
  for (const v of values) {
    const hit = markerHit(v, cfg);
    if (hit) return hit;
  }
  return null;
}

function segmentRule(seg, ctx) {
  const { cmd, args } = seg;
  if (cmd === "") return allow;
  if (cmd === "git") return gitRule(seg, ctx);
  if (cmd === "rm") return rmRule(seg, ctx);
  if (cmd === "aws") return awsRule(seg, ctx);
  if (cmd === "terraform") {
    const sub = args.find((a) => TERRAFORM_RISKY.has(a));
    return sub ? ask(`terraform ${sub}`, "changes real cloud infrastructure") : allow;
  }
  if (cmd === "kubectl" || cmd === "helm") {
    const verb = args.find((a) => (cmd === "kubectl" ? KUBECTL_RISKY : HELM_RISKY).has(a));
    if (!verb) return allow;
    const explicit = args.some((a) => /^--(context|kube-context)(=|$)/.test(a));
    const marker = prodMarkerHit(seg.text, ctx.config) ?? (explicit ? null : markerHit(ctx.kubeContext ?? "", ctx.config));
    return marker ? ask(`${cmd} ${verb}`, `changes a Kubernetes cluster that looks like production (${marker})`) : allow;
  }
  if (cmd === "find") {
    const firstExpr = args.findIndex((a) => a.startsWith("-") || a === "(" || a === "!");
    const roots = firstExpr === -1 ? args : args.slice(0, firstExpr);
    if (args.includes("-delete") && roots.some(isCatastrophicRmTarget)) return deny(`find ${roots.join(" ")} -delete`, "deletes from the root or home directory");
    if (args.includes("-delete") && roots.some((r) => r === "/" || /^\/(Users|home|etc|usr|var|System|Library)\/?$/.test(r))) {
      return ask(`find ${roots.join(" ")} -delete`, "deletes files across a system directory");
    }
  }
  if (DB_CLIENTS.has(cmd)) {
    const marker = prodMarkerHit(seg.text, ctx.config);
    return marker ? ask(`${cmd} … ${marker}`, `runs against a database that looks like production (found "${marker}")`) : allow;
  }
  if (NO_MARKER_CHECK.has(cmd)) return allow;
  const marker = prodTargetHit(seg, ctx.config);
  if (!marker) return allow;
  if (HTTP_CLIENTS.has(cmd) && !httpIsMutating(seg)) return allow; // reading from prod is fine
  return ask(`${cmd} … ${marker}`, `seems to target a production environment (found "${marker}")`);
}

const RANK = { allow: 0, ask: 1, deny: 2 };

/**
 * Classifies a Bash command.
 * ctx: { config, envAwsProfile?, currentBranch?, cwd?, kubeContext? } (each a string or null)
 * Returns { action: "allow" } or { action: "ask" | "deny", label, reason }.
 */
export function classify(command, ctx) {
  const shellEnv = {};
  const full = { config: DEFAULT_CONFIG, envAwsProfile: null, currentBranch: null, cwd: null, kubeContext: null, ...ctx, shellEnv };
  let worst = allow;
  for (const seg of segments(String(command ?? ""))) {
    if (seg.cmd === "") Object.assign(shellEnv, seg.env);
    if (seg.cmd === "export") {
      for (const m of seg.args.map((a) => ASSIGNMENT.exec(a)).filter(Boolean)) shellEnv[m[1]] = m[2];
    }
    if (seg.cmd === "unset") {
      for (const name of seg.args) delete shellEnv[name];
    }
    const r = segmentRule(seg, full);
    if (RANK[r.action] > RANK[worst.action]) worst = r;
    if (worst.action === "deny") break;
  }
  return worst;
}

/** True when a kubectl/helm change has no explicit context, so the current kube context decides. */
export function needsKubeContext(command) {
  return segments(String(command ?? "")).some((s) => (s.cmd === "kubectl" && s.args.some((a) => KUBECTL_RISKY.has(a)))
    || (s.cmd === "helm" && s.args.some((a) => HELM_RISKY.has(a))));
}

/** True when the command may force-push and so needs the current branch to judge. */
export function needsCurrentBranch(command) {
  return /\bgit\b[^\n;&|]*\bpush\b/.test(command) && /(\s-[a-zA-Z]*f|--force|\s\+)/.test(command);
}
