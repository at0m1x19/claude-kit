const HASH = new Set(["py", "sh", "bash", "zsh", "rb", "yaml", "yml", "toml", "r", "pl", "tf", "conf", "cfg", "ini", "dockerfile", "makefile", "mk"]);
const SLASH = new Set(["js", "jsx", "ts", "tsx", "mjs", "cjs", "mts", "cts", "java", "kt", "kts", "swift", "go", "rs", "c", "h", "cc", "cpp", "hpp", "cs", "scala", "php", "dart", "groovy", "gradle", "css", "scss", "less", "vue", "svelte"]);
const PRETTIER = new Set(["js", "jsx", "ts", "tsx", "mjs", "cjs", "mts", "cts", "json", "css", "scss", "less", "html", "md", "yaml", "yml", "vue", "svelte", "graphql"]);

export const MAX_COMMENT = 100;

function ext(path) {
  const base = String(path).split("/").pop().toLowerCase();
  if (base === "dockerfile" || base === "makefile") return base;
  return base.includes(".") ? base.split(".").pop() : "";
}

export function formatterFor(path) {
  const e = ext(path);
  if (e === "py" || e === "pyi") return "ruff";
  if (PRETTIER.has(e)) return "prettier";
  return null;
}

const DIRECTIVE = /^(#!|#\s*-\*-|#\s*(syntax|escape|check)=|#\s*(noqa|type:|pragma|fmt:|pylint:|mypy:|ruff:|isort:|shellcheck|nosec)|\/\/\s*(@ts-|eslint|prettier-ignore|biome-ignore|go:|nolint|#region|#endregion|swiftlint|\/\s*<reference)|\/\*\s*(eslint|global|istanbul|webpack|@vite|prettier-ignore))/i;

function stripMarkers(t) {
  return t.replace(/^(\/\/+|\/\*+|\*+)\s?/, "").replace(/\*+\/$/, "").trim();
}

const TRIPLE = ['"""', "'''"];
const SHELLISH = new Set(["sh", "bash", "zsh", "tf", "rb", "dockerfile", "makefile", "mk"]);
const CONFIGISH = new Set(["yaml", "yml", "toml", "ini", "conf", "cfg"]);

const REGEX_LITERAL = /(^|[=(,;:!&|?{[+\-*%~^<>]|\breturn|\btypeof)\s*\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n[])+\/[dgimsuvy]*/g;

function withoutStrings(t) {
  return t.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""').replace(REGEX_LITERAL, "$1/re/");
}

function unescapedBackticks(t) {
  return (t.replace(/\\./g, "").match(/`/g) ?? []).length;
}

/** Per line: the whole-line comment's text, or null for code, strings and directives. */
function lineComments(lines, style, e) {
  const out = [];
  const closesLater = new Array(lines.length).fill(false);
  for (let i = lines.length - 1, open = false; i >= 0; i -= 1) {
    if (withoutStrings(lines[i]).includes("*/")) open = true;
    if (/\/\*/.test(withoutStrings(lines[i]))) open = false;
    closesLater[i] = open;
  }
  let inBlock = false;
  let inString = null;
  let inTemplate = false;
  let heredoc = null;
  let blockIndent = -1;
  lines.forEach((line, i) => {
    const t = line.trim();
    if (style === "hash") {
      if (heredoc) {
        if (t === heredoc) heredoc = null;
        out.push(null);
        return;
      }
      if (inString) {
        if ((t.split(inString).length - 1) % 2 === 1) inString = null;
        out.push(null);
        return;
      }
      const indent = line.length - line.trimStart().length;
      if (blockIndent >= 0) {
        if (t === "" || indent > blockIndent) {
          out.push(null);
          return;
        }
        blockIndent = -1;
      }
      const commentedConfig = CONFIGISH.has(e) && /^#\s*[\w.-]+\s*[:=]/.test(t);
      const isComment = t.startsWith("#") && !DIRECTIVE.test(t) && !commentedConfig;
      out.push(isComment ? t.replace(/^#+\s?/, "") : null);
      if (isComment) return;
      if (e === "py" || e === "pyi") {
        for (const q of TRIPLE) {
          if ((t.split(q).length - 1) % 2 === 1) inString = q;
        }
      }
      if (SHELLISH.has(e)) {
        const doc = /<<-?\s*['"]?([A-Za-z_]\w*)['"]?/.exec(withoutStrings(t).includes("<<") ? t : "");
        if (doc) heredoc = doc[1];
      }
      if ((e === "yaml" || e === "yml") && /(:|^-)\s*[|>][-+0-9]*\s*$/.test(t)) blockIndent = indent;
      return;
    }
    if (inTemplate) {
      if (unescapedBackticks(t) % 2 === 1) inTemplate = false;
      out.push(null);
      return;
    }
    if (inBlock) {
      if (t.includes("*/")) inBlock = false;
      out.push(DIRECTIVE.test(t) ? null : stripMarkers(t));
      return;
    }
    if (t.startsWith("/*")) {
      inBlock = !t.includes("*/", 2);
      out.push(DIRECTIVE.test(t) ? null : stripMarkers(t));
      return;
    }
    if (t.startsWith("//") || (/^\*(\s|\/|$)/.test(t) && closesLater[i])) {
      out.push(DIRECTIVE.test(t) ? null : stripMarkers(t));
      return;
    }
    const code = withoutStrings(t);
    if (/\/\*(?!.*\*\/)/.test(code)) inBlock = true;
    if (unescapedBackticks(t) % 2 === 1) inTemplate = true;
    out.push(null);
  });
  return out;
}

function trailingComment(line, style) {
  const re = style === "hash" ? /\s#\s+(.+)$/ : /\s\/\/\s+(.+)$/;
  const m = re.exec(line);
  if (!m || DIRECTIVE.test(m[0].trim())) return null;
  const before = line.slice(0, m.index);
  if (((before.match(/"/g) ?? []).length % 2) || ((before.match(/'/g) ?? []).length % 2) || ((before.match(/`/g) ?? []).length % 2)) return null;
  return m[1].trim();
}

const HISTORY = /\b(previously|(we|it|this|that|they) used to|used to be|was changed|changed from|now (uses?|we|it)|instead of the old|old (code|version|behaviou?r|implementation)|originally (was|were|used|written|implemented|added|returned|called)|before this change|we (tried|decided|switched)|switched (from|to)|(moved|copied|extracted|renamed|ported) (here )?from|(was|were) an? \w+( \w+)? before|no longer (used|needed|required|supported|called|works?)|fix(es|ed)? (for|the) (bug|issue)|workaround for (bug|issue)|bug ?#\d+|issue ?#\d+|as of v?\d|added (in|for) (v?\d|pr|the)|removed (in|because)|replaces? the (old|previous))\b/i;
const BANNER = /^[\s\-=#*_~/]{4,}$|^[-=#*_~]{3,}.*[-=#*_~]{3,}$/;
const LICENSE = /copyright|licen[cs]e|spdx/i;

function lineCounts(text) {
  const counts = new Map();
  for (const l of String(text ?? "").split("\n")) counts.set(l.trim(), (counts.get(l.trim()) ?? 0) + 1);
  return counts;
}

/** Comment-rule violations in what an edit adds; [] when there are none. */
export function commentViolations(path, before, after) {
  const e = ext(path);
  const style = HASH.has(e) ? "hash" : SLASH.has(e) ? "slash" : null;
  if (!style) return [];
  const old = lineCounts(before);
  const lines = String(after ?? "").split("\n");
  const added = lines.map((l) => {
    const k = l.trim();
    const n = old.get(k) ?? 0;
    if (n > 0) {
      old.set(k, n - 1);
      return false;
    }
    return true;
  });
  const comments = lineComments(lines, style, e);
  const problems = [];
  let run = [];
  const flush = () => {
    const fresh = run.filter((r) => r.added).length;
    if (fresh >= 2 && fresh > run.length - fresh && !run.some((r) => LICENSE.test(r.text))) {
      problems.push(`a ${run.length}-line comment block (a necessary comment is one short line):\n${run.map((r) => `    ${r.line.trim()}`).join("\n")}`);
    }
    run = [];
  };
  lines.forEach((line, i) => {
    const full = comments[i];
    if (full !== null) run.push({ line, text: full, added: added[i] });
    else flush();
    if (!added[i]) return;
    const text = full ?? trailingComment(line, style);
    if (text === null || text === "") return;
    if (HISTORY.test(text)) problems.push(`a historical/narrative comment (history belongs in the commit message): ${line.trim()}`);
    else if (BANNER.test(text) || BANNER.test(line.trim())) problems.push(`a section banner / decorative comment: ${line.trim()}`);
    else if (text.length > MAX_COMMENT) problems.push(`a comment longer than ${MAX_COMMENT} characters: ${line.trim()}`);
  });
  flush();
  return problems;
}

export const COMMENT_RULE = [
  "Comment discipline (from the user's auto-format mod, enforced on every Edit and Write):",
  "- Comments are the exception. Add one only when the code cannot be made clear on its own and a reader would otherwise be misled or stuck, typically to say why, never what.",
  "- A necessary comment is one short line. No multi-line comment blocks or walls of explanation.",
  "- No historical or narrative comments: not what the code used to do, why it changed, which bug it fixes, what was tried or rejected. That goes in the commit message or PR.",
  "- No comments that restate the code, no section banners or decorative comments. This applies to config files, test fixtures, CI yaml and build scripts too.",
].join("\n");
