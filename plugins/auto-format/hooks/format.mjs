import { COMMENT_RULE, commentViolations, formatterFor } from "./rules.mjs";

const RUFF_CONFIGS = ["ruff.toml", ".ruff.toml"];
const PRETTIER_CONFIGS = [".prettierrc", ".prettierrc.json", ".prettierrc.yml", ".prettierrc.yaml", ".prettierrc.json5",
  ".prettierrc.js", ".prettierrc.cjs", ".prettierrc.mjs", ".prettierrc.toml", "prettier.config.js", "prettier.config.cjs",
  "prettier.config.mjs", "prettier.config.ts"];

let settings = null;
let commentsOff = false;
const formatters = new Map();

export function register(on) {
  on("session.start", async ($, e, next) => {
    await $.command.register({
      name: "comments",
      description: "auto-format: turn the comment rules off or on for this session",
      argumentHint: "[on|off]",
      immediate: true,
    });
    return next(e);
  });

  on("command.run", { command: "comments" }, async ($, e) => {
    const arg = String(e.args ?? "").trim();
    if (arg === "on" || arg === "off") commentsOff = arg === "off";
    return { text: `comment rules: ${commentsOff ? "off for this session" : "on"}` };
  });

  on("prompt.compose", async ($, e, next) => {
    const composed = await next(e);
    if (commentsOff || !(await config($)).commentRules) return composed;
    return { sections: [...composed.sections, { id: "auto-format:comments", text: COMMENT_RULE, scope: "session" }] };
  });

  on("tool.call", { tool: ["Edit", "Write"] }, async ($, e, next) => {
    const cfg = await config($);
    if (cfg.commentRules && !commentsOff) {
      const before = e.tool === "Edit" ? e.old_string : await readOr($, e.file_path, "");
      const after = e.tool === "Edit" ? e.new_string : e.content;
      const problems = commentViolations(e.file_path, before, after);
      if (problems.length > 0) {
        return {
          deny: `auto-format refused this ${e.tool}: it adds comments the user does not want.\n- ${problems.join("\n- ")}\n\n${COMMENT_RULE}\n\n`
            + "Remove or shorten these comments (most should simply go) and make the edit again. If the user explicitly asked for this comment, ask them to run /comments off.",
        };
      }
    }
    const ran = await next(e);
    if (ran.deny !== undefined || ran.isError || !cfg.format) return ran;
    const note = await formatFile($, e.file_path);
    return note ? { ...ran, context: [...(ran.context ?? []), note] } : ran;
  }).catch(failOpen);
}

function failOpen($, e, next) {
  return next(e);
}

async function config($) {
  if (settings) return settings;
  const dir = (await $.env.get("CLAUDE_CONFIG_DIR")) ?? `${(await $.env.get("HOME")) ?? ""}/.claude`;
  const raw = await readOr($, `${dir}/claude-kit.json`, "{}");
  let section = {};
  try {
    section = JSON.parse(raw).autoFormat ?? {};
  } catch {
    section = {};
  }
  settings = { format: section.format !== false, commentRules: section.commentRules !== false };
  return settings;
}

async function readOr($, path, fallback) {
  try {
    return await $.fs.read(path);
  } catch {
    return fallback;
  }
}

async function formatFile($, file) {
  const tool = formatterFor(file);
  if (!tool) return null;
  const dir = file.slice(0, file.lastIndexOf("/")) || "/";
  const found = await formatterIn($, dir, tool);
  if (!found) return null;
  const { bin, root } = found;
  const before = await readOr($, file, "");
  const argv = tool === "ruff" ? [bin, "format", "--quiet", file] : [bin, "--write", "--log-level", "warn", file];
  const run = await $.process.run(argv, { cwd: root, timeoutMs: 20000 });
  if (run.exitCode !== 0) return null;
  const after = await readOr($, file, before);
  if (after === before) return null;
  return `auto-format: ${tool} reformatted ${file} after your edit. Re-read it before editing it again.`;
}

async function formatterIn($, dir, tool) {
  const key = `${tool}:${dir}`;
  if (formatters.has(key)) return formatters.get(key);
  let found = null;
  for (let d = dir, depth = 0; d && depth < 20; depth += 1) {
    if (await hasConfig($, d, tool)) {
      const bin = await binary($, d, tool);
      found = bin ? { bin, root: d } : null;
      break;
    }
    if (d === "/") break;
    d = d.slice(0, d.lastIndexOf("/")) || "/";
  }
  formatters.set(key, found);
  return found;
}

async function hasConfig($, d, tool) {
  const names = tool === "ruff" ? RUFF_CONFIGS : PRETTIER_CONFIGS;
  for (const name of names) {
    if (await $.fs.exists(`${d}/${name}`)) return true;
  }
  if (tool === "ruff") return (await readOr($, `${d}/pyproject.toml`, "")).includes("[tool.ruff");
  try {
    return JSON.parse(await readOr($, `${d}/package.json`, "{}")).prettier !== undefined;
  } catch {
    return false;
  }
}

async function binary($, root, tool) {
  const local = tool === "ruff" ? `${root}/.venv/bin/ruff` : `${root}/node_modules/.bin/prettier`;
  if (await $.fs.exists(local)) return local;
  if (tool !== "ruff") return null;
  try {
    const probe = await $.process.run(["ruff", "--version"], { timeoutMs: 5000 });
    return probe.exitCode === 0 ? "ruff" : null;
  } catch {
    return null;
  }
}
