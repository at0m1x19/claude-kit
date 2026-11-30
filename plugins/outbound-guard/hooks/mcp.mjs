const READ_WORDS = new Set(["get", "list", "search", "read", "fetch", "query", "find", "describe", "view", "show", "whoami", "lookup",
  "check", "count", "preview", "export", "download", "suggest", "inspect", "status", "validate", "scan", "authenticate", "guide",
  "help", "info", "summarize", "resolve", "screenshot"]);
const WRITE_WORDS = /^(create|update|delete|remove|send|post|write|replace|share|deploy|upload|edit|set|add|publish|submit|move|archive|insert|patch|put|reply|forward|invite|assign|unassign|comment|save|apply|run|execute|exec|trigger|merge|close|reopen|transition|approve|reject|cancel|schedule|book|rsvp|respond|accept|decline|draft|mark|label|tag|star|pin|rename|copy|import|sync|generate|use|batch|modify|change|install|enable|disable|grant|revoke|transfer|restore|purge|clear|empty|drop|commit|push|release|notify|message|call|order|pay|buy|sell|charge|refund)$/i;

export const DEFAULT_LOCAL_SERVERS = Object.freeze(["claude-in-chrome", "cmux-cua", "computer-use", "Claude_Browser", "remote-devices",
  "easel", "pycharm", "plugin-authoring", "ide"]);

/** { server, name } of an MCP tool name, or null for any other tool. */
export function mcpParts(tool) {
  const m = /^mcp__(.+?)__(.+)$/.exec(String(tool ?? ""));
  return m ? { server: m[1], name: m[2] } : null;
}

export function isLocalServer(tool, localServers = DEFAULT_LOCAL_SERVERS) {
  const parts = mcpParts(tool);
  return parts !== null && localServers.some((s) => parts.server.toLowerCase() === s.toLowerCase());
}

function words(name) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[_\-.\s]+/).filter(Boolean);
}

/** "allow" for a read or a local server's tool, "ask" for anything that may write to the outside world. */
export function mcpVerdict(tool, isReadOnly, localServers = DEFAULT_LOCAL_SERVERS) {
  const parts = mcpParts(tool);
  if (!parts || isLocalServer(tool, localServers) || isReadOnly === true) return "allow";
  const w = words(parts.name);
  if (/^((create|start|end)_session|complete_authentication)$/.test(w.join("_"))) return "allow";
  if (w.some((x) => WRITE_WORDS.test(x) || WRITE_WORDS.test(x.replace(/e?s$/, "")))) return "ask";
  if (w.includes("to") || /^(in|out|up|off)$/.test(w[1] ?? "")) return "ask";
  return w.slice(0, 3).some((x) => READ_WORDS.has(x)) ? "allow" : "ask";
}
