import { extractHeredocs, gitSubcommand, HTTP_CLIENTS, httpRequest, segments, splitParts } from "./shell.mjs";

const COMMIT_SUBS = new Set(["commit", "commit-tree", "merge", "rebase", "reset", "cherry-pick", "revert", "am", "tag", "filter-branch",
  "filter-repo", "replace", "update-ref"]);
const ABORT_ONLY = new Set(["--abort", "--quit", "--skip"]);
const TAG_LISTING = /^(-l|--list|-n\d*|--contains|--no-contains|--merged|--no-merged|--points-at|--sort(=.*)?|--format(=.*)?|-v|--verify|--column|--no-column|-i|--ignore-case)$/;
const GH_PUBLISH = {
  pr: new Set(["create", "comment", "review", "edit", "close", "reopen", "ready", "lock", "unlock", "revert", "update-branch"]),
  issue: new Set(["create", "comment", "edit", "close", "reopen", "delete", "transfer", "lock", "unlock", "pin", "unpin"]),
  gist: new Set(["create", "edit", "delete"]),
  release: new Set(["edit", "upload", "delete", "delete-asset"]),
  repo: new Set(["create", "edit", "delete", "archive", "unarchive", "rename", "fork", "sync"]),
  workflow: new Set(["run", "enable", "disable"]),
  run: new Set(["rerun", "cancel", "delete"]),
  secret: new Set(["set", "delete"]),
  variable: new Set(["set", "delete"]),
  label: new Set(["create", "edit", "delete", "clone"]),
  "ssh-key": new Set(["add", "delete"]),
  "gpg-key": new Set(["add", "delete"]),
  project: new Set(["create", "edit", "delete", "close", "copy", "item-add", "item-create", "item-edit", "item-delete", "item-archive", "field-create", "field-delete", "link", "unlink"]),
  cache: new Set(["delete"]),
  codespace: new Set(["create", "delete", "edit", "stop"]),
};
const GH_NESTED = { repo: { "deploy-key": new Set(["add", "delete"]) }, issue: { develop: true } };
const OUTBOUND_HOSTS = /(hooks\.slack\.com|slack\.com\/api|discord(app)?\.com\/api|api\.telegram\.org|graph\.microsoft\.com|webhook\.office\.com|chat\.googleapis\.com|gmail\.googleapis\.com|\.atlassian\.net|api\.linear\.app|api\.notion\.com|api\.bitbucket\.org|dev\.azure\.com|\.visualstudio\.com|\.zendesk\.com\/api|api\.trello\.com|app\.asana\.com\/api|api\.clickup\.com|sentry\.io\/api|api\.sendgrid\.com|api\.mailgun\.net|api\.twilio\.com|api\.pagerduty\.com|api\.opsgenie\.com)/i;
const WEBHOOK_VAR = /^\$\{?\w*(WEBHOOK|HOOK_URL|SLACK|TEAMS|DISCORD)\w*\}?/i;
const PACKAGE_PUBLISH = {
  npm: /^(publish|pub|unpublish|deprecate|dist-tag)$/, "docker-compose": /^push$/, pnpm: /^publish$/, yarn: /^(publish|npm)$/, bun: /^publish$/, cargo: /^publish$/, gem: /^push$/, twine: /^upload$/,
  poetry: /^publish$/, docker: /^(push|image)$/, podman: /^push$/, helm: /^push$/, flit: /^publish$/, hatch: /^publish$/, uv: /^publish$/,
  lerna: /^publish$/, mvn: /^deploy$/, gradle: /^publish\w*$/, gradlew: /^publish\w*$/, dotnet: /^nuget$/, vsce: /^publish$/,
  ovsx: /^publish$/, goreleaser: /^release$/, changeset: /^publish$/, "semantic-release": /^/, "release-it": /^/,
};
const PM_VALUE_OPTS = /^(--filter|-F|--workspace|-w|--registry|--tag|--access|--otp|--dir|-C|--prefix|--cwd|-p|--project)$/;
const RUNNERS = new Set(["npx", "bunx", "pnpx", "uvx"]);
const DEPLOYS = {
  fly: /^deploy$/, flyctl: /^deploy$/, firebase: /^deploy$/, wrangler: /^(deploy|publish)$/, netlify: /^deploy$/, railway: /^up$/,
  eb: /^deploy$/, gcloud: /^(app|run|functions)\s+deploy$/, az: /^(webapp|functionapp|staticwebapp)\s+(deploy|up)$/,
};
const TICKET_CLIS = new Set(["jira", "acli", "linear"]);
const TICKET_WRITE = /^(create|new|add|comment|update|edit|set|transition|move|assign|unassign|delete|remove|close|reopen|link|attach|upload|post|send|log|archive)$/i;
const FORGE_API = /(api\.github\.com|github\.com\/api|gitlab\.[^/\s]*\/api|\/\/[^/\s]*(github|gitlab|ghe|git\.)[^/\s]*\/api\/(v[34]\/|graphql))/i;

function aliasExpanded(args) {
  const { sub, rest } = gitSubcommand(args);
  const defs = args.map((a, i) => (args[i - 1] === "-c" ? /^alias\.([\w-]+)=(.+)$/.exec(a) : null)).filter(Boolean);
  const hit = defs.find((d) => d[1] === sub);
  return hit ? [...hit[2].replace(/^!/, "").trim().split(/\s+/).filter((w) => w !== "git"), ...rest] : args;
}

const GLAB = {
  mr: { create: "publish", note: "publish", comment: "publish", update: "publish", close: "publish", reopen: "publish", approve: "publish", merge: "push" },
  ci: { run: "publish", retry: "publish", cancel: "publish", delete: "publish", trigger: "publish" },
  issue: { create: "publish", note: "publish", update: "publish", close: "publish", delete: "publish" },
  release: { create: "push", delete: "publish" },
  repo: { create: "publish", delete: "publish", archive: "publish" },
};

function glabAction(args) {
  const words = args.filter((a, i) => !/^(-R|--repo)$/.test(a) && !/^(-R|--repo)$/.test(args[i - 1] ?? "") && !a.startsWith("--repo="));
  const [group, verb] = words.filter((a) => !a.startsWith("-"));
  if (group === "api") return ghAction(words);
  return GLAB[group]?.[verb] ?? null;
}

function looksLikeRef(a) {
  return /^(HEAD|@)([~^]\d*|@\{[^}]*\})+$/.test(a) || /^@\{[^}]+\}$/.test(a) || /^(ORIG_HEAD|FETCH_HEAD|MERGE_HEAD)$/.test(a)
    || (/^[0-9a-f]{6,40}$/.test(a) && /\d/.test(a)) || /^(origin|upstream)\/[\w./-]+$/.test(a) || /^(main|master|develop|trunk)$/.test(a)
    || /^v\d+(\.\d+)*$/.test(a);
}

function gitAction(args) {
  const aliased = aliasExpanded(args);
  const { sub, rest } = gitSubcommand(aliased);
  if (sub === "push") return rest.some((a) => a === "--dry-run" || a === "-n") ? null : "push";
  if ((sub === "subtree" || sub === "lfs") && rest[0] === "push") return "push";
  if (sub === "send-email") return rest.some((a) => a === "--dry-run") ? null : "publish";
  if (sub === "pull") return rest.some((a) => /^(--rebase(=.*)?|-r|--no-ff)$/.test(a)) ? "commit" : null;
  if (sub === "branch" && rest.some((a) => /^-[a-zA-Z]*[fMC]/.test(a) || a === "--force")) return "commit";
  if ((sub === "checkout" && rest.includes("-B")) || (sub === "switch" && rest.some((a) => /^-[a-zA-Z]*C/.test(a) || a === "--force-create"))) return "commit";
  if (!COMMIT_SUBS.has(sub)) return null;
  if (rest.some((a) => ABORT_ONLY.has(a))) return null;
  if (sub === "commit" && rest.includes("--dry-run")) return null;
  if (sub === "tag" && rest.every((a) => TAG_LISTING.test(a) || !a.startsWith("-") && rest.some((f) => TAG_LISTING.test(f)))) return null;
  if (sub === "replace" && (rest.length === 0 || rest.some((a) => a === "-l" || a === "--list"))) return null;
  if (sub === "reset") {
    const positional = rest.filter((a) => !a.startsWith("-"));
    const paths = rest.includes("--") && rest.indexOf("--") < rest.length - 1;
    const movesHead = !paths && (rest.some((a) => /^--(soft|hard|mixed|merge|keep)$/.test(a))
      || (positional.length === 1 && looksLikeRef(positional[0])));
    if (!movesHead) return null;
  }
  return "commit";
}

function ghAction(args) {
  const words = args.filter((a, i) => !/^(-R|--repo)$/.test(a) && !/^(-R|--repo)$/.test(args[i - 1] ?? "") && !a.startsWith("--repo="));
  const [group, verb, third] = words.filter((a) => !a.startsWith("-"));
  const nested = GH_NESTED[group]?.[verb];
  if (nested === true || (nested && nested.has(third))) return "publish";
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

function packageTool(seg) {
  let cmd = seg.cmd;
  let args = seg.args;
  if (RUNNERS.has(cmd) || (/^(pnpm|yarn|bun)$/.test(cmd) && /^(dlx|exec|x)$/.test(args[0] ?? ""))) {
    const rest = RUNNERS.has(cmd) ? args : args.slice(1);
    const at = rest.findIndex((a) => !a.startsWith("-"));
    if (at === -1) return null;
    cmd = rest[at].replace(/^@[^/]+\//, "").replace(/@[^/]*$/, "");
    args = rest.slice(at + 1);
  }
  if (/^python\d*(\.\d+)?$/.test(cmd) && args[0] === "-m") [cmd, args] = [args[1] ?? "", args.slice(2)];
  const base = cmd.split("/").pop();
  return { cmd: base === "mvnw" ? "mvn" : base, args };
}

function packageAction(seg) {
  const tool = packageTool(seg);
  const sub = tool && PACKAGE_PUBLISH[tool.cmd];
  if (!sub) return null;
  const words = tool.args.filter((a, i) => !a.startsWith("-") && !PM_VALUE_OPTS.test(tool.args[i - 1] ?? ""));
  if (tool.args.some((a) => a === "--dry-run" || a === "-n" || a === "--dryrun")) return null;
  if (tool.cmd === "docker") {
    if (words[0] === "push" || (words[0] === "image" && words[1] === "push") || (words[0] === "compose" && words.includes("push"))) return "publish";
    return (words[0] === "buildx" || words[0] === "build") && tool.args.some((a) => a === "--push" || /^--output=.*push=true/.test(a)) ? "publish" : null;
  }
  if (tool.cmd === "yarn" && words[0] === "npm") return words[1] === "publish" ? "publish" : null;
  if (tool.cmd === "dotnet") return words[0] === "nuget" && words[1] === "push" ? "publish" : null;
  if (tool.cmd === "npm" && words[0] === "dist-tag") return /^(add|rm)$/.test(words[1] ?? "") ? "publish" : null;
  if (/^(semantic-release|release-it)$/.test(tool.cmd)) return "publish";
  return words.some((w) => sub.test(w)) && (tool.cmd !== "mvn" || words.includes("deploy")) ? "publish" : null;
}

function deployAction(seg) {
  const words = seg.args.filter((a, i) => !a.startsWith("-") && !/^--?(project|region|config|app|name|resource-group|g|n)$/.test(seg.args[i - 1] ?? ""));
  if (seg.cmd === "vercel") return words.length === 0 || /^(deploy|redeploy|promote|rollback)$/.test(words[0]) ? "vercel deploy" : null;
  const rule = DEPLOYS[seg.cmd];
  if (!rule || seg.args.some((a) => a === "--dry-run")) return null;
  return rule.test(words.slice(0, rule.source.includes("\\s") ? 2 : 1).join(" ")) ? `${seg.cmd} ${words.slice(0, 2).join(" ")}`.trim() : null;
}

function ticketAction(seg) {
  const words = seg.cmd === "orca" && /^(jira|linear)$/.test(seg.args[0] ?? "") ? seg.args.slice(1) : TICKET_CLIS.has(seg.cmd) ? seg.args : null;
  return words && words.filter((a) => !a.startsWith("-")).slice(0, 3).some((w) => TICKET_WRITE.test(w)) ? "publish" : null;
}

const POSTS = /^(gh (pr (create|comment)|issue (create|comment))|glab (mr (create|note|comment)|issue (create|note)))$/;

/** Each outbound action in a command as { kind, key }: kind "push" or "post" can be approved in words, "other" cannot. */
export function outboundActions(command) {
  const out = [];
  for (const seg of segments(String(command ?? ""))) {
    let kind = null;
    let key = "";
    if (seg.cmd === "git") {
      const action = gitAction(seg.args);
      const { sub } = gitSubcommand(aliasExpanded(seg.args));
      if (action === "push") [kind, key] = sub === "push" ? ["push", "git push"] : ["other", `git ${sub} push`];
      else if (action === "publish") [kind, key] = ["other", `git ${sub}`];
    } else if (seg.cmd === "gh" || seg.cmd === "glab") {
      const action = seg.cmd === "gh" ? ghAction(seg.args) : glabAction(seg.args);
      if (action === "push" || action === "publish") {
        const words = seg.args.filter((a, i) => !a.startsWith("-") && !/^(-R|--repo|-X|--method)$/.test(seg.args[i - 1] ?? ""));
        key = [seg.cmd, ...words.slice(0, 2)].join(" ");
        const mutation = /mutation[^{]*\{\s*(\w+)/.exec(seg.args.join(" "));
        if (words[0] === "api" && words[1] === "graphql") key = `gh api graphql ${mutation?.[1] ?? seg.args.join(" ")}`;
        const elsewhere = seg.args.some((a) => /^(-R|--repo)(=|$)/.test(a));
        kind = POSTS.test(key) && !elsewhere ? "post" : "other";
      }
    } else if (HTTP_CLIENTS.has(seg.cmd) && httpRequest(seg).writes) {
      const target = seg.args.find((a) => FORGE_API.test(a) || OUTBOUND_HOSTS.test(a) || WEBHOOK_VAR.test(a));
      if (target) [kind, key] = ["other", `${seg.cmd} ${target.replace(/^\w+:\/\//, "").split(/[/?]/)[0]}`];
    } else if (deployAction(seg)) {
      [kind, key] = ["other", deployAction(seg)];
    } else if (packageAction(seg)) {
      [kind, key] = ["other", `${packageTool(seg).cmd} publish`];
    } else if (ticketAction(seg)) {
      [kind, key] = ["other", [seg.cmd, ...seg.args.filter((a) => !a.startsWith("-")).slice(0, 2)].join(" ")];
    }
    if (kind && !out.some((o) => o.key === key)) out.push({ kind, key });
  }
  return out;
}

/** The kinds of approval a command needs: "commit", "push", "publish". */
export function requiredApprovals(command) {
  const needed = new Set();
  for (const seg of segments(String(command ?? ""))) {
    const action = seg.cmd === "git" ? gitAction(seg.args)
      : seg.cmd === "gh" ? ghAction(seg.args)
      : seg.cmd === "glab" ? glabAction(seg.args)
      : HTTP_CLIENTS.has(seg.cmd) && seg.args.some((a) => FORGE_API.test(a) || OUTBOUND_HOSTS.test(a) || WEBHOOK_VAR.test(a)) && httpRequest(seg).writes ? "publish"
      : packageAction(seg) ?? ticketAction(seg);
    if (action) needed.add(action);
  }
  return [...needed];
}

const L = "a-zа-яё";
const VERBS = {
  commit: new RegExp(`(?<![${L}-])((make|do|create)\\s+(a|the)\\s+commit|commit)(?![${L}-])(?!\\s+(message|messages|msg|hooks?|hash|history|log|id|sha|author|date|title|body|style|convention|template|transactions?|tx|session|savepoint)s?\\b)(?!\\s+the\\s+(transaction|session|savepoint|tx)\\b)(?!\\s+to\\s+(one|an?|this|that|the|a single)\\s+(approach|plan|idea|design|decision|direction|path|course|solution|option)\\b)`, "gi"),
  push: new RegExp(`(?<![${L}-])(force[- ])?push(?![${L}-])(?!\\s+(notifications?|events?|tokens?|service|messages?|api|subscriptions?|protection|rules?|settings?|policy|policies|hooks?)\\b)(?!\\s+back\\b(?!\\s+to\\s+(origin|upstream|remote|github|gitlab|main|master)\\b))(?!\\s+(the\\s+)?(value|values|item|items|element|elements|button|buttons|entry|node|frame|state|onto|into)\\b)`, "gi"),
  publish: new RegExp(`(?<![${L}-])(post|publish|send it|submit\\s+(a\\s+)?(draft\\s+)?(pr|pull request)|(create|make|raise|file)\\s+(a\\s+|the\\s+)?(draft\\s+)?(pr|pull request|issue)|open\\s+(a\\s+|an\\s+)(draft\\s+)?(pr|pull request|issue)|open\\s+(pr|pull request)(?=\\s*$|\\s+(for|with|to|against)\\b))(?![${L}-])(?!\\s*\\/)(?!\\s+(request|requests|processing|mortem|body|data|method|handler|endpoint|step|job|script|hook|template|description|title|checklist)s?\\b)(?!\\s+(a|an|the|this)\\s+(\\w+\\s+)?(requests?|form|payload|data|value|message|event|json|body)\\b)(?!\\s+to\\s+\\/)(?!\\s+(it\\s+)?to\\s+(the\\s+)?(backend|server|api|endpoint|client|function|method|db|database|queue|worker)\\b)`, "gi"),
};
const RU = {
  commit: /(?<![а-яё])(закоммит(ь|ьте|им)|коммит(ь|ьте|ни|ните)|зафиксируй(те)?(?=[\s.!]*$|\s+(изменения|правки|это|всё|все|результат|работу))|(с|)делай(те)?\s+коммит|создай(те)?\s+коммит|(давай(те)?|можешь|можете|сможешь|надо|нужно|можно|пора)\s+(за)?коммит\S*|коммит)(?![а-яё])/gi,
  push: /(?<![а-яё])(запуш(ь|ьте|им|ни|и|ите|ить)?|пуш(ь|ьте|ни|ните)?|(с|)делай(те)?\s+пуш|(давай(те)?|можешь|можете|сможешь|надо|нужно|можно|пора)\s+(за)?пуш\S*)(?![а-яё-])/gi,
  publish: /(?<![а-яё])(запости(те)?|опубликуй(те)?|публикуй(те)?|отправь(те)?\s+(pr|пр|пулл?\s*-?\s*реквест|ревью|review|коммент\S*)|оставь(те)?\s+(ревью|review|коммент\S*)|(создай|открой|сделай|заведи)(те)?\s+(pr|пр|пулл?\s*-?\s*реквест|пиар))(?![а-яё])/gi,
};
const LEAD_IN = /(?:[,;:&+/—–-]|(?:^|\s)(?:and|then|also|but|please|pls|plz|now|just|ok|okay|yes|yep|yeah|sure|alright|lgtm|go ahead and|go ahead|let'?s|you can|you may|can you|could you|would you|will you|feel free to|i want you to|i'?d like you to|make sure to|be sure to|remember to|don'?t forget to|we should|you should|need to|have to|go|run|do|git|run git|approve|approved|и|но|а|потом|затем|тогда|теперь|ок|окей|да|давай|можешь|можно|пожалуйста|не забудь|надо|нужно))$/i;
const NEG_EN = /\b(not|don'?t|do not|never|no|no need to|without|hold off( on)?|wait (with|on|before)|avoid|stop|before you|until)\b[^.!?]*$/i;
const NEG_RU = /(^|[^а-яё])(не|нельзя|без|пока не|рано|подожди(те)?|стоп|не надо|не нужно|не стоит|пока что не)(?![а-яё])[^.!?]*$/i;
const REMINDER = /\b(don'?t forget to|remember to)\s*$|(^|\s)не забудь(те)?\s*$/i;
const NOUN_NEXT = /^\s*([0-9a-f]{6,40}\b|(is|was|are|were|has|had|failed|fails|broke|breaks|broken|doesn'?t|didn'?t|isn'?t|wasn'?t|won'?t|returns?|hangs?|takes?|times? out|упал\S*|сломал\S*|не прош\S*|прош[её]л|был\S*|уведомл\S*|событ\S*|нотиф\S*|сообщ\S*)(?![a-zа-яё]))/i;
const DEFERRED = /(?<![a-zа-яё])(later|tomorrow|tonight|until|unless|afterwards|no(?!\s+need)|not( yet| now)?|myself|не|нельзя|рано|позже|завтра|потом)(?![a-zа-яё])|запрещ|я сам|сам сделаю|сделаю сам|\bafter (i|we|you)\b|\bwhen i (say|tell)\b/i;
const WRONG_SENSE = {
  commit: null,
  push: /(?<![a-z])(into|onto|to (the )?(array|stack|list|queue|buffer|vector|heap|map))(?![a-z])/i,
  publish: /(?<![a-zа-яё])(here|in (the )?chat|to me|in (the )?code|in (the )?browser|в чат\S*|сюда|мне|в коде|в браузере|над|в функции|к функции|в файле)(?![a-zа-яё])/i,
};
const STATE_AFTER = /(?<![а-яё])(сломал\S*|лома\S*|пада\S*|упал\S*|работал\S*|работает|работать|не работ\S*|сделаю|сделаем|сам|сама|сами)(?![а-яё])/i;
const GIT_PROSE = /(?<![a-z])(returns?|hangs?|takes?|fails?|failed|failing|works?|worked|is|was|does|did|doesn'?t|didn'?t|error|errors|with|when|because|for|how|after|before|why|times?|gives?|throws?|asks?)(?![a-z])/i;
const WEAK_LEAD_IN = /(^|\s)(need to|have to|we should|you should|go|force)$/i;
const WEAK_OBJECT = /^\s*($|[.!,;]|(it|this|that|these|them|everything|now|please)\b|(the|my|our|your)\s+(changes|branch|commit|commits|fix|fixes|work|code|tag|tags)\b|(to\s+)?(origin|upstream|remote|main|master|github|gitlab)\b|-)/i;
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
    .filter((line) => !/^\s*>/.test(line) && !/^( {4,}|\t)/.test(line) && !/^\s*commit [0-9a-f]{7,40}\b/.test(line)
      && !/^(Author|Date|Merge):\s/.test(line) && !/^(fatal|error|hint|warning|remote):\s/i.test(line)
      && !/^(To|From)\s+(\S+@\S+:|https?:\/\/|git@|ssh:\/\/)/.test(line))
    .join("\n")
    .trim();
}

function clauseApproves(kind, clause, pasted) {
  const text = clause.replace(/\bas[- ]is\b/gi, "");
  const hit = (m) => {
    const before = text.slice(0, m.index).trim();
    const after = text.slice(m.index + m[0].length);
    const own = after.split(CONJUNCTION)[0];
    const plain = before.replace(REMINDER, "");
    if (NEG_EN.test(plain) || NEG_RU.test(plain) || NOUN_NEXT.test(after) || DEFERRED.test(own)) return false;
    return !WRONG_SENSE[kind]?.test(own);
  };
  if (kind === "publish" && /^(pr|mr)$/i.test(text.trim())) return true;
  for (const m of text.matchAll(RU[kind])) {
    const before = text.slice(0, m.index).trim();
    const bare = /^(пуш|коммит)$/i.test(m[0]);
    const rest = text.slice(m.index + m[0].length).trim();
    if (bare && (!(before === "" || LEAD_IN.test(before)) || STATE_AFTER.test(rest))) continue;
    if (/^коммит$/i.test(m[0]) && rest !== "" && !/^(и|,)?\s*(за)?пуш/i.test(rest)) continue;
    if (hit(m)) return true;
  }
  for (const m of text.matchAll(VERBS[kind])) {
    const before = text.slice(0, m.index).trim();
    const after = text.slice(m.index + m[0].length).split(CONJUNCTION)[0];
    if (/(^|\s)git$/i.test(before) && /\S/.test(after.replace(/[.!]/g, "")) && (pasted || GIT_PROSE.test(after))) continue;
    const pre = before.replace(/(^|\s)(run\s+)?git$/i, "").trim();
    if (/(^|\s)git$/i.test(before) && pre !== "" && !LEAD_IN.test(pre)) continue;
    const weak = WEAK_LEAD_IN.test(before) && !WEAK_OBJECT.test(after);
    if ((before === "" || LEAD_IN.test(before)) && !weak && hit(m)) return true;
  }
  return false;
}

/** True when the person's own message asks for this kind of action (commit, push, publish). */
export function approves(kind, prompt) {
  const pasted = /\?|^(fatal|error|hint|warning):/im.test(String(prompt ?? ""));
  let text = ownWords(prompt);
  if (text.includes("?")) text = text.split("\n").filter((l) => !LIST_ITEM.test(l)).join("\n");
  const sentences = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  return sentences.some((s) => {
    if (s.endsWith("?") && (!POLITE_QUESTION.test(s) || /\s(or|или)\s/i.test(s))) return false;
    return s.split(/[,;]\s*/).some((c) => c.trim() && clauseApproves(kind, c.trim().replace(/^([-*•+]|\d+[.)])\s+/, ""), pasted));
  });
}

const MENTION = {
  commit: /commit|коммит|закоммит|зафиксир/i,
  push: /push|пуш/i,
  publish: /\bpost\b|publish|\bpr\b|pull request|запост|опубликуй|пулл?\s*-?\s*реквест/i,
};
const RETRACT = /\b(not|don'?t|do not|never|no|wait|stop|hold|skip|cancel|later|tomorrow|until|myself)\b|(?<![а-яё])(не|подожди\S*|стоп|отмен\S*|отбой|рано|позже|завтра|сам|сама)(?![а-яё])/i;
const STOP_ONLY = /^\s*(no,?\s*)?(wait|stop|hold on|hold it|cancel( that)?|no|nope|never ?mind|стоп|стой|нет|подожди|отмена|отбой)[\s,.!]*(wait|stop|стой|нет|подожди)?[\s,.!]*$/i;
const NOUN_MENTION = {
  commit: /commits?\s+(message|msg|hook|hash|history|log|title|body)/i,
  push: /push\s+(notification|event)/i,
  publish: /^$/,
};

/** true when a message asks for the action, false when it holds it back, null when it is silent. */
export function decision(kind, text) {
  if (approves(kind, text)) return true;
  const own = ownWords(text);
  if (STOP_ONLY.test(own)) return false;
  const held = own.split(/[.,;!?\n]+/).some((c) => MENTION[kind].test(c) && RETRACT.test(c) && !NOUN_MENTION[kind].test(c));
  return held ? false : null;
}

/** The newest message that speaks about the action decides it. */
export function approvedBy(kind, messages) {
  let verdict = null;
  for (const m of messages) {
    const d = decision(kind, m);
    if (d !== null) verdict = d;
  }
  return verdict === true;
}

const ATTRIBUTION = /co-authored-by:|generated with \[?claude|🤖 generated|noreply@anthropic\.com/i;
const CYRILLIC = /[Ѐ-ӿ]/;

/** Attribution anywhere in the command, or Cyrillic in the message text. */
export function textProblems(message, command = message) {
  const problems = [];
  if (ATTRIBUTION.test(message) || ATTRIBUTION.test(command)) {
    problems.push("it contains an AI attribution line (Co-Authored-By / Generated with Claude Code); remove it");
  }
  if (CYRILLIC.test(message)) problems.push("it contains non-English (Cyrillic) text; everything that leaves this machine must be in English");
  return problems;
}

const GIT_MESSAGE = /^(-m|--message|-[a-zA-Z]*m)$/;
const GH_MESSAGE = /^(-t|--title|-b|--body|--notes|-n)$/;
const GLAB_MESSAGE = /^(-t|--title|-d|--description|-m|--message)$/;
const ATTACHED = /^(?:-[a-zA-Z]*m(?=\S)|--message=|--title=|--body=|--notes=)(.+)$/s;
const GH_ATTACHED = /^(?:-[bt](?=\S))(.+)$/s;
const FIELD = /^(-f|-F|--field|--raw-field)$/;
const FIELD_ATTACHED = /^(?:-[fF]|--field=|--raw-field=)((body|title|message)=.+)$/s;

/** The message text a command sends: -m, --title, --body, api fields, heredocs fed to git or gh. */
export function outgoingText(command) {
  const parts = [];
  for (const seg of segments(String(command ?? ""))) {
    if (seg.cmd !== "git" && seg.cmd !== "gh" && seg.cmd !== "glab" && !HTTP_CLIENTS.has(seg.cmd)) continue;
    const { sub, rest } = seg.cmd === "git" ? gitSubcommand(seg.args) : { sub: "", rest: seg.args };
    if (seg.cmd === "git" && !["commit", "tag", "notes", "merge", "revert"].includes(sub)) continue;
    const flag = seg.cmd === "git" ? GIT_MESSAGE : seg.cmd === "glab" ? GLAB_MESSAGE : GH_MESSAGE;
    rest.forEach((a, i) => {
      const prev = rest[i - 1] ?? "";
      if (flag.test(prev) || (FIELD.test(prev) && /^(body|title|message)=/.test(a)) || /^(-d|--data|--data-raw|--data-binary|--json)$/.test(prev)) parts.push(a);
      if (/^--(data-raw|data|json)=/.test(a)) parts.push(a.replace(/^--[\w-]+=/, ""));
      const attached = ATTACHED.exec(a) ?? (seg.cmd === "gh" ? GH_ATTACHED.exec(a) ?? FIELD_ATTACHED.exec(a) : null);
      if (attached) parts.push(attached[1]);
    });
  }
  const { flat, bodies } = extractHeredocs(String(command ?? ""));
  const top = splitParts(flat);
  top.forEach((p, i) => {
    if (!/\b(git|gh|glab)\b/.test(p.text)) return;
    const feeder = i > 0 && top[i - 1].sep === "|" ? top[i - 1].text : "";
    if (/^\s*(echo|printf)\b/.test(feeder)) parts.push(feeder);
    const fed = [p.text, feeder].join(" ");
    for (const m of fed.matchAll(/<<heredoc(\d+)/g)) parts.push(bodies[Number(m[1])] ?? "");
  });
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
