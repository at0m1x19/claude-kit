const READ_WORDS = new Set(["get", "list", "search", "read", "fetch", "query", "find", "describe", "view", "show", "whoami", "lookup",
  "check", "count", "preview", "export", "download", "suggest", "inspect", "status", "validate", "scan", "authenticate", "guide",
  "help", "info", "summarize", "screenshot"]);
const STRONG_WRITES = /^(create|update|delete|remove|send|post|write|replace|share|deploy|upload|edit|set|add|publish|submit|move|archive|insert|patch|put|reply|forward|invite|assign|unassign|apply|execute|exec|trigger|approve|reject|cancel|rsvp|respond|accept|decline|rename|import|install|enable|disable|grant|revoke|transfer|restore|purge|clear|empty|drop|push|notify|pay|buy|sell|refund|resolve|close|reopen|save|use|generate|modify|change)$/i;
const WRITE_WORDS = /^(resolve|update|delete|remove|send|post|write|replace|share|deploy|upload|edit|set|add|publish|submit|move|archive|insert|patch|put|reply|forward|invite|assign|unassign|comment|save|apply|run|execute|exec|trigger|merge|close|reopen|transition|approve|reject|cancel|schedule|book|rsvp|respond|accept|decline|draft|mark|label|tag|star|pin|rename|copy|import|sync|generate|use|batch|modify|change|install|enable|disable|grant|revoke|transfer|restore|purge|clear|empty|drop|commit|push|release|notify|message|call|order|pay|buy|sell|charge|refund)$/i;

export const DEFAULT_LOCAL_SERVERS = Object.freeze(["claude-in-chrome", "cmux-cua", "computer-use", "Claude_Browser", "remote-devices",
  "easel", "pycharm", "plugin-authoring", "ide"]);
export const DEFAULT_OWN_DATA_SERVERS = Object.freeze(["Figma", "Claude_Docs", "Google_Drive", "Google_Calendar", "Gmail", "Quizlet"]);

const SENDS = /^(send|reply|forward|share|unshare|invite|publish|post|comment|notify|message|respond|rsvp|submit|email|mail|announce|broadcast|mention|permission|collaborator)$/;
const RECIPIENT_KEYS = /^(attendees?|participants?|guests?|invitees?|recipients?|to|cc|bcc|emails?|emailaddress(es)?|sharewith|sharedwith|collaborators?)$/;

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

function hasRecipients(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 3) return false;
  return Object.entries(value).some(([k, v]) => {
    const filled = Array.isArray(v) ? v.length > 0 : typeof v === "string" ? v.trim() !== "" : v !== null && v !== undefined;
    return (RECIPIENT_KEYS.test(k.replace(/[_-]/g, "").toLowerCase()) && filled) || hasRecipients(v, depth + 1);
  });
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
  const is = (re) => (x) => re.test(x) || re.test(x.replace(/e?s$/, ""));
  if (!writes(w, is)) return "allow";
  if (!ownDataServers.some((s) => bareServer(s) === bareServer(parts.server))) return "ask";
  if (w.some(is(SENDS))) return "ask";
  return !w.includes("draft") && hasRecipients(input) ? "ask" : "allow";
}

function writes(w, is) {
  if (w.some((x) => /^(to|and|or)$/.test(x)) || /^(in|out|up|off)$/.test(w[1] ?? "")) return true;
  const verb = w.findIndex((x) => READ_WORDS.has(x));
  if (verb !== -1 && verb < 3 && !w.slice(0, verb).some(is(WRITE_WORDS)) && !w.slice(verb + 1).some(is(STRONG_WRITES))) return false;
  return w.some(is(WRITE_WORDS)) || verb === -1;
}
