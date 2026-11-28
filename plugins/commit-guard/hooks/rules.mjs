import { segments } from "./shell.mjs";

const COMMIT_SUBS = new Set(["commit", "commit-tree", "merge", "rebase", "reset", "cherry-pick", "revert", "am", "tag", "filter-branch", "filter-repo", "replace"]);
const ABORT_ONLY = new Set(["--abort", "--quit", "--skip"]);
const GH_PUBLISH = {
  pr: new Set(["create", "comment", "review", "edit", "close", "reopen", "ready", "lock", "unlock"]),
  issue: new Set(["create", "comment", "edit", "close", "reopen", "delete", "transfer", "lock", "unlock", "pin", "unpin"]),
  gist: new Set(["create", "edit", "delete"]),
  release: new Set(["edit", "upload", "delete", "delete-asset"]),
  repo: new Set(["create", "edit", "delete", "archive", "unarchive", "rename", "fork", "sync"]),
  workflow: new Set(["run", "enable", "disable"]),
  run: new Set(["rerun", "cancel", "delete"]),
  secret: new Set(["set", "delete"]),
  variable: new Set(["set", "delete"]),
  label: new Set(["create", "edit", "delete", "clone"]),
};
const HTTP_CLIENTS = new Set(["curl", "wget", "http", "https", "xh", "httpie"]);
const FORGE_API = /(api\.github\.com|github\.com\/api|gitlab\.[^/\s]*\/api|\/api\/v4\/projects)/i;

function gitSub(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
  }
  return { sub: args[i], rest: args.slice(i + 1) };
}

function gitAction(args) {
  const { sub, rest } = gitSub(args);
  if (sub === "push") return "push";
  if (sub === "update-ref") return "commit";
  if (sub === "branch" && rest.some((a) => /^-[a-zA-Z]*[fMC]/.test(a) || a === "--force")) return "commit";
  if (!COMMIT_SUBS.has(sub)) return null;
  if (rest.some((a) => ABORT_ONLY.has(a))) return null;
  if (sub === "tag" && (rest.length === 0 || rest.some((a) => a === "-l" || a === "--list"))) return null;
  if (sub === "replace" && (rest.length === 0 || rest.some((a) => a === "-l" || a === "--list"))) return null;
  if (sub === "reset") {
    const movesHead = rest.some((a) => /^--(soft|hard|mixed|merge|keep)$/.test(a)
      || /^(HEAD|@)([~^]\d*|@\{[^}]*\})+$/.test(a) || /^[0-9a-f]{7,40}$/.test(a) || /^(origin|upstream)\//.test(a));
    if (!movesHead) return null;
  }
  return "commit";
}

function ghAction(args) {
  const [group, verb] = args;
  if (group === "pr" && verb === "merge") return "push";
  if (group === "release" && verb === "create") return "push";
  if (GH_PUBLISH[group]?.has(verb)) return "publish";
  if (group === "api") {
    const method = args.find((a, i) => args[i - 1] === "-X" || args[i - 1] === "--method")
      ?? args.find((a) => a.startsWith("--method="))?.slice(9)
      ?? args.find((a) => /^-X[A-Z]+$/.test(a))?.slice(2);
    const hasFields = args.some((a) => /^(-f|-F|--field|--raw-field|--input)$/.test(a));
    if (args.some((a) => /^query=\s*(query\b|\{)/.test(a)) && !args.some((a) => /mutation/i.test(a))) return null;
    if ((method && method.toUpperCase() !== "GET") || (!method && hasFields)) return "publish";
  }
  return null;
}

function httpAction(seg) {
  if (!seg.args.some((a) => FORGE_API.test(a))) return null;
  const a = seg.args;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    if ((x === "-X" || x === "--request") && a[i + 1] && !/^(GET|HEAD)$/i.test(a[i + 1])) return "publish";
    if (/^-X(?!GET|HEAD)[A-Z]+$/.test(x)) return "publish";
    if (/^(-d|--data.*|-F|--form|--json|-T|--upload-file|--post-data|--post-file|--method=(?!GET|HEAD).*)$/.test(x)) return "publish";
    if (seg.cmd !== "curl" && seg.cmd !== "wget" && /^(POST|PUT|PATCH|DELETE)$/.test(x)) return "publish";
  }
  return null;
}

/** The kinds of approval a command needs: "commit", "push", "publish". */
export function requiredApprovals(command) {
  const needed = new Set();
  for (const seg of segments(String(command ?? ""))) {
    const action = seg.cmd === "git" ? gitAction(seg.args)
      : seg.cmd === "gh" ? ghAction(seg.args)
      : HTTP_CLIENTS.has(seg.cmd) ? httpAction(seg)
      : null;
    if (action) needed.add(action);
  }
  return [...needed];
}

const L = "a-zа-яё";
const VERBS = {
  commit: [new RegExp(`(?<![${L}-])((make|do|create)\\s+a\\s+commit|commit)(?![${L}-])(?!\\s+(message|messages|msg|hooks?|hash|history|log|id|sha|author|date|title|body|style|convention)s?\\b)`, "gi")],
  push: [new RegExp(`(?<![${L}-])push(?![${L}-])(?!\\s+(notifications?|events?|tokens?|service|messages?|api|subscriptions?)\\b)`, "gi")],
  publish: [new RegExp(`(?<![${L}-])(post|publish|send it|(create|open|make|raise|file)\\s+(a\\s+|the\\s+)?(pr|pull request|issue))(?![${L}-])(?!\\s+(request|requests|processing|mortem|body|data|method|handler|endpoint|step|job|script|hook)s?\\b)`, "gi")],
};
const RU = {
  commit: /(?<![а-яё])(закоммит(ь|ьте|им)|коммит(ь|ьте|ни|ните)|зафиксируй(те)?|(давай(те)?|можешь|можете|сможешь)\s+(за)?коммит\S*)(?![а-яё])/gi,
  push: /(?<![а-яё])(запуш(ь|ьте|им|ни)?|пуш(ь|ьте|ни|ните)|(давай(те)?|можешь|можете|сможешь)\s+(за)?пуш\S*)(?![а-яё])/gi,
  publish: /(?<![а-яё])(запости(те)?|опубликуй(те)?|отправь(те)?|оставь(те)?\s+(ревью|review|коммент\S*)|(создай|открой|сделай)(те)?\s+(pr|пр|пулл?\s*-?\s*реквест|пиар)|публикуй(те)?)(?![а-яё])/gi,
};
const LEAD_IN = /(^|[\s,;:&+/—–-])(and|then|also|please|pls|plz|now|just|ok|okay|yes|yep|yeah|sure|alright|lgtm|go ahead and|go ahead,?|let'?s|you can|can you|could you|would you|will you|feel free to|и|потом|затем|тогда|теперь|ок|окей|да|давай|можешь|можно|пожалуйста|&|\+|\/|:|—|–|-)$/i;
const NEG_EN = /\b(not|don'?t|do not|never|no|no need to|without|hold off( on)?|wait (with|on|before)|avoid|stop|before you|until)\b[^.!?]*$/i;
const NEG_RU = /(^|[^а-яё])(не|нельзя|без|пока не|рано|подожди(те)?|стоп|не надо|не нужно|не стоит|пока что не)(?![а-яё])[^.!?]*$/i;
const POLITE_QUESTION = /^(please\s+)?(can|could|would|will) you\b|^(можешь|можете|сможешь|не мог бы|не могли бы)/i;

/** Strips harness wrappers such as <system-reminder> blocks, leaving what the person typed. */
export function ownWords(text) {
  return String(text ?? "")
    .replace(/<(system-reminder|task-notification|local-command-[a-z]+|command-[a-z]+)>[\s\S]*?<\/\1>/g, "")
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "")
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n")
    .trim();
}

function clauses(text) {
  return text.split(/(?<=[!?;,\n])\s*|(?<=\.)(?=\s|$)\s*/).map((c) => c.trim()).filter(Boolean);
}

function clauseApproves(kind, clause) {
  if (clause.endsWith("?") && !POLITE_QUESTION.test(clause)) return false;
  for (const m of clause.matchAll(RU[kind])) {
    if (!NEG_RU.test(clause.slice(0, m.index))) return true;
  }
  for (const re of VERBS[kind]) {
    for (const m of clause.matchAll(re)) {
      const before = clause.slice(0, m.index).trim();
      if (NEG_EN.test(before) || NEG_RU.test(before)) continue;
      if (before === "" || LEAD_IN.test(before)) return true;
    }
  }
  return false;
}

/** True when the person's own message asks for this kind of action (commit, push, publish). */
export function approves(kind, prompt) {
  return clauses(ownWords(prompt)).some((c) => clauseApproves(kind, c));
}

const ATTRIBUTION = /co-authored-by:|generated with \[?claude|🤖 generated|noreply@anthropic\.com/i;
const CYRILLIC = /[Ѐ-ӿ]/;

/** Problems in the text a commit or publish command would send out. */
export function textProblems(text) {
  const problems = [];
  if (ATTRIBUTION.test(text)) problems.push("it contains an AI attribution line (Co-Authored-By / Generated with Claude Code); remove it");
  if (CYRILLIC.test(text)) problems.push("it contains non-English (Cyrillic) text; everything that leaves this machine must be in English");
  return problems;
}

/** Files whose content becomes the message: git commit -F, gh --body-file / -F. */
export function messageFiles(command) {
  const files = [];
  for (const seg of segments(String(command ?? ""))) {
    if (seg.cmd !== "git" && seg.cmd !== "gh") continue;
    seg.args.forEach((a, i) => {
      const next = seg.args[i + 1];
      if ((a === "-F" || a === "--file" || a === "--body-file") && next && next !== "-") files.push(next);
      const eq = /^--(file|body-file)=(.+)$/.exec(a);
      if (eq && eq[2] !== "-") files.push(eq[2]);
    });
  }
  return files;
}
