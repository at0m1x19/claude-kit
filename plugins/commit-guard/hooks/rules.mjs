import { extractHeredocs, gitSubcommand, HTTP_CLIENTS, httpRequest, segments } from "./shell.mjs";

const COMMIT_SUBS = new Set(["commit", "commit-tree", "merge", "rebase", "reset", "cherry-pick", "revert", "am", "tag", "filter-branch",
  "filter-repo", "replace", "pull", "update-ref"]);
const ABORT_ONLY = new Set(["--abort", "--quit", "--skip"]);
const TAG_LISTING = /^(-l|--list|-n\d*|--contains|--no-contains|--merged|--no-merged|--points-at|--sort(=.*)?|--format(=.*)?|-v|--verify|--column|--no-column|-i|--ignore-case)$/;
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
const FORGE_API = /(api\.github\.com|github\.com\/api|gitlab\.[^/\s]*\/api|\/api\/v4\/projects)/i;

function looksLikeRef(a) {
  return /^(HEAD|@|ORIG_HEAD|FETCH_HEAD|MERGE_HEAD)([~^]\d*|@\{[^}]*\})*$/.test(a) || /^[0-9a-f]{6,40}$/.test(a)
    || /^[\w-]+\/[\w./-]+$/.test(a) && !/\.\w+$/.test(a) || /^[\w-]+$/.test(a) && !a.includes(".");
}

function gitAction(args) {
  const { sub, rest } = gitSubcommand(args);
  if (sub === "push") return rest.some((a) => a === "--dry-run" || a === "-n") ? null : "push";
  if (sub === "branch" && rest.some((a) => /^-[a-zA-Z]*[fMC]/.test(a) || a === "--force")) return "commit";
  if ((sub === "checkout" && rest.includes("-B")) || (sub === "switch" && rest.some((a) => /^-[a-zA-Z]*C/.test(a) || a === "--force-create"))) return "commit";
  if (!COMMIT_SUBS.has(sub)) return null;
  if (rest.some((a) => ABORT_ONLY.has(a))) return null;
  if (sub === "commit" && rest.includes("--dry-run")) return null;
  if (sub === "tag" && rest.every((a) => TAG_LISTING.test(a) || !a.startsWith("-") && rest.some((f) => TAG_LISTING.test(f)))) return null;
  if (sub === "replace" && (rest.length === 0 || rest.some((a) => a === "-l" || a === "--list"))) return null;
  if (sub === "reset") {
    const dd = rest.indexOf("--");
    const refs = (dd === -1 ? rest : rest.slice(0, dd)).filter((a) => !a.startsWith("-"));
    const movesHead = rest.some((a) => /^--(soft|hard|mixed|merge|keep)$/.test(a)) || (refs.length === 1 && looksLikeRef(refs[0]));
    if (!movesHead) return null;
  }
  return "commit";
}

function ghAction(args) {
  const words = args.filter((a, i) => !/^(-R|--repo)$/.test(a) && !/^(-R|--repo)$/.test(args[i - 1] ?? "") && !a.startsWith("--repo="));
  const [group, verb] = words.filter((a) => !a.startsWith("-"));
  if (group === "pr" && verb === "merge") return "push";
  if (group === "release" && verb === "create") return "push";
  if (GH_PUBLISH[group]?.has(verb)) return "publish";
  if (group === "api") {
    const method = args.find((a, i) => args[i - 1] === "-X" || args[i - 1] === "--method")
      ?? args.find((a) => a.startsWith("--method="))?.slice(9)
      ?? args.find((a) => /^-X[A-Za-z]+$/.test(a))?.slice(2);
    const hasFields = args.some((a) => /^(-f|-F|--field|--raw-field|--input)(=|$)|^-[fF]\S/.test(a));
    if (args.some((a) => /^(-f|-F|--field=|--raw-field=)?query=\s*(query\b|\{)/.test(a)) && !args.some((a) => /mutation/i.test(a))) return null;
    if ((method && method.toUpperCase() !== "GET") || (!method && hasFields)) return "publish";
  }
  return null;
}

/** The kinds of approval a command needs: "commit", "push", "publish". */
export function requiredApprovals(command) {
  const needed = new Set();
  for (const seg of segments(String(command ?? ""))) {
    const action = seg.cmd === "git" ? gitAction(seg.args)
      : seg.cmd === "gh" ? ghAction(seg.args)
      : HTTP_CLIENTS.has(seg.cmd) && seg.args.some((a) => FORGE_API.test(a)) && httpRequest(seg).writes ? "publish"
      : null;
    if (action) needed.add(action);
  }
  return [...needed];
}

const L = "a-zа-яё";
const VERBS = {
  commit: new RegExp(`(?<![${L}-])((make|do|create)\\s+(a|the)\\s+commit|commit)(?![${L}-])(?!\\s+(message|messages|msg|hooks?|hash|history|log|id|sha|author|date|title|body|style|convention|template)s?\\b)`, "gi"),
  push: new RegExp(`(?<![${L}-])push(?![${L}-])(?!\\s+(notifications?|events?|tokens?|service|messages?|api|subscriptions?)\\b)`, "gi"),
  publish: new RegExp(`(?<![${L}-])(post|publish|send it|(create|open|make|raise|file)\\s+(a\\s+|the\\s+)?(pr|pull request|issue))(?![${L}-])(?!\\s+(request|requests|processing|mortem|body|data|method|handler|endpoint|step|job|script|hook|template|description|title|checklist)s?\\b)`, "gi"),
};
const RU = {
  commit: /(?<![а-яё])(закоммит(ь|ьте|им)|коммит(ь|ьте|ни|ните)|зафиксируй(те)?(?=\s*$|\s+(изменения|правки|это|всё|все|результат|работу))|(с|)делай(те)?\s+коммит|(давай(те)?|можешь|можете|сможешь)\s+(за)?коммит\S*)(?![а-яё])/gi,
  push: /(?<![а-яё])(запуш(ь|ьте|им|ни|и|ите)?|пуш(ь|ьте|ни|ните)?|(давай(те)?|можешь|можете|сможешь)\s+(за)?пуш\S*)(?![а-яё])/gi,
  publish: /(?<![а-яё])(запости(те)?|опубликуй(те)?|публикуй(те)?|отправь(те)?\s+(pr|пр|пулл?\s*-?\s*реквест|ревью|review|коммент\S*)|оставь(те)?\s+(ревью|review|коммент\S*)|(создай|открой|сделай)(те)?\s+(pr|пр|пулл?\s*-?\s*реквест|пиар))(?![а-яё])/gi,
};
const LEAD_IN = /(?:[,;:&+/—–-]|(?:^|\s)(?:and|then|also|but|please|pls|plz|now|just|ok|okay|yes|yep|yeah|sure|alright|lgtm|go ahead and|go ahead|let'?s|you can|can you|could you|would you|will you|feel free to|git|run git|approve|approved|и|но|а|потом|затем|тогда|теперь|ок|окей|да|давай|можешь|можно|пожалуйста))$/i;
const NEG_EN = /\b(not|don'?t|do not|never|no|no need to|without|hold off( on)?|wait (with|on|before)|avoid|stop|before you|until)\b[^.!?]*$/i;
const NEG_RU = /(^|[^а-яё])(не|нельзя|без|пока не|рано|подожди(те)?|стоп|не надо|не нужно|не стоит|пока что не)(?![а-яё])[^.!?]*$/i;
const NOUN_NEXT = /^\s*([0-9a-f]{6,40}\b|(is|was|are|were|has|had|failed|fails|broke|breaks|broken|doesn'?t|didn'?t|isn'?t|wasn'?t|won'?t|упал\S*|сломал\S*|не прош\S*|прош[её]л|был\S*)(?![a-zа-яё]))/i;
const DEFERRED = /(?<![a-zа-яё])(later|tomorrow|tonight|after|only|if|when|once|until|unless|не|нельзя|рано|позже|завтра|когда|если|после|пока)(?![a-zа-яё])/i;
const WRONG_SENSE = {
  commit: null,
  push: /(?<![a-z])(into|onto)(?![a-z])/i,
  publish: /(?<![a-zа-яё])(here|in (the )?chat|to me|in (the )?code|in (the )?browser|в чат\S*|сюда|мне|в коде|в браузере)(?![a-zа-яё])/i,
};
const POLITE_QUESTION = /^(please\s+)?(can|could|would|will) you\b|^(можешь|можете|сможешь|не мог бы|не могли бы)/i;
const LIST_ITEM = /^\s*([-*•+]|\d+[.)])\s/;
const CONJUNCTION = /\s(and|и|&|\+|then|потом|затем|а потом|but|но)\s/i;

/** Strips harness wrappers and quoted or pasted text, leaving what the person typed. */
export function ownWords(text) {
  return String(text ?? "")
    .replace(/<(system-reminder|task-notification|local-command-[a-z]+|command-[a-z]+|bash-[a-z]+)>[\s\S]*?<\/\1>/g, "")
    .replace(/<pasted_content[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g, "")
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "")
    .split("\n")
    .filter((line) => !/^\s*>/.test(line) && !/^\s*commit [0-9a-f]{7,40}\b/.test(line) && !/^(Author|Date|Merge):\s/.test(line))
    .join("\n")
    .trim();
}

function clauseApproves(kind, clause) {
  const text = clause.replace(/\bas[- ]is\b/gi, "");
  const hit = (m) => {
    const before = text.slice(0, m.index).trim();
    const after = text.slice(m.index + m[0].length);
    const own = after.split(CONJUNCTION)[0];
    if (NEG_EN.test(before) || NEG_RU.test(before) || NOUN_NEXT.test(after) || DEFERRED.test(own)) return false;
    return !WRONG_SENSE[kind]?.test(own);
  };
  for (const m of text.matchAll(RU[kind])) {
    if (hit(m)) return true;
  }
  for (const m of text.matchAll(VERBS[kind])) {
    const before = text.slice(0, m.index).trim();
    if ((before === "" || LEAD_IN.test(before)) && hit(m)) return true;
  }
  return false;
}

/** True when the person's own message asks for this kind of action (commit, push, publish). */
export function approves(kind, prompt) {
  let text = ownWords(prompt);
  if (text.includes("?")) text = text.split("\n").filter((l) => !LIST_ITEM.test(l)).join("\n");
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  return sentences.some((s) => {
    if (s.endsWith("?") && (!POLITE_QUESTION.test(s) || /\s(or|или)\s/i.test(s))) return false;
    return s.split(/[,;]\s*/).some((c) => c.trim() && clauseApproves(kind, c.trim().replace(/^([-*•+]|\d+[.)])\s+/, "")));
  });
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

const MESSAGE_FLAGS = /^(-m|--message|-t|--title|-b|--body|--notes|-n)$/;
const MESSAGE_ATTACHED = /^(?:-m|--message=|--title=|--body=|--notes=)(.+)$/s;
const FIELD = /^(-f|-F|--field|--raw-field)$/;

/** The message text a command sends out: -m, --title, --body, gh api fields, heredoc bodies. */
export function outgoingText(command) {
  const parts = [];
  let sends = false;
  for (const seg of segments(String(command ?? ""))) {
    if (seg.cmd !== "git" && seg.cmd !== "gh" && !HTTP_CLIENTS.has(seg.cmd)) continue;
    const args = seg.cmd === "git" ? gitSubcommand(seg.args).rest : seg.args;
    if (seg.cmd === "git" && !["commit", "tag", "notes", "merge", "revert"].includes(gitSubcommand(seg.args).sub)) continue;
    sends = true;
    args.forEach((a, i) => {
      if (MESSAGE_FLAGS.test(args[i - 1] ?? "") || (FIELD.test(args[i - 1] ?? "") && /^(body|title|message)=/.test(a))) parts.push(a);
      const attached = MESSAGE_ATTACHED.exec(a);
      if (attached) parts.push(attached[1]);
      if (/^(-d|--data|--json)$/.test(args[i - 1] ?? "")) parts.push(a);
    });
  }
  if (sends) parts.push(...extractHeredocs(String(command ?? "")).bodies);
  return parts.join("\n");
}

/** Files whose content becomes the message: git commit -F, gh --body-file / -F. */
export function messageFiles(command) {
  const files = [];
  for (const seg of segments(String(command ?? ""))) {
    if (seg.cmd !== "git" && seg.cmd !== "gh") continue;
    seg.args.forEach((a, i) => {
      const next = seg.args[i + 1];
      if ((a === "-F" || a === "--file" || a === "--body-file") && next && next !== "-" && !next.includes("=")) files.push(next);
      const eq = /^--(file|body-file)=(.+)$/.exec(a);
      if (eq && eq[2] !== "-") files.push(eq[2]);
    });
  }
  return files;
}
