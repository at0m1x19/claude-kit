import { weakenings } from "./rules.mjs";

const ALLOW = "Allow";
const DENY = "Deny";

function failOpen($, e, next) {
  return next(e);
}

export function register(on) {
  on("tool.call", { tool: ["Edit", "Write"] }, async ($, e, next) => {
    let before = "";
    let after = "";
    if (e.tool === "Write") {
      before = await readOr($, e.file_path);
      after = e.content;
    } else {
      before = e.old_string;
      after = e.new_string;
    }
    const found = weakenings(e.file_path, before, after);
    if (found.length === 0) return next(e);
    return hold($, e, next, found);
  }).catch(failOpen);
}

async function readOr($, path) {
  try {
    return await $.fs.read(path);
  } catch {
    return "";
  }
}

async function hold($, e, next, found) {
  const who = await asker($, e);
  try {
    await $.ui.notify(`${who} wants to weaken a test in ${e.file_path}`, { title: "test-integrity needs your answer" });
  } catch {}
  const question = [
    `${who} wants to change ${e.file_path} in a way that makes tests weaker:`,
    ...found.map((f) => `  - ${f}`),
    "",
    "Why you are asked: a test made weaker turns green without the bug being fixed.",
    "",
    "Allow: keep this change. Deny: Claude is told to fix the code instead, or to explain why the test is wrong. Or type a question under Other.",
  ].join("\n");
  let answer = DENY;
  try {
    answer = await $.ui.ask(question, { header: "tests", options: [ALLOW, DENY] });
  } catch {}
  if (answer === ALLOW) return next(e);
  const reply = answer === DENY ? "" : String(answer ?? "").trim();
  const what = found.join("; ");
  if (reply) {
    return { deny: `test-integrity: the user did not allow this change to ${e.file_path} (${what}) and wrote: "${reply}". Answer them before anything else.` };
  }
  return {
    deny: `test-integrity: the user did not allow weakening tests in ${e.file_path} (${what}). Make the test pass by fixing the code under test. `
      + "If you believe the test itself is wrong, say why and ask the user before changing it.",
  };
}

async function asker($, e) {
  if (e.agentId === undefined) return "Claude";
  try {
    const agent = (await $.agent.list()).find((a) => a.id === e.agentId);
    if (agent?.description) return `Subagent "${agent.description}"`;
  } catch {}
  return "A subagent";
}
