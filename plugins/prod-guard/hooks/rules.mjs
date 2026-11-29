import { gitSubcommand, HTTP_CLIENTS, httpRequest, segments } from "./shell.mjs";

export { parseSegment, segments, splitCommand, stripHeredocs, tokenize } from "./shell.mjs";

const OLD_MARKER = "\\b(prod|production|prd)\\b";
const MARKER = "(?<![a-z0-9])(prod|production|prd)(?![a-z0-9])";

export const DEFAULT_CONFIG = Object.freeze({
  prodAwsProfiles: ["prod", "production", "prd"],
  prodMarkers: [MARKER],
  prodHosts: [],
  protectedBranches: ["main", "master", "develop", "release/*"],
  safeRmPaths: [
    "node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache",
    ".ruff_cache", ".tox", "dist", "build", "coverage", "htmlcov", ".coverage",
    "allure-results", "allure-report", "test-results", "playwright-report",
    "screenshots", "videos", "traces", "reports", ".claude/worktrees", "/tmp",
    ".next", ".nuxt", ".turbo", ".cache", ".parcel-cache", "target", "tmp",
    "/private/tmp", "/var/folders", "$TMPDIR",
  ],
});

const ANYWHERE_SAFE = new Set([
  "node_modules", ".venv", "venv", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache",
  ".tox", ".next", ".nuxt", ".turbo", ".cache", ".parcel-cache", ".coverage",
]);

export function normalizeConfig(raw) {
  const cfg = { ...DEFAULT_CONFIG };
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (Array.isArray(raw[key])) {
        cfg[key] = raw[key].filter((v) => typeof v === "string" && v.length > 0);
      }
    }
  }
  cfg.prodMarkers = cfg.prodMarkers.map((m) => (m === OLD_MARKER ? MARKER : m));
  return cfg;
}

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

function markerHit(text, cfg) {
  for (const src of cfg.prodMarkers) {
    try {
      const m = new RegExp(src, "i").exec(text);
      if (m) return m[0];
    } catch {}
  }
  return null;
}

export function prodMarkerHit(text, cfg) {
  const hit = markerHit(text, cfg);
  if (hit) return hit;
  const lower = text.toLowerCase();
  return cfg.prodHosts.find((host) => lower.includes(host.toLowerCase())) ?? null;
}

function cleanPath(p) {
  return p.replace(/\/{2,}/g, "/").replace(/^\.\//, "").replace(/\/\*+$/, "").replace(/\/+$/, "");
}

export function isSafeRmTarget(target, cfg, cwd = null, cdAway = false) {
  let t = cleanPath(target).replace(/^\$\{TMPDIR\}/, "$TMPDIR");
  if (cwd && t.startsWith(`${cwd}/`)) t = t.slice(cwd.length + 1);
  if (t === "" || t.includes("..") || t === "*" || t === ".") return false;
  if (/^[~$]/.test(t) && !/^\$TMPDIR(\/|$)/.test(t)) return false;
  return cfg.safeRmPaths.some((raw) => {
    const s = cleanPath(raw);
    if (s.startsWith("/") || s.startsWith("$")) return t.startsWith(`${s}/`) && t.length > s.length + 1;
    if (t.startsWith("/") || t.startsWith("$") || cdAway) return false;
    if (t === s || t.startsWith(`${s}/`)) return true;
    return ANYWHERE_SAFE.has(s) && (t.endsWith(`/${s}`) || t.includes(`/${s}/`));
  });
}

function isCatastrophicRmTarget(target) {
  const t = target.trim().replace(/\/{2,}/g, "/").replace(/(\/\.)+\/?$/, "").replace(/\/\*?$/, "");
  return ["", "~", "$HOME", "${HOME}"].includes(t);
}

const allow = { action: "allow" };
const ask = (label, reason) => ({ action: "ask", label, reason });
const deny = (label, reason) => ({ action: "deny", label, reason });

const LONG_FLAGS = {
  push: ["--mirror", "--delete", "--force", "--force-with-lease", "--force-if-includes", "--all", "--tags", "--dry-run", "--branches"],
  reset: ["--hard", "--soft", "--mixed", "--merge", "--keep"],
  checkout: ["--force", "--patch", "--ours", "--theirs"],
  switch: ["--force", "--discard-changes", "--force-create"],
  clean: ["--force", "--dry-run"],
  branch: ["--delete", "--force"],
};

function expandFlags(sub, rest) {
  const known = LONG_FLAGS[sub] ?? [];
  return rest.map((a) => {
    if (!a.startsWith("--") || a.length < 3 || known.includes(a.split("=")[0])) return a;
    const [name, ...value] = a.split("=");
    const hits = known.filter((k) => k.startsWith(name));
    return hits.length === 1 ? [hits[0], ...value].join("=") : a;
  });
}

function shortLetters(rest) {
  return rest.filter((a) => /^-[a-zA-Z0-9]+$/.test(a)).join("");
}

function gitRule(seg, ctx) {
  const { sub, rest: raw } = gitSubcommand(seg.args);
  const rest = expandFlags(sub, raw);
  const short = shortLetters(rest);
  if (sub === "push") return pushRule(rest, short, ctx);
  if (sub === "branch" && (short.includes("D")
      || ((short.includes("d") || rest.includes("--delete")) && (short.includes("f") || rest.includes("--force"))))) {
    return ask(`git branch ${rest.join(" ")}`, "deletes the branch, including commits not merged anywhere");
  }
  if (sub === "branch" && (/[fMC]/.test(short) || rest.includes("--force"))) {
    const moved = rest.filter((a) => !a.startsWith("-")).find((b) => isProtectedBranch(b, ctx.config));
    if (moved) return ask(`git branch ${rest.join(" ")}`, `moves protected branch ${moved}; its commits may be lost`);
  }
  if (sub === "update-ref") return ask(`git update-ref ${rest.join(" ")}`, "rewrites where a branch points; commits can be lost");
  if (sub === "stash" && (rest[0] === "drop" || rest[0] === "clear")) return ask(`git stash ${rest[0]}`, "deletes the stashed changes");
  if (sub === "reset" && rest.includes("--hard")) return ask("git reset --hard", "throws away all uncommitted changes; there is no undo");
  if (sub === "clean") {
    const forced = rest.includes("--force") || short.includes("f");
    const dry = rest.includes("--dry-run") || short.includes("n");
    if (forced && !dry) return ask("git clean -f", "deletes files git does not track; there is no undo");
  }
  const discardReason = "throws away uncommitted changes in these files; there is no undo";
  if (sub === "checkout") {
    const dd = rest.indexOf("--");
    const positional = (dd === -1 ? rest : rest.slice(0, dd))
      .filter((a, k, all) => !a.startsWith("-") && !/^[0-9]*[<>]/.test(a) && !/^[0-9]*[<>]+&?$/.test(all[k - 1] ?? ""));
    const creates = /[bB]/.test(short) || rest.includes("--orphan");
    const fileLike = positional.some((p) => p === "." || FILE_EXT.test(p) || PLAIN_FILES.test(p));
    if (rest.includes("--force") || rest.includes("--patch") || /[fp]/.test(short) || (dd !== -1 && dd < rest.length - 1)
        || (!creates && (fileLike || positional.length >= 2))) {
      return ask(`git checkout ${rest.join(" ")}`, discardReason);
    }
  }
  if (sub === "switch" && (/f/.test(short) || rest.includes("--force") || rest.includes("--discard-changes"))) {
    return ask(`git switch ${rest.join(" ")}`, discardReason);
  }
  if (sub === "restore") {
    const stagedOnly = (rest.includes("--staged") || short.includes("S")) && !rest.includes("--worktree") && !short.includes("W");
    if (!stagedOnly && rest.some((a) => !a.startsWith("-"))) return ask(`git restore ${rest.join(" ")}`, discardReason);
  }
  return allow;
}

const PLAIN_FILES = /(^|\/)(Makefile|Dockerfile|Procfile|Gemfile|Rakefile|Jenkinsfile|Vagrantfile|Brewfile|Justfile|README|LICENSE|CHANGELOG|CODEOWNERS)$/;
const FILE_EXT = /\.(py|pyi|[cm]?[jt]sx?|json|md|ya?ml|toml|css|scss|html|go|rs|java|kt|rb|php|sh|txt|cfg|ini|lock|sql|xml|vue|svelte)$/i;

const PUSH_VALUE_OPTS = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);

function pushRule(rest, short, ctx) {
  const flags = [];
  const positional = [];
  for (let j = 0; j < rest.length; j += 1) {
    if (PUSH_VALUE_OPTS.has(rest[j])) j += 1;
    else if (rest[j].startsWith("-")) flags.push(rest[j]);
    else positional.push(rest[j]);
  }
  if (flags.includes("--dry-run") || short.includes("n")) return allow;
  const refs = positional.slice(1);
  if (flags.includes("--mirror")) return deny("git push --mirror", "overwrites and deletes branches on the remote, protected ones included");
  const deleting = flags.includes("--delete") || short.includes("d");
  const deleted = deleting
    ? refs.map((r) => r.replace(/^\+/, "").split(":").pop())
    : refs.filter((r) => /^\+?:./.test(r)).map((r) => r.replace(/^\+?:/, ""));
  if (deleted.length > 0) {
    const protectedRef = deleted.find((b) => isProtectedBranch(b, ctx.config));
    if (protectedRef) return deny(`git push --delete → ${protectedRef}`, `deletes protected branch ${protectedRef} on the remote`);
    return ask(`git push --delete → ${deleted.join(", ")}`, "deletes a branch on the server");
  }
  const force = short.includes("f") || refs.some((r) => r.startsWith("+"))
    || flags.some((a) => a === "--force" || a.startsWith("--force-with-lease") || a === "--force-if-includes");
  if (!force) return allow;
  if (flags.includes("--all") || flags.includes("--branches")) {
    return deny("git push --force --all", "force-pushes every branch, protected ones included");
  }
  const targets = (refs.length > 0 ? refs : [""]).map((r) => {
    const ref = r.replace(/^\+/, "");
    const t = ref.includes(":") ? ref.split(":")[1] : ref;
    return !t || t === "HEAD" || t === "@" ? ctx.currentBranch ?? "" : t;
  });
  const protectedTarget = targets.find((t) => isProtectedBranch(t, ctx.config));
  if (protectedTarget) return deny(`git push --force → ${protectedTarget}`, `force-push to protected branch ${protectedTarget}`);
  const shown = flags.includes("--tags") ? "tags" : targets.filter(Boolean).join(", ");
  return ask(`git push --force${shown ? ` → ${shown}` : ""}`,
    "force-push replaces history on the server; other people's commits there can be lost");
}

function rmRule(seg, ctx) {
  const flags = seg.args.filter((a) => a.startsWith("-") && a !== "-");
  const recursive = flags.some((f) => f === "--recursive" || (/^-[^-]/.test(f) && /[rR]/.test(f)));
  if (!recursive) return allow;
  const targets = seg.args.filter((a) => !a.startsWith("-") && a !== "");
  if (targets.length === 0) return allow;
  const label = `rm ${flags.join(" ")} ${targets.join(" ")}`.trim();
  if (targets.some(isCatastrophicRmTarget)) return deny(label, "deletes the root or home directory");
  if (targets.length > 0 && targets.every((t) => isSafeRmTarget(t, ctx.config, ctx.cwd, ctx.cdAway))) return allow;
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
    if (a.startsWith("--profile=")) {
      profile = a.slice(10);
      continue;
    }
    if (a === "--profile") {
      profile = args[i + 1] ?? null;
      i += 1;
      continue;
    }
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
  if (args.some((a) => /^--(dryrun|dry-run)$/.test(a))) return allow;
  const [, , from = "", to = ""] = positional;
  if (service === "s3" && (op === "cp" || op === "sync") && from.startsWith("s3://") && !to.startsWith("s3://")) return allow;
  const syncDelete = service === "s3" && op === "sync" && args.includes("--delete");
  if (AWS_DESTRUCTIVE.test(op) || syncDelete) return deny(label, `destructive operation in a prod AWS account (profile ${profile})`);
  if (AWS_READ.test(op)) return allow;
  return ask(label, `changes something in a production AWS account (profile ${profile})`);
}

const INFRA = {
  terraform: /^(apply|destroy|import|taint|untaint|force-unlock)$/,
  tofu: /^(apply|destroy|import|taint|untaint|force-unlock)$/,
  terragrunt: /^(apply|destroy|import|taint|untaint|force-unlock|run-all)$/,
  pulumi: /^(up|update|destroy|refresh|import|cancel)$/,
  cdk: /^(deploy|destroy)$/,
  sam: /^(deploy|delete|sync)$/,
  serverless: /^(deploy|remove|rollback)$/,
  sls: /^(deploy|remove|rollback)$/,
};
const INFRA_PAIRS = /\b(state (rm|mv|push|replace-provider)|workspace delete|stack rm|state delete|run-all (apply|destroy))\b/;
const KUBECTL_RISKY = new Set(["delete", "apply", "replace", "patch", "scale", "drain", "cordon", "uncordon", "edit", "set", "create",
  "run", "exec", "label", "annotate", "taint", "cp", "expose", "autoscale"]);
const KUBECTL_VALUE_OPTS = /^(-n|--namespace|--context|--kubeconfig|-l|--selector|-c|--container|-f|--filename|-o|--output|--cluster|--user|-s|--server)$/;
const HELM_RISKY = new Set(["install", "upgrade", "uninstall", "delete", "rollback"]);
const HELM_READ = new Set(["list", "ls", "status", "get", "history", "template", "lint", "show", "search", "repo", "version", "env", "diff"]);
const KUBECTL_READ = new Set(["get", "describe", "logs", "top", "explain", "api-resources", "api-versions", "version", "config", "auth",
  "port-forward", "proxy", "wait", "events", "diff", "cluster-info"]);
const NET_CMDS = new Set([...HTTP_CLIENTS, "ssh", "scp", "sftp", "rsync", "mosh", "nc", "telnet"]);
const DB_CLIENTS = new Set(["psql", "pg_dump", "pg_restore", "pg_dumpall", "mysql", "mysqldump", "mariadb", "mongo", "mongosh",
  "mongodump", "mongorestore", "redis-cli", "sqlcmd", "clickhouse-client", "cqlsh", "dropdb", "createdb", "bq", "cockroach"]);
const BUILD_TOOLS = new Set(["eslint", "cargo", "vite", "webpack", "next", "tsc", "rollup", "esbuild", "parcel", "babel", "go",
  "gradle", "gradlew", "mvn", "prettier", "stylelint", "nx", "turbo", "astro", "nuxt", "ng", "swc"]);
const DEPLOYISH = new Set(["ssh", "scp", "rsync", "sftp", "kubectl", "helm", "helmfile", "terraform", "tofu", "terragrunt", "pulumi",
  "cdk", "serverless", "sls", "vercel", "netlify", "fly", "flyctl", "heroku", "gcloud", "az", "doctl", "ansible", "ansible-playbook",
  "kamal", "cap", "fab", "eb", "copilot", "railway", "render", "wrangler", "firebase", "supabase", "docker", "docker-compose", "podman"]);
const ACTION_WORD = /deploy|release|migrat|publish|rollout|ship|promote|provision|seed|drop|destroy|teardown|restore/i;
const NO_MARKER_CHECK = new Set([
  "cat", "less", "more", "head", "tail", "grep", "egrep", "rg", "ag", "ls", "find", "fd", "tree",
  "echo", "printf", "cd", "pwd", "which", "type", "wc", "sort", "uniq", "diff", "jq", "yq",
  "sed", "awk", "cut", "tr", "git", "gh", "glab", "code", "open", "touch", "mkdir", "cp", "mv",
  "ln", "chmod", "stat", "file", "du", "df", "ps", "kill", "sleep", "true", "false", "test", "[",
  "aws", "export", "source", ".", "set", "unset", "read", "tee", "xxd", "base64", "date",
]);
const LINTERS = new Set(["yamllint", "ruff", "pytest", "nano", "vim", "nvim", "code", "shellcheck", "eslint", "mypy", "black", "prettier",
  "cat", "less", "jq", "yq", "pylint", "flake8", "hadolint", "actionlint", "tflint", "markdownlint"]);
const SHORT_ENV = { "ansible-playbook": "i", ansible: "i", kamal: "d", heroku: "a", helmfile: "e", "docker-compose": "f" };
const ENV_FLAG = /^(env|environment|stage|profile|context|kube-?context|kubeconfig|cluster|namespace|host|url|endpoint|server|settings|dbname|database|uri|dsn|target|app|project|workspace|account|subscription|tenant|site|e|E)$|env$|host$|url$/i;
const ASSIGNMENT = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
const HOSTISH = /^(?:[\w.+-]+@)?([a-z0-9-]+(?:\.[a-z0-9-]+)+|[a-z0-9-]+(?=:[/~]|:\d))(?::\d+)?(?:[/:]|$)/i;

function packageInstall(seg) {
  const pm = ["npm", "yarn", "pnpm", "bun"].includes(seg.cmd)
    && (["install", "i", "ci", "add", "audit", "prune", "build", "list", "ls", "outdated", "why"].includes(seg.args[0])
      || (/^workspaces?$/.test(seg.args[0] ?? "") && !seg.args.some((a) => ACTION_WORD.test(a))
        && seg.args.some((a) => /^(focus|install|build|lint|test|typecheck|check)\b/.test(a)))
      || (seg.args[0] === "deploy" && seg.cmd === "pnpm")
      || (seg.args[0] === "run" && /^(build|lint|test|format|typecheck|check|dev|start|compile)\b/.test(seg.args[1] ?? "")));
  const build = (seg.cmd === "docker" || seg.cmd === "podman") && (seg.args[0] === "build" || (seg.args[0] === "buildx" && seg.args[1] === "build"));
  return pm || build;
}

function pathLike(a) {
  return a.includes("/") || /\.[a-z0-9]{1,5}$/i.test(a);
}

/** A prod marker where an environment is picked: env values, hosts, env flags, deploy args. */
export function prodTargetHit(seg, cfg, shellEnv = {}) {
  const lower = seg.text.toLowerCase();
  const host = cfg.prodHosts.find((h) => lower.includes(h.toLowerCase()));
  if (host) return host;
  if (BUILD_TOOLS.has(seg.cmd) || packageInstall(seg)) return null;
  const values = [...Object.entries(seg.env), ...Object.entries(shellEnv)]
    .filter(([k]) => k !== "NODE_ENV" && !k.startsWith("AWS_") && !k.startsWith("__")).map(([, v]) => v);
  const lint = LINTERS.has(seg.cmd);
  const deployish = DEPLOYISH.has(seg.cmd) || DB_CLIENTS.has(seg.cmd) || (!lint && (ACTION_WORD.test(seg.cmd)
    || seg.args.some((a) => ACTION_WORD.test(a) && !a.startsWith("-"))));
  const { args } = seg;
  const shortEnv = SHORT_ENV[seg.cmd === "docker" && args[0] === "compose" ? "docker-compose" : seg.cmd];
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    const flag = /^--?([A-Za-z][\w-]*)(?:=(.*))?$/.exec(a);
    if (flag) {
      const named = a.startsWith("--") ? markerHit(flag[1], cfg) : null;
      if (named) return named;
      if (ENV_FLAG.test(flag[1])) {
        const v = flag[2] ?? args[i + 1];
        if (v !== undefined && !/^NODE_ENV=/.test(v)) values.push(v);
      }
    } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(a)) {
      values.push(/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/?#]*)/i.exec(a)[1]);
    } else if (ASSIGNMENT.test(a)) {
      if (!/^NODE_ENV=/.test(a)) values.push(ASSIGNMENT.exec(a)[2]);
    } else if (NET_CMDS.has(seg.cmd) && HOSTISH.test(a)) {
      values.push(HOSTISH.exec(a)[1]);
    } else if (shortEnv && new RegExp(`^-[${shortEnv}]$`).test(args[i - 1] ?? "")) {
      const hit = markerHit(a, cfg);
      if (hit) return hit;
    } else if (deployish && !(args[i - 1] ?? "").startsWith("-") && !(lint && pathLike(a))) {
      const hit = markerHit(a, cfg);
      if (hit) return hit;
    }
  }
  for (const v of values) {
    const hit = markerHit(String(v), cfg);
    if (hit) return hit;
  }
  return null;
}

function kubeRule(seg, ctx) {
  const words = seg.args.filter((a, i) => !a.startsWith("-") && !KUBECTL_VALUE_OPTS.test(seg.args[i - 1] ?? ""));
  const known = seg.cmd === "kubectl" ? new Set([...KUBECTL_RISKY, ...KUBECTL_READ, "rollout"]) : new Set([...HELM_RISKY, ...HELM_READ]);
  const groups = /^(plugin|plugins|repo|registry|dependency|completion|env|search|show|config|auth|certificate|kustomize|krew|cluster-info)$/;
  const at = groups.test(words.find((w) => known.has(w) || groups.test(w)) ?? "") ? -1 : words.findIndex((w) => known.has(w));
  const first = words[at] ?? "";
  let verb = null;
  if (seg.cmd === "kubectl" && first === "rollout") verb = /^(restart|undo|pause|resume)$/.test(words[at + 1] ?? "") ? `rollout ${words[at + 1]}` : null;
  else if (seg.cmd === "kubectl") verb = KUBECTL_RISKY.has(first) ? first : null;
  else verb = HELM_RISKY.has(first) ? first : null;
  if (!verb || seg.args.some((a) => /^--dry-run/.test(a))) return allow;
  const explicit = seg.args.some((a) => /^--(context|kube-context|kubeconfig)(=|$)/.test(a));
  const kubeEnv = ctx.shellEnv?.KUBECONFIG ?? seg.env.KUBECONFIG;
  const marker = prodMarkerHit(seg.text, ctx.config)
    ?? (kubeEnv ? prodMarkerHit(kubeEnv, ctx.config) : null)
    ?? (explicit ? null : markerHit(ctx.shellEnv?.__kubeContext ?? ctx.kubeContext ?? "", ctx.config));
  return marker ? ask(`${seg.cmd} ${verb}`, `changes a Kubernetes cluster that looks like production (${marker})`) : allow;
}

function segmentRule(seg, ctx) {
  const { cmd, args } = seg;
  if (cmd === "") return allow;
  if (cmd === "git") return gitRule(seg, ctx);
  if (cmd === "rm") return rmRule(seg, ctx);
  if (cmd === "aws") return awsRule(seg, ctx);
  if (INFRA[cmd]) {
    const words = args.filter((a) => !a.startsWith("-"));
    const joined = words.join(" ");
    if (words[0] === "run-all" && !/^run-all (apply|destroy)/.test(joined)) return allow;
    if (INFRA[cmd].test(words[0] ?? "") || INFRA_PAIRS.test(joined)) {
      return ask(`${cmd} ${words.slice(0, 2).join(" ")}`, "changes real cloud infrastructure");
    }
    return allow;
  }
  if (cmd === "helmfile") {
    const marker = prodTargetHit(seg, ctx.config, ctx.shellEnv);
    const changes = args.some((a) => /^(apply|sync|destroy|delete)$/.test(a));
    return marker && changes ? ask(`helmfile … ${marker}`, `changes a Kubernetes cluster that looks like production (${marker})`) : allow;
  }
  if (cmd === "kubectl" || cmd === "helm") return kubeRule(seg, ctx);
  if (cmd === "find") {
    const firstExpr = args.findIndex((a) => a.startsWith("-") || a === "(" || a === "!");
    const roots = firstExpr === -1 ? args : args.slice(0, firstExpr);
    if (args.includes("-delete") && roots.some(isCatastrophicRmTarget)) {
      return deny(`find ${roots.join(" ")} -delete`, "deletes from the root or home directory");
    }
    if (args.includes("-delete") && roots.some((r) => r === "/" || /^\/(Users|home|etc|usr|var|System|Library)\/?$/.test(r))) {
      return ask(`find ${roots.join(" ")} -delete`, "deletes files across a system directory");
    }
    if (args.includes("-delete") && roots.length > 0 && roots.every((r) => r !== "." && isSafeRmTarget(r, ctx.config, ctx.cwd, ctx.cdAway))) {
      return allow;
    }
    const filtered = args.some((a) => /^-(i?name|i?path|i?regex|newer|mtime|mmin|size)$/.test(a)) && !args.some((a) => a === "!" || a === "-not");
    if (args.includes("-delete") && !filtered) {
      return ask(`find ${roots.join(" ")} -delete`, "deletes every file it finds; there is no undo");
    }
  }
  if (DB_CLIENTS.has(cmd)) {
    const marker = prodTargetHit(seg, ctx.config, ctx.shellEnv) ?? prodMarkerHit(seg.text, ctx.config);
    if (!marker || readOnlySql(seg)) return allow;
    return ask(`${cmd} … ${marker}`, `runs against a database that looks like production (found "${marker}")`);
  }
  if (NO_MARKER_CHECK.has(cmd)) return allow;
  const marker = prodTargetHit(seg, ctx.config, ctx.shellEnv);
  if (!marker) return allow;
  if (HTTP_CLIENTS.has(cmd) && !httpRequest(seg).writes) return allow;
  if (!envMarker(seg, ctx) && readOnlyCall(seg)) return allow;
  return ask(`${cmd} … ${marker}`, `seems to target a production environment (found "${marker}")`);
}

const READ_VERBS = new Set(["get", "list", "describe", "read", "show", "logs", "log", "tail", "status", "ls", "cat", "info", "view",
  "history", "top", "version", "help", "whoami", "inspect", "ps", "images", "print", "diff", "plan", "browse", "open"]);
const MUTATE = /^(create|delete|deploy|apply|update|set|put|post|patch|rm|remove|destroy|drop|run|exec|restart|stop|start|scale|reset|push|upload|import|release|rollback|terminate|promote|migrate|write|add|edit|replace|kill|purge|clear|sync|up|down)$/i;
const READ_REMOTE = /^(tail|cat|less|more|head|grep|ls|journalctl|ps|df|du|top|htop|uptime|free|whoami|hostname|uname|systemctl\s+status|docker\s+(ps|logs|images|inspect)|kubectl\s+(get|describe|logs|top))\b/;
const READ_SQL = /^\s*((select|show|explain|describe|desc|with)\b|\\(d[a-zA-Z+]*|l\+?|x|\?|conninfo|timing|dn\+?)(\s|$))/i;
const WRITE_SQL = /\b(insert|update|delete|drop|alter|truncate|create|grant|revoke|vacuum)\b/i;

function envMarker(seg, ctx) {
  const values = [...Object.entries(seg.env), ...Object.entries(ctx.shellEnv ?? {})]
    .filter(([k]) => k !== "NODE_ENV" && !k.startsWith("AWS_") && !k.startsWith("__")).map(([, v]) => v);
  return values.some((v) => markerHit(String(v), ctx.config));
}

function readOnlyCall(seg) {
  const words = seg.args.filter((a, i) => !a.startsWith("-") && !/^-/.test(seg.args[i - 1] ?? "") || i === 0 && !a.startsWith("-"));
  if (seg.cmd === "ssh" || seg.cmd === "mosh") {
    const remote = words.slice(1).join(" ");
    return remote !== "" && !/[;&|>`\n]|\$\(/.test(remote) && READ_REMOTE.test(remote);
  }
  return words.some((w) => READ_VERBS.has(w.toLowerCase())) && !words.some((w) => MUTATE.test(w));
}

function readOnlySql(seg) {
  const at = seg.args.findIndex((a) => /^(-c|--command|-e|--execute|--eval)$/.test(a));
  const sql = at === -1 ? seg.args.find((a) => /^--(command|execute|eval)=/.test(a))?.replace(/^--\w+=/, "") : seg.args[at + 1];
  if (seg.cmd === "bq" && seg.args.some((a) => /^(ls|show|head)$/.test(a))) return true;
  return sql !== undefined && READ_SQL.test(sql) && !WRITE_SQL.test(sql);
}

const RANK = { allow: 0, ask: 1, deny: 2 };

function leavesSessionDir(target, cwd) {
  if (!target || target === "." || target === "-") return false;
  if (/^(~|\$HOME|\.\.)/.test(target)) return true;
  return target.startsWith("/") && !(cwd && (target === cwd || target.startsWith(`${cwd}/`)));
}

/** allow, or ask/deny with label and reason; ctx: config, envAwsProfile, currentBranch, cwd, kubeContext. */
export function classify(command, ctx) {
  const shellEnv = {};
  const full = {
    config: DEFAULT_CONFIG, envAwsProfile: null, currentBranch: null, cwd: null, kubeContext: null,
    ...ctx, shellEnv, cdAway: false,
  };
  let worst = allow;
  for (const seg of segments(String(command ?? ""))) {
    if (seg.cmd === "") Object.assign(shellEnv, seg.env);
    if (seg.cmd === "export") {
      for (const m of seg.args.map((a) => ASSIGNMENT.exec(a)).filter(Boolean)) shellEnv[m[1]] = m[2];
    }
    if (seg.cmd === "unset") {
      for (const name of seg.args) delete shellEnv[name];
    }
    if (seg.cmd === "cd" || seg.cmd === "pushd") full.cdAway = full.cdAway || leavesSessionDir(seg.args[0] ?? "~", full.cwd);
    if (seg.cmd === "kubectl" && seg.args[0] === "config" && seg.args[1] === "use-context" && seg.args[2]) {
      shellEnv.__kubeContext = seg.args[2];
    }
    const r = segmentRule(seg, full);
    if (RANK[r.action] > RANK[worst.action]) worst = r;
    if (worst.action === "deny") break;
  }
  return worst;
}

/** True when the command may push, so the current branch is needed to judge it. */
export function needsCurrentBranch(command) {
  return /\bgit\b/.test(command) && /\bpush\b/.test(command);
}

/** True when a kubectl or helm call is in the command, so the current kube context may decide. */
export function needsKubeContext(command) {
  return segments(String(command ?? "")).some((s) => s.cmd === "kubectl" || s.cmd === "helm");
}
