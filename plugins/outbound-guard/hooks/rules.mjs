import { gitSubcommand, segments } from "./shell.mjs";
import { DEFAULT_LOCAL_SERVERS, DEFAULT_OWN_DATA_SERVERS } from "./mcp.mjs";

export { parseSegment, segments, splitCommand, stripHeredocs, tokenize } from "./shell.mjs";

export const DEFAULT_CONFIG = Object.freeze({
  protectedBranches: ["main", "master", "develop", "release/*"],
  localMcpServers: [...DEFAULT_LOCAL_SERVERS],
  ownDataMcpServers: [...DEFAULT_OWN_DATA_SERVERS],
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
  cfg.localMcpServers = [...new Set([...DEFAULT_LOCAL_SERVERS, ...cfg.localMcpServers])];
  cfg.ownDataMcpServers = [...new Set([...DEFAULT_OWN_DATA_SERVERS, ...cfg.ownDataMcpServers])];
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

function isCatastrophicRmTarget(target) {
  const t = target.trim().replace(/\/{2,}/g, "/").replace(/(\/\.)+\/?$/, "").replace(/\/\*?$/, "");
  return ["", "~", "$HOME", "${HOME}"].includes(t);
}

const allow = { action: "allow" };
const ask = (label, reason) => ({ action: "ask", label, reason });
const deny = (label, reason) => ({ action: "deny", label, reason });

const LONG_FLAGS = {
  push: ["--mirror", "--delete", "--force", "--force-with-lease", "--force-if-includes", "--all", "--tags", "--dry-run", "--branches"],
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
  if (sub !== "push") return allow;
  const rest = expandFlags(sub, raw);
  return pushRule(rest, shortLetters(rest), ctx);
}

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

function rmRule(seg) {
  const flags = seg.args.filter((a) => a.startsWith("-") && a !== "-");
  const recursive = flags.some((f) => f === "--recursive" || (/^-[^-]/.test(f) && /[rR]/.test(f)));
  if (!recursive) return allow;
  const targets = seg.args.filter((a) => !a.startsWith("-") && a !== "");
  if (targets.length === 0) return allow;
  const label = `rm ${flags.join(" ")} ${targets.join(" ")}`.trim();
  return targets.some(isCatastrophicRmTarget) ? deny(label, "deletes the root or home directory") : allow;
}

function segmentRule(seg, ctx) {
  const { cmd, args } = seg;
  if (cmd === "git") return gitRule(seg, ctx);
  if (cmd === "rm") return rmRule(seg);
  if (cmd === "find") {
    const firstExpr = args.findIndex((a) => a.startsWith("-") || a === "(" || a === "!");
    const roots = firstExpr === -1 ? args : args.slice(0, firstExpr);
    const filtered = args.some((a) => /^-(i?name|i?path|i?regex|newer|mtime|mmin|size)$/.test(a)) && !args.some((a) => a === "!" || a === "-not" || a === "-o" || a === "-or");
    if (args.includes("-delete") && roots.some(isCatastrophicRmTarget) && !filtered) {
      return deny(`find ${roots.join(" ")} -delete`, "deletes from the root or home directory");
    }
  }
  return allow;
}

const RANK = { allow: 0, ask: 1, deny: 2 };

/** allow, or ask/deny with label and reason; ctx: config, currentBranch. */
export function classify(command, ctx) {
  const full = { config: DEFAULT_CONFIG, currentBranch: null, ...ctx };
  let worst = allow;
  for (const seg of segments(String(command ?? ""))) {
    const r = segmentRule(seg, full);
    if (RANK[r.action] > RANK[worst.action]) worst = r;
    if (worst.action === "deny") break;
  }
  return worst;
}
