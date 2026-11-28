import { segments } from "./shell.mjs";

const COMMIT_SUBS = new Set(["commit", "merge", "rebase", "reset", "cherry-pick", "revert", "am", "tag"]);
const ABORT_ONLY = new Set(["--abort", "--quit", "--skip"]);
const GH_PUBLISH = {
  pr: new Set(["create", "comment", "review", "edit", "close", "reopen", "ready"]),
  issue: new Set(["create", "comment", "edit", "close", "reopen"]),
  gist: new Set(["create", "edit"]),
  release: new Set(["edit", "upload"]),
};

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
  if (!COMMIT_SUBS.has(sub)) return null;
  if (rest.some((a) => ABORT_ONLY.has(a))) return null;
  if (sub === "tag" && (rest.length === 0 || rest.some((a) => a === "-l" || a === "--list"))) return null;
  if (sub === "reset") {
    const movesHead = rest.some((a) => /^--(soft|hard|mixed|merge|keep)$/.test(a)
      || /^(HEAD|@)([~^]\d*)+$/.test(a) || /^[0-9a-f]{7,40}$/.test(a) || /^origin\//.test(a));
    if (!movesHead) return null;
  }
  return "commit";
}

function ghAction(args) {
  const [group, verb] = args;
  if (group === "pr" && verb === "merge") return "push";
  if (group === "release" && verb === "create") return "push";
  if (group === "repo" && (verb === "create" || verb === "edit")) return "publish";
  if (GH_PUBLISH[group]?.has(verb)) return "publish";
  if (group === "api") {
    const method = args.find((a, i) => args[i - 1] === "-X" || args[i - 1] === "--method")
      ?? args.find((a) => a.startsWith("--method="))?.slice(9);
    const hasFields = args.some((a) => /^(-f|-F|--field|--raw-field|--input)$/.test(a));
    if ((method && method.toUpperCase() !== "GET") || (!method && hasFields)) return "publish";
  }
  return null;
}

/** The kinds of approval a command needs: "commit", "push", "publish". */
export function requiredApprovals(command) {
  const needed = new Set();
  for (const seg of segments(String(command ?? ""))) {
    const action = seg.cmd === "git" ? gitAction(seg.args) : seg.cmd === "gh" ? ghAction(seg.args) : null;
    if (action) needed.add(action);
  }
  return [...needed];
}

const NEG = /(?:^|[^a-zа-яё])(не|don'?t|do not|never|no|без|нельзя)\s+(\S+\s+)?$/i;
const APPROVE = {
  commit: /(?<![a-zа-яё])(commit|закоммит\S*|коммит(ь|ни|ьте)|зафиксируй\S*)(?![a-zа-яё])/gi,
  push: /(?<![a-zа-яё])(push|запуш\S*|пушни\S*|пушь|пушьте)(?![a-zа-яё])/gi,
  publish: /(?<![a-zа-яё])(post|publish|send it|запости\S*|опубликуй\S*|оставь\s+(ревью|коммент\S*)|(create|open|make)\s+(a\s+)?(pr|pull request)|(создай|открой|сделай)\s+(pr|пр|пулл?\s*-?\s*реквест))(?![a-zа-яё])/gi,
};

/** Strips harness wrappers such as <system-reminder> blocks, leaving what the person typed. */
export function ownWords(text) {
  return String(text ?? "")
    .replace(/<(system-reminder|task-notification|local-command-[a-z]+|command-[a-z]+)>[\s\S]*?<\/\1>/g, "")
    .trim();
}

export function approves(kind, prompt) {
  const text = ownWords(prompt);
  for (const m of text.matchAll(APPROVE[kind])) {
    if (!NEG.test(text.slice(Math.max(0, m.index - 30), m.index))) return true;
  }
  return false;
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
