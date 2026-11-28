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

// ---------------------------------------------------------------- parsing

/** Drops heredoc bodies, so text inside `cat <<EOF ... EOF` is not read as commands. */
export function stripHeredocs(command) {
  return command.replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$)/g, "<<heredoc");
}

/** Splits one shell segment into words, honouring quotes. */
export function tokenize(text) {
  const words = [];
  let cur = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (/\s/.test(c)) {
      if (cur !== null) words.push(cur);
      cur = null;
      continue;
    }
    cur ??= "";
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end === -1 ? text.length : end;
      cur += text.slice(i + 1, stop);
      i = stop;
    } else if (c === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
        if (text[i] === "\\" && i + 1 < text.length) i += 1;
        cur += text[i];
      }
    } else if (c === "\\" && i + 1 < text.length) {
      i += 1;
      cur += text[i];
    } else {
      cur += c;
    }
  }
  if (cur !== null) words.push(cur);
  return words;
}

/** Splits a command on && || ; | & and newlines that are outside quotes. */
export function splitCommand(command) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (quote) {
      cur += c;
      if (c === "\\" && quote === '"' && i + 1 < command.length) {
        i += 1;
        cur += command[i];
      } else if (c === quote) {
        quote = null;
      }
      continue;
    }
    if (c === "\\" && i + 1 < command.length) {
      i += 1;
      cur += c + command[i];
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      parts.push(cur);
      cur = "";
      i += 1;
      continue;
    }
    if (c === ";" || c === "\n" || c === "|" || (c === "&" && !/[<>]$/.test(cur) && command[i + 1] !== ">")) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  return parts;
}

const PREFIXES = new Set(["sudo", "command", "exec", "env", "nohup", "time", "then", "do", "else", "!", "xargs"]);

/** { cmd, args, env, text } for one segment, or null when it is empty. */
export function parseSegment(segment) {
  const text = segment.trim().replace(/^[({]+\s*/, "").replace(/\s*[)}]+$/, "");
  const words = tokenize(text);
  const env = {};
  let changed = true;
  while (changed && words.length > 0) {
    changed = false;
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(words[0]);
    if (assign) {
      env[assign[1]] = assign[2];
      words.shift();
      changed = true;
    } else if (PREFIXES.has(words[0])) {
      words.shift();
      while (words.length > 0 && /^-/.test(words[0]) && words[0] !== "--") {
        words.shift(); // sudo -E, env -i, ...
      }
      changed = true;
    }
  }
  if (words.length === 0) {
    return Object.keys(env).length > 0 ? { cmd: "", args: [], env, text } : null;
  }
  const cmd = words[0].split("/").pop();
  return { cmd, args: words.slice(1), env, text };
}

export function segments(command) {
  return splitCommand(stripHeredocs(command).replace(/\\\n/g, " "))
    .map(parseSegment)
    .filter((s) => s !== null);
}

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
    return ask(`git branch ${rest.join(" ")}`, "deletes the branch along with unmerged commits");
  }
  if (sub === "stash" && (rest[0] === "drop" || rest[0] === "clear")) {
    return ask(`git stash ${rest[0]}`, "deletes the stashed changes");
  }
  if (sub === "reset" && rest.includes("--hard")) {
    return ask("git reset --hard", "uncommitted changes will be lost for good");
  }
  if (sub === "clean") {
    const forced = rest.some((a) => a === "--force" || (/^-[a-zA-Z]+$/.test(a) && a.includes("f")));
    const dry = rest.some((a) => a === "--dry-run" || (/^-[a-zA-Z]+$/.test(a) && a.includes("n")));
    if (forced && !dry) return ask("git clean -f", "deletes untracked files for good");
  }
  const discardReason = "discards uncommitted changes in the working tree";
  if (sub === "checkout") {
    const dd = rest.indexOf("--");
    if (rest.includes(".") || rest.includes("-f") || rest.includes("--force") || (dd !== -1 && dd < rest.length - 1)) {
      return ask(`git checkout ${rest.join(" ")}`, discardReason);
    }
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
    return ask(`git push --delete → ${deleted.join(", ")}`, "deletes a branch on the remote");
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
  return ask(`git push --force${shown ? ` → ${shown}` : ""}`, "force-push rewrites history on the remote");
}

function rmRule(seg, ctx) {
  const flags = seg.args.filter((a) => a.startsWith("-") && a !== "-");
  const recursive = flags.some((f) => f === "--recursive" || (/^-[^-]/.test(f) && /[rR]/.test(f)));
  if (!recursive) return allow;
  const targets = seg.args.filter((a) => !a.startsWith("-"));
  const label = `rm ${flags.join(" ")} ${targets.join(" ")}`.trim();
  if (targets.some(isCatastrophicRmTarget)) return deny(label, "deletes the root or home directory");
  if (targets.length > 0 && targets.every((t) => isSafeRmTarget(t, ctx.config, ctx.cwd))) return allow;
  return ask(label, "recursive delete");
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
  const candidates = [profile, seg.env.AWS_PROFILE, seg.env.AWS_DEFAULT_PROFILE,
    ctx.shellEnv?.AWS_PROFILE, ctx.shellEnv?.AWS_DEFAULT_PROFILE, ctx.envAwsProfile].filter(Boolean);
  profile = candidates.find((p) => isProdProfile(p, ctx.config)) ?? null;
  if (!profile) return allow;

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
  return ask(label, `change in a prod AWS account (profile ${profile})`);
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

const ENV_FLAG = /env|stage|profile|context|cluster|namespace|host|url|endpoint|server/i;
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
      values.push(a);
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
    return sub ? ask(`terraform ${sub}`, "changes infrastructure") : allow;
  }
  if (cmd === "kubectl") {
    const verb = args.find((a) => KUBECTL_RISKY.has(a));
    const marker = verb ? prodMarkerHit(seg.text, ctx.config) : null;
    return marker ? ask(`kubectl ${verb}`, `changes a cluster that looks like prod (${marker})`) : allow;
  }
  if (NO_MARKER_CHECK.has(cmd)) return allow;
  const marker = prodTargetHit(seg, ctx.config);
  if (!marker) return allow;
  if (HTTP_CLIENTS.has(cmd) && !httpIsMutating(seg)) return allow; // reading from prod is fine
  return ask(`${cmd} … ${marker}`, `command seems to target a prod environment (found "${marker}")`);
}

const RANK = { allow: 0, ask: 1, deny: 2 };

/**
 * Classifies a Bash command.
 * ctx: { config, envAwsProfile?: string|null, currentBranch?: string|null, cwd?: string|null }
 * Returns { action: "allow" } or { action: "ask" | "deny", label, reason }.
 */
export function classify(command, ctx) {
  const shellEnv = {};
  const full = { config: DEFAULT_CONFIG, envAwsProfile: null, currentBranch: null, cwd: null, ...ctx, shellEnv };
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

/** True when the command may force-push and so needs the current branch to judge. */
export function needsCurrentBranch(command) {
  return /\bgit\b[^\n;&|]*\bpush\b/.test(command) && /(\s-[a-zA-Z]*f|--force|\s\+)/.test(command);
}
