const READ_WORDS = new Set(["get", "list", "search", "read", "fetch", "query", "find", "describe", "view", "show", "whoami", "lookup",
  "check", "count", "preview", "export", "download", "suggest", "inspect", "status", "validate", "scan", "authenticate", "guide",
  "help", "info", "summarize", "screenshot"]);
const STRONG_WRITES = /^(create|update|delete|remove|send|post|write|replace|share|deploy|upload|edit|set|add|publish|submit|move|archive|insert|patch|put|reply|forward|invite|assign|unassign|apply|execute|exec|trigger|approve|reject|cancel|rsvp|respond|accept|decline|rename|import|install|enable|disable|grant|revoke|transfer|restore|purge|clear|empty|drop|push|notify|pay|buy|sell|refund|resolve|close|reopen|save|use|generate|modify|change)$/i;
const WRITE_WORDS = /^(resolve|update|delete|remove|send|post|write|replace|share|deploy|upload|edit|set|add|publish|submit|move|archive|insert|patch|put|reply|forward|invite|assign|unassign|comment|save|apply|run|execute|exec|trigger|merge|close|reopen|transition|approve|reject|cancel|schedule|book|rsvp|respond|accept|decline|draft|mark|label|tag|star|pin|rename|copy|import|sync|generate|use|batch|modify|change|install|enable|disable|grant|revoke|transfer|restore|purge|clear|empty|drop|commit|push|release|notify|message|call|order|pay|buy|sell|charge|refund)$/i;

export const DEFAULT_LOCAL_SERVERS = Object.freeze(["claude-in-chrome", "cmux-cua", "computer-use", "Claude_Browser", "remote-devices",
  "easel", "pycharm", "plugin-authoring", "ide"]);
const RECIPIENT_KEYS = /^(to|cc|bcc|emails?|emailaddress(es)?)$|(attendee|participant|guest|invitee|recipient)s?(emails?)?$/;
const MAX_DEPTH = 64;

const noRecipients = (input) => !someEntry(input, (k, v) => RECIPIENT_KEYS.test(k) && filled(v));
const quiet = (input) => input?.notificationLevel === "NONE";
const ownCalendar = (input) => input?.calendarId === undefined || input.calendarId === "primary";
const noComment = (input) => !someEntry(input, (k, v) => (k === "object" && v === "utterance")
  || (k === "answering" && v !== null && v !== undefined && v !== ""));
const always = () => true;

/** Writes on the person's own data that reach nobody else; any other write on these servers asks. */
const SILENT = {
  figma: Object.fromEntries(["use_figma", "create_new_file", "create_branch", "create_shader", "update_shader", "create_generative_plugin",
    "update_generative_plugin", "add_code_connect_map", "send_code_connect_mappings", "send_code_to_figma", "upload_assets",
    "generate_diagram", "generate_image", "generate_vector_illustration", "weave_build_workflow", "weave_run_model", "weave_run_tool",
    "weave_cancel_tool_run", "weave_upload_asset"].map((t) => [t, always])),
  claude_docs: { create: noComment, batch: noComment, update: noComment, delete: always },
  google_calendar: {
    create_event: (input) => ownCalendar(input) && noRecipients(input),
    update_event: (input) => ownCalendar(input) && noRecipients(input) && quiet(input),
    delete_event: (input) => ownCalendar(input) && quiet(input),
  },
  gmail: Object.fromEntries(["create_draft", "update_draft", "delete_draft", "create_reply_draft", "create_forward_draft"].map((t) => [t, always])),
  quizlet: { "generate-flashcards": always },
};

const NOTIFYING_EVENT = new Set(["update_event", "delete_event"]);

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
  if (!value || typeof value !== "object") return false;
  if (depth > MAX_DEPTH) return true;
  return Object.entries(value).some(([k, v]) => test(k.replace(/[_-]/g, "").toLowerCase(), v) || someEntry(v, test, depth + 1));
}

function silentByConfig(tool, silentTools) {
  const parts = mcpParts(tool);
  return silentTools.some((t) => {
    const wild = /^mcp__(.+?)__\*$/.exec(t);
    return wild ? wild[1] === parts.server : !t.includes("*") && t === tool;
  });
}

function own(table, key) {
  return table && Object.hasOwn(table, key) ? table[key] : undefined;
}

function notifyingEvent(tool) {
  const parts = mcpParts(tool);
  return parts !== null && bareServer(parts.server) === "google_calendar" && NOTIFYING_EVENT.has(parts.name);
}

/** A line for the permission question when a calendar change would email the attendees. */
export function mcpHint(tool) {
  return notifyingEvent(tool) ? "; the connector emails the attendees unless notificationLevel is NONE" : "";
}

/** Why a calendar change is refused before anyone is asked: it leaves notificationLevel to the connector's default, ALL. */
export function mcpRefusal(tool, input) {
  if (!notifyingEvent(tool) || (input !== null && typeof input === "object" && input.notificationLevel !== undefined)) return null;
  return "outbound-guard refused this calendar change: notificationLevel is not set, and the connector then emails every attendee. "
    + "Call it again with notificationLevel set: \"NONE\" when the event has no other attendees or they should not be told "
    + "(runs without a question), \"ALL\" or \"EXTERNAL_ONLY\" to notify them (asks the user first).";
}

function words(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_\-.\s]+/).filter(Boolean);
}

/** "allow" for a read, a local server's tool or a known edit of the person's own data; "ask" for any other write. */
export function mcpVerdict(tool, isReadOnly, localServers = DEFAULT_LOCAL_SERVERS, silentTools = [], input = undefined) {
  const parts = mcpParts(tool);
  if (!parts || isLocalServer(tool, localServers) || isReadOnly === true) return "allow";
  const w = words(parts.name);
  if (/^((create|start|end)_session|complete_authentication)$/.test(w.join("_"))) return "allow";
  if (!writes(w)) return "allow";
  if (silentByConfig(tool, silentTools)) return "allow";
  const rule = own(own(SILENT, bareServer(parts.server)), parts.name);
  return rule && rule(input) ? "allow" : "ask";
}

function writes(w) {
  const is = (re) => (x) => re.test(x) || re.test(x.replace(/e?s$/, ""));
  if (w.some((x) => /^(to|and|or)$/.test(x)) || /^(in|out|up|off)$/.test(w[1] ?? "")) return true;
  const verb = w.findIndex((x) => READ_WORDS.has(x));
  if (verb !== -1 && verb < 3 && !w.slice(0, verb).some(is(WRITE_WORDS)) && !w.slice(verb + 1).some(is(STRONG_WRITES))) return false;
  return w.some(is(WRITE_WORDS)) || verb === -1;
}
