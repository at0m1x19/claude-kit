const READ_WORDS = new Set(["get", "list", "search", "read", "fetch", "query", "find", "describe", "view", "show", "whoami", "lookup",
  "check", "count", "preview", "export", "download", "suggest", "inspect", "status", "validate", "scan", "authenticate", "guide",
  "help", "info", "summarize", "screenshot"]);
const STRONG_WRITES = /^(create|update|delete|remove|send|post|write|replace|share|deploy|upload|edit|set|add|publish|submit|move|archive|insert|patch|put|reply|forward|invite|assign|unassign|apply|execute|exec|trigger|approve|reject|cancel|rsvp|respond|accept|decline|rename|import|install|enable|disable|grant|revoke|transfer|restore|purge|clear|empty|drop|push|notify|pay|buy|sell|refund|resolve|close|reopen|save|use|generate|modify|change)$/i;
const WRITE_WORDS = /^(resolve|update|delete|remove|send|post|write|replace|share|deploy|upload|edit|set|add|publish|submit|move|archive|insert|patch|put|reply|forward|invite|assign|unassign|comment|save|apply|run|execute|exec|trigger|merge|close|reopen|transition|approve|reject|cancel|schedule|book|rsvp|respond|accept|decline|draft|mark|label|tag|star|pin|rename|copy|import|sync|generate|use|batch|modify|change|install|enable|disable|grant|revoke|transfer|restore|purge|clear|empty|drop|commit|push|release|notify|message|call|order|pay|buy|sell|charge|refund)$/i;

export const DEFAULT_LOCAL_SERVERS = Object.freeze(["claude-in-chrome", "cmux-cua", "computer-use", "Claude_Browser", "remote-devices",
  "easel", "pycharm", "plugin-authoring", "ide"]);
export const DEFAULT_OWN_DATA_SERVERS = Object.freeze(["Figma", "Claude_Docs", "Google_Drive", "Google_Calendar", "Gmail", "Quizlet"]);

const SENDS = /^(send|reply|forward|share|unshare|invite|publish|post|comment|notify|message|respond|rsvp|submit|email|mail|announce|broadcast|mention|permission|collaborator)$/;
const NOT_PEOPLE = /^(code|data|files?|assets?|mappings?)$/;
const DRAFT_OK = /^(reply|forward|respond|message|email|mail|comment)$/;
const RECIPIENT_KEYS = /^(to|cc|bcc|emails?|emailaddress(es)?|sharewith|sharedwith)$|(attendee|participant|guest|invitee|recipient|collaborator)s?(emails?)?$/;
const NOTIFY_KEYS = /^(notificationlevel|sendupdates|sendnotifications?|notify(attendees|guests)?)$/;
const QUIET = /^(none|no|false)$/i;
const EVENT_CHANGE = /^(update|delete|remove|move|cancel|patch|reschedule|edit|modify|change)$/;
const COMMENT_OBJECTS = /^(utterance|comments?|repl(y|ies)|thread)$/i;
const MAX_DEPTH = 8;

/** { server, name } of an MCP tool name, or null for any other tool. */
export function mcpParts(tool) {
  const m = /^mcp__(.+?)__(.+)$/.exec(String(tool ?? ""));
  return m ? { server: m[1], name: m[2] } : null;
}

export function isLocalServer(tool, localServers = DEFAULT_LOCAL_SERVERS) {
  const parts = mcpParts(tool);
  return parts !== null && localServers.some((s) => parts.server.toLowerCase() === s.toLowerCase());
}

function bareServer(name) {
  return name.replace(/^claude_ai_/i, "").toLowerCase();
}

function filled(v) {
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "string") return v.trim() !== "";
  return v !== null && typeof v === "object" && Object.keys(v).length > 0;
}

function someEntry(value, test, depth = 0) {
  if (!value || typeof value !== "object" || depth > MAX_DEPTH) return false;
  return Object.entries(value).some(([k, v]) => test(k.replace(/[_-]/g, "").toLowerCase(), v) || someEntry(v, test, depth + 1));
}

function hasRecipients(input) {
  return someEntry(input, (k, v) => RECIPIENT_KEYS.test(k) && filled(v));
}

function addsComment(input) {
  return someEntry(input, (k, v) => (/^(object|kind|type)$/.test(k) && COMMENT_OBJECTS.test(String(v))) || (k === "answering" && filled(v)));
}

function quiet(input) {
  return someEntry(input, (k, v) => NOTIFY_KEYS.test(k) && (v === false || QUIET.test(String(v))));
}

function sends(w, is) {
  const draft = w.some((x) => /^drafts?$/.test(x));
  return w.some((x, i) => is(SENDS)(x) && !(x === "send" && NOT_PEOPLE.test(w[i + 1] ?? "")) && !(draft && is(DRAFT_OK)(x)));
}

function words(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_\-.\s]+/).filter(Boolean);
}

/** "allow" for a read, a local server's tool or an edit of the person's own data; "ask" when it may reach other people. */
export function mcpVerdict(tool, isReadOnly, localServers = DEFAULT_LOCAL_SERVERS, ownDataServers = DEFAULT_OWN_DATA_SERVERS, input = undefined) {
  const parts = mcpParts(tool);
  if (!parts || isLocalServer(tool, localServers) || isReadOnly === true) return "allow";
  const w = words(parts.name);
  if (/^((create|start|end)_session|complete_authentication)$/.test(w.join("_"))) return "allow";
  const is = (re) => (x) => re.test(x) || re.test(x.replace(/s$/, "")) || re.test(x.replace(/es$/, ""));
  if (!writes(w, is)) return "allow";
  if (!ownDataServers.some((s) => bareServer(s) === bareServer(parts.server))) return "ask";
  if (sends(w, is) || addsComment(input)) return "ask";
  if (w.some((x) => /^(events?|meetings?)$/.test(x)) && w.some(is(EVENT_CHANGE)) && !quiet(input)) return "ask";
  return !w.some((x) => /^drafts?$/.test(x)) && hasRecipients(input) ? "ask" : "allow";
}

function writes(w, is) {
  if (w.some((x) => /^(to|and|or)$/.test(x)) || /^(in|out|up|off)$/.test(w[1] ?? "")) return true;
  const verb = w.findIndex((x) => READ_WORDS.has(x));
  if (verb !== -1 && verb < 3 && !w.slice(0, verb).some(is(WRITE_WORDS)) && !w.slice(verb + 1).some(is(STRONG_WRITES))) return false;
  return w.some(is(WRITE_WORDS)) || verb === -1;
}
