import { gitSubcommand, HTTP_CLIENTS, httpRequest, segments } from "./shell.mjs";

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
const TICKET_CLIS = new Set(["jira", "acli", "linear"]);
const TICKET_WRITE = /^(create|new|add|comment|update|edit|set|transition|move|assign|unassign|delete|remove|close|reopen|link|attach|upload|post|send|log|archive)$/i;
const FORGE_API = /(api\.github\.com|github\.com\/api|gitlab\.[^/\s]*\/api|\/\/[^/\s]*(github|gitlab|ghe|git\.)[^/\s]*\/api\/(v[34]\/|graphql))/i;

const glabVerbs = (verbs, kind = "publish") => Object.fromEntries(verbs.map((v) => [v, kind]));
const GLAB = {
  mr: { ...glabVerbs(["create", "note", "comment", "update", "close", "reopen", "approve", "revoke", "delete", "subscribe", "unsubscribe", "todo"]),
    merge: "push", rebase: "push" },
  ci: glabVerbs(["run", "retry", "cancel", "delete", "trigger"]),
  issue: glabVerbs(["create", "note", "update", "close", "reopen", "delete", "subscribe", "unsubscribe"]),
  incident: glabVerbs(["create", "note", "close", "reopen", "subscribe", "unsubscribe"]),
  release: { create: "push", upload: "publish", delete: "publish" },
  repo: glabVerbs(["create", "delete", "archive", "unarchive", "fork", "transfer", "update", "edit"]),
  variable: glabVerbs(["set", "update", "delete", "import"]),
  label: glabVerbs(["create", "delete", "edit"]),
  snippet: glabVerbs(["create"]),
  schedule: glabVerbs(["create", "delete", "run"]),
};

function glabAction(args) {
  const words = args.filter((a, i) => !/^(-R|--repo)$/.test(a) && !/^(-R|--repo)$/.test(args[i - 1] ?? "") && !a.startsWith("--repo="));
  const [group, verb] = words.filter((a) => !a.startsWith("-"));
  if (group === "api") return ghAction(words);
  return GLAB[group]?.[verb] ?? null;
}

function gitAction(args) {
  const { sub, rest } = gitSubcommand(args);
  if (sub === "push") return rest.some((a) => a === "--dry-run" || a === "-n") ? null : "push";
  if ((sub === "subtree" || sub === "lfs") && rest[0] === "push") return "push";
  if (sub === "send-email") return rest.some((a) => a === "--dry-run") ? null : "publish";
  return null;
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
    if (seg.cmd === "git" && seg.args.some((a, i) => /^(--config-env=)?alias\./i.test(a) && (/^--config-env=/i.test(a) || /^(-c|--config-env)$/.test(seg.args[i - 1] ?? "")))) {
      [kind, key] = ["other", `git alias: ${seg.text}`];
    } else if (seg.cmd === "git") {
      const action = gitAction(seg.args);
      const { sub } = gitSubcommand(seg.args);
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
    } else if (ticketAction(seg)) {
      [kind, key] = ["other", [seg.cmd, ...seg.args.filter((a) => !a.startsWith("-")).slice(0, 2)].join(" ")];
    }
    if (kind && !out.some((o) => o.key === key)) out.push({ kind, key });
  }
  return out;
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
