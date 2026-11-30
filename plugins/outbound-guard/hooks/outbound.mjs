import { classify } from "./rules.mjs";
import { mcpHint, mcpParts, mcpRefusal, mcpVerdict } from "./mcp.mjs";
import { approvedBy, outboundActions, outgoingText, requiredApprovals, textProblems } from "./publish.mjs";
import { tokenMatches } from "./tokens.mjs";

const WORDING = { push: "push", post: "publish" };

const CYRILLIC = /[Ѐ-ӿ]/;
const ATTRIBUTION = /co-authored-by:|generated with \[?claude|🤖 generated|noreply@anthropic\.com/i;

/** Text checks for what a Bash command sends out or records: a reason to refuse it, or null. */
export function refusal(command, fileTexts = []) {
  if (requiredApprovals(command).length === 0) return null;
  const outgoing = [outgoingText(command), ...fileTexts].join("\n");
  const problems = textProblems(outgoing, command);
  return problems.length > 0 ? `outbound-guard blocked this command: ${problems.join("; ")}. Fix the text and run it again.` : null;
}

function mcp(call, ctx) {
  return mcpVerdict(call.tool, call.isReadOnly, ctx.config.localMcpServers, ctx.config.silentMcpTools, call.input);
}

/** True when the call sends something out at all, whatever the user approved. */
export function isOutbound(call, ctx) {
  if (call.tool !== "Bash") return mcp(call, ctx) === "ask";
  const command = String(call.input?.command ?? "");
  return outboundActions(command).length > 0 || classify(command, ctx).action !== "allow";
}

/** { deny } for a hard block, else { needs }: what still needs the person. */
export function judge(call, ctx) {
  if (call.tool !== "Bash") {
    if (mcp(call, ctx) === "allow") return { needs: [] };
    const refused = mcpRefusal(call.tool, call.input);
    if (refused) return { deny: refused };
    const { server, name } = mcpParts(call.tool);
    return { needs: [{ key: `mcp:${server}:${name}`, reason: `may reach other people through the ${server.replace(/^claude_ai_/, "")} connector (${name})${mcpHint(call.tool)}` }] };
  }
  const command = String(call.input?.command ?? "");
  const rule = classify(command, ctx);
  if (rule.action === "deny") {
    return { deny: `outbound-guard blocked this command: ${rule.reason}. Do not retry it or work around it; tell the user what you wanted to do.` };
  }
  const needs = [];
  const actions = outboundActions(command);
  for (const { kind, key } of actions) {
    if (WORDING[kind] && approvedBy(WORDING[kind], ctx.messages ?? [])) continue;
    needs.push({ key, reason: `runs \`${key}\`, which sends something outside this machine` });
  }
  if (rule.action === "ask") needs.push({ key: `rule:${rule.label}`, reason: rule.reason });
  if (actions.some((a) => a.kind === "push") && ctx.pushed) {
    const found = tokenMatches(ctx.pushed.added ?? "").map((t) => `${t.name} ${t.masked}`);
    const notes = [];
    if (found.length > 0) notes.push(`the commits being pushed add what looks like a credential: ${found.join(", ")}`);
    if (ATTRIBUTION.test(ctx.pushed.messages ?? "")) notes.push("a commit message being pushed has an AI attribution line");
    if (CYRILLIC.test(ctx.pushed.messages ?? "")) notes.push("a commit message being pushed has non-English (Cyrillic) text");
    if (notes.length > 0) needs.push({ key: `push-warning:${command}`, reason: notes.join("; ") });
  }
  return { needs };
}

/** The sentence the person reads in the permission dialog. */
export function question(needs) {
  return `outbound-guard: this ${needs.map((n) => n.reason).join("; and ")}. `
    + "Allow it once; the same kind of action is then allowed for the rest of this turn.";
}

export const SUBAGENT_DENY = "outbound-guard: subagents may not push, publish or change anything outside this machine. "
  + "Do not retry or work around it. Put the exact command or call in your report; the main session runs it after the user approves.";
