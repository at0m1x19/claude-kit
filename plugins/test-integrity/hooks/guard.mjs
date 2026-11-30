import { weakenings } from "./rules.mjs";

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
    const ran = await next(e);
    if (ran.deny !== undefined || ran.isError) return ran;
    return { ...ran, context: [...(ran.context ?? []), note(e.file_path, found)] };
  }).catch(failOpen);
}

function note(path, found) {
  return `test-integrity: this change makes tests in ${path} weaker (${found.join("; ")}). A weakened test turns green without the bug being fixed. `
    + "Prefer fixing the code under test. If you keep the change, say so plainly in your final answer, with the reason.";
}

async function readOr($, path) {
  try {
    return await $.fs.read(path);
  } catch {
    return "";
  }
}
