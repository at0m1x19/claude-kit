import { base64, contextBlock, parseManual, ticketFromBranch } from "./rules.mjs";

const USER_ORIGINS = new Set(["composer", "bridge", "sdk"]);
const MISS_TTL_MS = 10 * 60 * 1000;
const LOOKUP_TIMEOUT_MS = 4000;
const cache = new Map();
const misses = new Map();
let pinned = null;
let off = false;
let lastSent = null;

export function register(on) {
  on("session.start", async ($, e, next) => {
    lastSent = null;
    await $.command.register({
      name: "ticket",
      description: "ticket-context: show the ticket for this branch; /ticket KEY pins one, /ticket off stops it",
      argumentHint: "[KEY | #123 | off | on]",
      immediate: true,
    });
    return next(e);
  });

  on("session.end", async ($, e, next) => {
    if (e.reason === "clear") lastSent = null;
    return next(e);
  });

  on("session.compact", async ($, e, next) => {
    const done = await next(e);
    lastSent = null;
    return done;
  });

  on("command.run", { command: "ticket" }, async ($, e) => {
    const arg = String(e.args ?? "").trim();
    if (arg === "off" || arg === "on") {
      off = arg === "off";
      return { text: `ticket-context ${arg}` };
    }
    if (arg) {
      const ref = parseManual(arg);
      if (!ref) return { text: `not a ticket: ${arg} (use QA-123 or #123)${pinned ? `; still pinned: ${pinned.id}` : ""}` };
      pinned = ref;
      lastSent = null;
      misses.delete(ref.id);
    }
    const ref = pinned ?? (await branchTicket($));
    if (!ref) return { text: "no ticket in the branch name; pin one with /ticket QA-123 or /ticket #123" };
    const t = await load($, ref, true);
    return { text: t ? contextBlock(t) : `${ref.id}: could not load it (${await sourceHint($, ref)})` };
  });

  on("prompt.submit", async ($, e, next) => {
    if (off || e.command || e.isMeta || (e.origin !== undefined && !USER_ORIGINS.has(e.origin.kind))) return next(e);
    const ref = pinned ?? (await branchTicket($));
    if (!ref || ref.id === lastSent) return next(e);
    const t = await load($, ref);
    if (!t) return next(e);
    lastSent = ref.id;
    return next({ ...e, context: [...(e.context ?? []), contextBlock(t)] });
  });
}

async function branchTicket($) {
  const cwd = await $.session.cwd();
  const git = await $.process.run(["git", "branch", "--show-current"], { cwd, timeoutMs: 3000 });
  if (git.exitCode !== 0) return null;
  const projects = (await $.env.get("TICKET_PROJECTS"))?.split(/[\s,]+/).filter(Boolean) ?? [];
  return ticketFromBranch(git.stdout.trim(), projects);
}

async function load($, ref, force = false) {
  if (cache.has(ref.id)) return cache.get(ref.id);
  const now = await $.clock.now().catch(() => 0);
  if (!force && now - (misses.get(ref.id) ?? -Infinity) < MISS_TTL_MS) return null;
  let t = null;
  try {
    t = await Promise.race([lookup($, ref), $.clock.sleep(LOOKUP_TIMEOUT_MS).then(() => null, () => new Promise(() => {}))]);
  } catch {
    t = null;
  }
  if (t) cache.set(ref.id, t);
  else misses.set(ref.id, now);
  return t;
}

async function lookup($, ref) {
  return ref.kind === "github" ? fromGitHub($, ref.id) : (await fromJira($, ref.id)) ?? (await fromLinear($, ref.id));
}

async function fromGitHub($, number) {
  const cwd = await $.session.cwd();
  const gh = await $.process.run(["gh", "issue", "view", number, "--json", "number,title,body,state,url,labels"], { cwd, timeoutMs: LOOKUP_TIMEOUT_MS });
  if (gh.exitCode !== 0) return null;
  const j = JSON.parse(gh.stdout);
  return { id: `#${j.number}`, title: j.title, status: j.state, type: j.labels?.map((l) => l.name).join(", "), url: j.url, description: j.body, source: "GitHub" };
}

async function fromJira($, key) {
  const base = (await $.env.get("JIRA_BASE_URL"))?.replace(/\/+$/, "");
  if (!base) return null;
  const email = await $.env.get("JIRA_EMAIL");
  const token = await $.env.get("JIRA_API_TOKEN");
  const pat = await $.env.get("JIRA_PAT");
  const auth = pat ? `Bearer ${pat}` : email && token ? `Basic ${base64(`${email}:${token}`)}` : null;
  if (!auth) return null;
  const res = await $.http.fetch(`${base}/rest/api/2/issue/${key}?fields=summary,status,issuetype,description`, {
    headers: { Authorization: auth, Accept: "application/json" },
  });
  if (!res.ok) return null;
  const f = JSON.parse(res.text).fields ?? {};
  return { id: key, title: f.summary, status: f.status?.name, type: f.issuetype?.name, url: `${base}/browse/${key}`, description: f.description, source: "Jira" };
}

async function fromLinear($, key) {
  const apiKey = await $.env.get("LINEAR_API_KEY");
  if (!apiKey) return null;
  const res = await $.http.fetch("https://api.linear.app/graphql", {
    method: "POST",
    headers: { Authorization: apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({ query: "query($id: String!) { issue(id: $id) { identifier title description url state { name } } }", variables: { id: key } }),
  });
  if (!res.ok) return null;
  const i = JSON.parse(res.text).data?.issue;
  return i ? { id: i.identifier, title: i.title, status: i.state?.name, url: i.url, description: i.description, source: "Linear" } : null;
}

async function sourceHint($, ref) {
  if (ref.kind === "github") return "is gh logged in, and is this repo on GitHub?";
  const jira = await $.env.get("JIRA_BASE_URL");
  const linear = await $.env.get("LINEAR_API_KEY");
  if (!jira && !linear) return "set JIRA_BASE_URL with JIRA_EMAIL + JIRA_API_TOKEN (or JIRA_PAT), or LINEAR_API_KEY";
  return "check the credentials and that the key exists";
}
