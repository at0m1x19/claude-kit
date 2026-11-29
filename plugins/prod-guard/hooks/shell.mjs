// Shared by prod-guard, commit-guard and secrets-guard: keep the three copies identical.

const MAX_DEPTH = 4;

function startsComment(s, i) {
  if (s[i] !== "#" || !/[\s;&|(]/.test(s[i - 1] ?? " ")) return false;
  let depth = 0;
  for (let k = s.lastIndexOf("\n", i - 1) + 1; k < i; k += 1) {
    if (s[k] === "$" && s[k + 1] === "{") {
      depth += 1;
      k += 1;
    } else if (s[k] === "}" && depth > 0) {
      depth -= 1;
    }
  }
  return depth === 0;
}
/** Heredocs outside quotes become `<<heredocN` with bodies[N]; one with no terminator stays text. */
export function extractHeredocs(command) {
  const s = String(command ?? "");
  const bodies = [];
  const expanding = [];
  const openers = [];
  let out = "";
  let quote = null;
  let arith = 0;
  let pending = [];
  let i = 0;
  const settle = () => {
    let pos = i + 1;
    for (const p of pending) {
      const rest = s.slice(pos).split("\n");
      const end = rest.findIndex((line) => line.trim() === p.tag);
      if (end === -1) continue;
      p.index = bodies.length;
      if (!p.quoted) expanding.push(p.index);
      bodies.push(rest.slice(0, end).join("\n"));
      pos += rest.slice(0, end + 1).join("\n").length + 1;
    }
    pending = [];
    out += "\n";
    i = pos;
  };
  while (i < s.length) {
    const c = s[i];
    if (quote) {
      if (c === "\\" && quote !== "'" && i + 1 < s.length) {
        out += c + s[i + 1];
        i += 2;
        continue;
      }
      if (c === (quote === "$'" ? "'" : quote)) quote = null;
      out += c;
      i += 1;
      continue;
    }
    if (c === "\\" && i + 1 < s.length) {
      out += c + s[i + 1];
      i += 2;
      continue;
    }
    if (startsComment(s, i)) {
      const nl = s.indexOf("\n", i);
      const end = nl === -1 ? s.length : nl;
      out += s.slice(i, end).replace(/\\+$/, "");
      i = end;
      continue;
    }
    if (s.startsWith("$((", i) || (s.startsWith("((", i) && /[\s;&|]/.test(s[i - 1] ?? " "))) {
      const open = s[i] === "$" ? "$((" : "((";
      arith += 1;
      out += open;
      i += open.length;
      continue;
    }
    if (arith > 0) {
      if (s.startsWith("))", i)) arith -= 1;
      out += c;
      i += 1;
      continue;
    }
    if (c === "$" && s[i + 1] === "'") {
      quote = "$'";
      out += "$'";
      i += 2;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      out += c;
      i += 1;
      continue;
    }
    if (c === "<" && s[i + 1] === "<" && s[i + 2] !== "<" && s[i - 1] !== "<" && !/^\s*let\s/.test(s.slice(s.lastIndexOf("\n", i - 1) + 1, i))) {
      const m = /^<<(-?)\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\2/.exec(s.slice(i));
      if (m) {
        const p = { tag: m[3], text: m[0], index: -1, quoted: m[2] !== "" };
        pending.push(p);
        openers.push(p);
        out += `\u0000${openers.length - 1}\u0000`;
        i += m[0].length;
        continue;
      }
    }
    if (c === "\n" && pending.length > 0) {
      settle();
      continue;
    }
    out += c;
    i += 1;
  }
  const flat = out.replace(/\u0000(\d+)\u0000/g, (m, k) => {
    const p = openers[Number(k)];
    return p.index === -1 ? p.text : `<<heredoc${p.index}`;
  });
  return { flat, bodies, expanding };
}

/** The command without heredoc bodies, so their text is not read as commands. */
export function stripHeredocs(command) {
  return extractHeredocs(command).flat;
}

/** Splits one shell segment into words, honouring quotes. */
export function tokenize(text) {
  const words = [];
  let cur = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (/\s/.test(c)) {
      if (cur !== null) words.push(cur);
      cur = null;
      continue;
    }
    cur ??= "";
    if ((c === "$" || ((c === "<" || c === ">") && cur === "")) && text[i + 1] === "(") {
      const end = closingParen(text, i + 2);
      cur += text.slice(i, end + 1);
      i = end;
    } else if (c === "`" && text.indexOf("`", i + 1) !== -1) {
      const end = text.indexOf("`", i + 1);
      cur += text.slice(i, end + 1);
      i = end;
    } else if (c === "$" && text[i + 1] === "'") {
      for (i += 2; i < text.length && text[i] !== "'"; i += 1) {
        if (text[i] === "\\" && i + 1 < text.length) i += 1;
        cur += text[i];
      }
    } else if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end === -1 ? text.length : end;
      cur += text.slice(i + 1, stop);
      i = stop;
    } else if (c === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
        if (text[i] === "$" && text[i + 1] === "(") {
          const end = closingParen(text, i + 2);
          cur += text.slice(i, end + 1);
          i = end;
          continue;
        }
        if (text[i] === "\\" && i + 1 < text.length) i += 1;
        cur += text[i];
      }
    } else if (c === "\\" && i + 1 < text.length) {
      i += 1;
      cur += text[i];
    } else {
      cur += c;
    }
  }
  if (cur !== null) words.push(cur);
  return words;
}

/** { text, sep } parts split outside quotes; sep is the operator that follows the part. */
export function splitParts(command) {
  const parts = [];
  let cur = "";
  let quote = null;
  const push = (sep) => {
    parts.push({ text: cur, sep });
    cur = "";
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (c === "$" && command[i + 1] === "(" && quote !== "'" && quote !== "$'") {
      const end = closingParen(command, i + 2);
      cur += command.slice(i, end + 1);
      i = end;
      continue;
    }
    if (quote) {
      cur += c;
      if (c === "\\" && (quote === '"' || quote === "$'") && i + 1 < command.length) {
        i += 1;
        cur += command[i];
      } else if (c === quote.slice(-1)) {
        quote = null;
      }
      continue;
    }
    if (c === "\\" && i + 1 < command.length) {
      i += 1;
      cur += c + command[i];
      continue;
    }
    if (startsComment(command, i)) {
      const nl = command.indexOf("\n", i);
      i = (nl === -1 ? command.length : nl) - 1;
      continue;
    }
    if (c === "`" && command.indexOf("`", i + 1) !== -1) {
      const end = command.indexOf("`", i + 1);
      cur += command.slice(i, end + 1);
      i = end;
      continue;
    }
    if (c === "$" && command[i + 1] === "'") {
      quote = "$'";
      cur += "$'";
      i += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === "&&" || two === "||" || two === ";;") {
      i += 1;
      push(two);
      continue;
    }
    if (c === "|" && command[i + 1] === "&") {
      i += 1;
      push("|");
      continue;
    }
    if (c === ";" || c === "\n" || c === "|" || (c === "&" && !/[<>]$/.test(cur) && command[i + 1] !== ">")) {
      push(c);
      continue;
    }
    cur += c;
  }
  push("");
  return parts;
}

/** Splits a command on && || ; | & and newlines that are outside quotes. */
export function splitCommand(command) {
  return splitParts(command).map((p) => p.text);
}

function terminatorAfter(s, pos, tag) {
  let at = pos;
  while (at <= s.length) {
    const nl = s.indexOf("\n", at);
    const line = s.slice(at, nl === -1 ? s.length : nl);
    if (line.trim() === tag) return nl === -1 ? s.length : nl + 1;
    if (nl === -1) return -1;
    at = nl + 1;
  }
  return -1;
}

function closingParen(s, from) {
  let depth = 1;
  let quote = null;
  let tags = [];
  let cases = 0;
  for (let j = from; j < s.length; j += 1) {
    const c = s[j];
    if (quote) {
      if (c === "\\" && quote !== "'") j += 1;
      else if (c === "'" && quote === "$'") quote = null;
      else if (c === quote) quote = null;
      continue;
    }
    if (c === "\\") {
      j += 1;
      continue;
    }
    if (c === "$" && s[j + 1] === "'") {
      quote = "$'";
      j += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "#" && /[\s;(]/.test(s[j - 1] ?? " ")) {
      const nl = s.indexOf("\n", j);
      j = (nl === -1 ? s.length : nl) - 1;
      continue;
    }
    const word = /^[a-z]+/.exec(s.slice(j, j + 5))?.[0];
    if (word && /[\s;(]/.test(s[j - 1] ?? " ") && /^(case|esac)$/.test(word) && /[\s;)]|$/.test(s[j + word.length] ?? "")) {
      cases += word === "case" ? 1 : -1;
      j += word.length - 1;
      continue;
    }
    if (c === "<" && s[j + 1] === "<" && s[j + 2] !== "<") {
      const m = /^<<-?\s*(['"]?)([A-Za-z_]\w*)\1/.exec(s.slice(j));
      if (m) {
        tags.push(m[2]);
        j += m[0].length - 1;
        continue;
      }
    }
    if (c === "\n" && tags.length > 0) {
      let pos = j + 1;
      for (const tag of tags) {
        const end = terminatorAfter(s, pos, tag);
        if (end === -1) break;
        pos = end;
      }
      tags = [];
      j = pos - 1;
      continue;
    }
    if (cases > 0 && (c === ")" || c === "(")) continue;
    if (c === "(") depth += 1;
    else if (c === ")" && (depth -= 1) === 0) return j;
  }
  return s.length;
}

/** Bodies of $(...), `...`, <(...) and >(...) outside single quotes. */
export function substitutions(command, comments = true) {
  const found = [];
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (c === "\\" && quote !== "'") {
      i += 1;
      continue;
    }
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (c === "'" && quote === null) {
      quote = "'";
      continue;
    }
    if (comments && c === "#" && quote === null && startsComment(command, i)) {
      const nl = command.indexOf("\n", i);
      i = (nl === -1 ? command.length : nl) - 1;
      continue;
    }
    if (c === '"') quote = quote === '"' ? null : '"';
    if ((c === "$" || ((c === "<" || c === ">") && quote === null)) && command[i + 1] === "(" && command[i + 2] !== "(") {
      const end = closingParen(command, i + 2);
      found.push(command.slice(i + 2, end));
      i = end;
    } else if (c === "`") {
      const end = command.indexOf("`", i + 1);
      if (end === -1) break;
      found.push(command.slice(i + 1, end));
      i = end;
    }
  }
  return found;
}

const PREFIXES = new Set(["command", "builtin", "nohup", "time", "then", "do", "else", "elif", "if", "while", "until", "!",
  "chronic", "unbuffer", "caffeinate", "stdbuf", "ionice", "doas", "sudo", "env", "nice", "xargs", "exec", "timeout", "gtimeout",
  "watch", "strace", "ltrace", "parallel", "flock", "setsid", "taskset", "chrt", "nocorrect", "noglob", "ssh-agent", "coproc"]);
const RUNNER_VALUE_FLAGS = new Set(["--with", "--with-requirements", "--python", "-p", "--project", "--directory", "--env-file", "--extra",
  "--group", "--package", "--index", "--from", "-d", "--duration", "-r", "--region", "-t", "--mfa-token", "-C", "--cd", "--config", "-c",
  "--project-dir", "--token"]);
const RUNNERS = new Set(["uv run", "poetry run", "pdm run", "hatch run", "rye run", "pipenv run", "bundle exec", "pnpm exec", "yarn exec",
  "npm exec", "mise exec", "rtx exec", "doppler run", "aws-vault exec", "direnv exec", "op run"]);
const VALUE_FLAGS = {
  sudo: "ughpCUrtDT",
  doas: "uC",
  env: "uCS",
  nice: "n",
  ionice: "cnp",
  caffeinate: "wt",
  stdbuf: "ioe",
  xargs: "nIiPLldEesaJ",
  exec: "a",
  timeout: "sk",
  gtimeout: "sk",
  watch: "nd",
  strace: "oepsuIEXbP",
  ltrace: "oepsuIE",
  flock: "wEc",
};
const LONG_VALUE_FLAGS = new Set(["--user", "--group", "--host", "--prompt", "--unset", "--chdir", "--adjustment", "--class", "--classdata",
  "--max-args", "--replace", "--max-procs", "--delimiter", "--arg-file", "--signal", "--kill-after", "--interval", "--split-string"]);
const TAKES_POSITIONAL = new Set(["timeout", "gtimeout", "flock", "taskset", "chrt"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish", "busybox"]);
const FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);
const GROUPING = /^(\s*(\((?!\))|\{(?=\s|$)|function\s+[A-Za-z_][\w-]*(\s*\(\))?|[A-Za-z_][\w-]*\s*\(\)|case\s+.+?\s+in(?=\s|$)|\(?[^\s()|;&]+(\|[^\s()|;&]+)*\)(?=\s)))+\s*/;

function takesValue(prefix, flag) {
  if (flag.startsWith("--")) return LONG_VALUE_FLAGS.has(flag.split("=")[0]) && !flag.includes("=");
  const letters = VALUE_FLAGS[prefix] ?? "";
  return flag.length >= 2 && letters.includes(flag[flag.length - 1]);
}

/** Drops one wrapper such as `sudo -u x` or `op run --` from the front of words. */
function dropWrapper(words) {
  if ((words[0] ?? "").includes("/")) {
    const base = words[0].split("/").pop();
    if (PREFIXES.has(base) || ["op", "script", "arch", "uv", "poetry", "pdm", "hatch", "rye", "pipenv", "bundle", "mise", "doppler", "aws-vault", "direnv"].includes(base)) {
      words[0] = base;
    }
  }
  const first = words[0];
  const pair = `${first} ${words[1]}`;
  if (RUNNERS.has(pair)) {
    const dd = words.indexOf("--");
    if (dd !== -1 && ["op run", "mise exec", "rtx exec", "doppler run", "aws-vault exec"].includes(pair)) {
      words.splice(0, dd + 1);
      return true;
    }
    words.splice(0, pair === "direnv exec" ? 3 : 2);
    while (words.length > 0 && /^-/.test(words[0]) && words[0] !== "--") {
      const flag = words.shift();
      if (RUNNER_VALUE_FLAGS.has(flag)) words.shift();
    }
    if (words[0] === "--") words.shift();
    if (pair === "aws-vault exec") words.shift();
    if (pair === "mise exec" || pair === "rtx exec") while (words.length > 1 && /@/.test(words[0])) words.shift();
    return true;
  }
  if (first === "arch") {
    words.shift();
    while (words.length > 0 && /^-/.test(words[0])) words.shift();
    return true;
  }
  if (first === "script") {
    words.shift();
    while (words.length > 0 && /^-/.test(words[0])) {
      const flag = words.shift();
      if (/^-[a-zA-Z]*c$/.test(flag) || flag === "--command") {
        const inner = words.shift() ?? "";
        words.splice(0, words.length, ...tokenize(inner));
        return true;
      }
      if (/^-[FtT]$/.test(flag)) words.shift();
    }
    words.shift();
    return true;
  }
  if (!PREFIXES.has(first)) return false;
  const prefix = words.shift();
  while (words.length > 0 && /^-/.test(words[0]) && words[0] !== "--") {
    const flag = words.shift();
    if (prefix === "env" && (flag === "-S" || flag === "--split-string")) {
      words.unshift(...tokenize(words.shift() ?? ""));
      return true;
    }
    if (takesValue(prefix, flag)) words.shift();
  }
  if (words[0] === "--") words.shift();
  if (TAKES_POSITIONAL.has(prefix)) words.shift();
  return true;
}

/** { cmd, args, env, text } for one segment, or null when it is empty. */
export function parseSegment(segment) {
  let text = segment.trim().replace(GROUPING, "").replace(/(^|\s)\}+$/, "").trim();
  while (/\)$/.test(text) && (text.match(/\)/g) ?? []).length > (text.match(/\(/g) ?? []).length) text = text.slice(0, -1).trimEnd();
  const words = tokenize(text);
  const env = {};
  const inputs = [];
  const glued = /^([\w./-]+)<<<(.+)$/s.exec(words[0] ?? "");
  if (glued) words.splice(0, 1, glued[1], "<<<", glued[2]);
  let changed = true;
  while (changed && words.length > 0) {
    changed = false;
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(words[0]);
    if (/^[0-9]*(>>?|<|&>|<<<)$/.test(words[0]) && words.length > 1) {
      words.splice(0, 2);
      changed = true;
    } else if (/^[0-9]*(>>?|<|&>|<<<)\S/.test(words[0])) {
      words.shift();
      changed = true;
    } else if (/^[({]/.test(words[0]) && words[0].length > 1) {
      words[0] = words[0].replace(/^[({]+/, "");
      const last = words.length - 1;
      words[last] = words[last].replace(/[)}]+$/, "");
      if (words[last] === "") words.pop();
      changed = true;
    } else if (assign) {
      env[assign[1]] = assign[2];
      words.shift();
      changed = true;
    } else {
      if ((words[0] ?? "").split("/").pop() === "aws-vault" && words[1] === "exec") {
        const profile = words.slice(2).find((w, k, rest) => !w.startsWith("-") && !/^(-d|--duration|-r|--region|-t|--mfa-token|-j)$/.test(rest[k - 1] ?? ""));
        if (profile) env.AWS_PROFILE = profile;
      }
      const kept = [...words];
      if (words[0] === "xargs") {
        const a = words.findIndex((w, k) => k > 0 && (w === "-a" || w === "--arg-file"));
        if (a !== -1 && words[a + 1]) inputs.push(words[a + 1]);
        const attached = words.find((w) => /^(-a\S|--arg-file=)/.test(w));
        if (attached) inputs.push(attached.replace(/^(-a|--arg-file=)/, ""));
      }
      if (dropWrapper(words)) {
        if (words.every((w, k) => /^[0-9]*[<>&]/.test(w) || /^[0-9]*[<>]+&?$/.test(words[k - 1] ?? ""))) {
          words.splice(0, words.length, ...kept);
          break;
        }
        changed = true;
      }
    }
  }
  if (["esac", "fi", "done"].includes(words[0])) return { cmd: "", args: words.slice(1), env, text, inputs };
  if (words.length === 0) {
    return Object.keys(env).length > 0 || inputs.length > 0 ? { cmd: "", args: [], env, text, inputs } : null;
  }
  const which = /^\$\((?:which|command\s+-v|type\s+-p)\s+([\w./-]+)\)$/.exec(words[0]);
  const cmd = (which ? which[1] : words[0]).split("/").pop();
  return { cmd, args: words.slice(1), env, text, inputs };
}

/** Git's subcommand and its arguments, past global options such as -C, -c, --git-dir. */
export function gitSubcommand(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    const a = args[i];
    i += /^(-C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env|--exec-path|--list-cmds|--attr-source)$/.test(a) ? 2 : 1;
  }
  return { sub: args[i], rest: args.slice(i + 1), pre: args.slice(0, i) };
}

function shellReadsStdin(seg) {
  if (!SHELLS.has(seg.cmd)) return false;
  if (seg.cmd === "busybox" && !SHELLS.has(seg.args[0])) return false;
  const args = seg.cmd === "busybox" ? seg.args.slice(1) : seg.args;
  if (args.some((a) => /^-[a-z]*c[a-z]*$/.test(a))) return false;
  const hs = args.indexOf("<<<");
  return args.every((a, i) => a.startsWith("-") || /^<<heredoc\d+$/.test(a) || a === "<<<" || i === hs + 1
    || /^[0-9]*[<>]/.test(a) || /^[0-9]*[<>]+$/.test(args[i - 1] ?? ""));
}

function unescape(text) {
  return text.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
}

function piped(prev, bodies) {
  if (prev.cmd === "echo") return [unescape(prev.args.filter((a) => !/^-[neE]+$/.test(a)).join(" "))];
  if (prev.cmd === "printf") {
    const [format = "", ...rest] = prev.args;
    return [unescape(/%[sb]/.test(format) ? rest.join("\n") : format)];
  }
  const doc = prev.args.map((a) => /^<<heredoc(\d+)$/.exec(a)).find(Boolean);
  if (doc) return [bodies[Number(doc[1])] ?? ""];
  const hs = prev.args.indexOf("<<<");
  if (hs !== -1 && prev.args[hs + 1] !== undefined) return [prev.args[hs + 1]];
  return [];
}

/** Commands a segment runs on its behalf: shell -c, shell stdin, eval, su -c, trap, find -exec. */
function nested(seg, bodies) {
  if (/\s/.test(seg.cmd)) return [[seg.cmd, ...seg.args].join(" ")];
  if (SHELLS.has(seg.cmd)) {
    const c = seg.args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
    if (c !== -1) {
      const script = seg.args.slice(c + 1).find((a) => a !== "--");
      return script !== undefined ? [script] : [];
    }
    if (!shellReadsStdin(seg)) return [];
    const out = [];
    for (const a of seg.args) {
      const doc = /^<<heredoc(\d+)$/.exec(a);
      if (doc) out.push(bodies[Number(doc[1])] ?? "");
    }
    const hs = seg.args.indexOf("<<<");
    if (hs !== -1 && seg.args[hs + 1] !== undefined) out.push(seg.args[hs + 1]);
    for (const a of seg.args) {
      if (!a.startsWith("<(")) continue;
      const feeder = segments(a.slice(2, -1)).at(-1);
      if (feeder) out.push(...piped(feeder, bodies));
    }
    return out;
  }
  if (seg.cmd === "su" || seg.cmd === "runuser") {
    const c = seg.args.findIndex((a) => a === "-c" || a === "--command");
    return c !== -1 && seg.args[c + 1] !== undefined ? [seg.args[c + 1]] : [];
  }
  if (seg.cmd === "eval") return [seg.args.join(" ")];
  if (seg.cmd === "trap" && seg.args[0] && !seg.args[0].startsWith("-")) return [seg.args[0]];
  if (seg.cmd === "find") {
    const names = seg.args.filter((a, i) => /^-(i?name|i?path)$/.test(seg.args[i - 1] ?? ""));
    const firstTest = seg.args.findIndex((a) => a.startsWith("-") || a === "!" || a === "(");
    const roots = firstTest === -1 ? seg.args : seg.args.slice(0, firstTest);
    const plain = !seg.args.some((a) => /^(!|-not|-o|-or|-prune|-a|-and|\(|\))$/.test(a));
    const local = roots.length > 0 && roots.every((r) => !/^(\/|~|\$|\.\.)/.test(r));
    const found = names.length === 1 && plain && local ? `**/${names[0]}` : "{}";
    const out = [];
    seg.args.forEach((a, i) => {
      if (!FIND_EXEC.has(a)) return;
      const rest = seg.args.slice(i + 1);
      const end = rest.findIndex((w) => w === ";" || w === "+");
      const words = (end === -1 ? rest : rest.slice(0, end)).map((w) => (w === "{}" ? found : w));
      out.push(words.map((w) => (/[\s'"]/.test(w) ? `'${w}'` : w)).join(" "));
    });
    return out;
  }
  return [];
}

export function segments(command, depth = 0) {
  const { flat: noDocs, bodies, expanding } = extractHeredocs(String(command ?? ""));
  const flat = noDocs.replace(/\\\n/g, "");
  const inDocs = expanding.flatMap((k) => substitutions(bodies[k] ?? "", false));
  const out = depth < MAX_DEPTH ? [...substitutions(flat), ...inDocs].flatMap((s) => segments(s, depth + 1)) : [];
  let prev = null;
  for (const part of splitParts(flat)) {
    const seg = parseSegment(part.text);
    if (seg) {
      out.push(seg);
      if (depth < MAX_DEPTH) {
        const more = nested(seg, bodies);
        if (prev && shellReadsStdin(seg)) more.push(...piped(prev, bodies));
        for (const n of more) out.push(...segments(n, depth + 1));
      }
    }
    prev = part.sep === "|" ? seg : null;
  }
  return out;
}

export const HTTP_CLIENTS = new Set(["curl", "wget", "http", "https", "xh", "xhs", "httpie"]);
const CURL_VALUE = "XdFTHoueAbcKrwmyYzEDQ";
const LONG_HTTP_VALUE = /^--(request|data|data-\w+|form|form-string|json|upload-file|config|header|output|user|post-data|post-file|body-data|body-file|method|url|cookie|referer|user-agent)$/;

/** An HTTP client call: whether it writes (non-GET or a body) and which local files it sends. */
export function httpRequest(seg) {
  const a = seg.args;
  let writes = false;
  const files = [];
  const value = (flag, v) => {
    if (v === undefined) return;
    if (/^(-X|--request|--method)$/.test(flag)) {
      if (!/^(GET|HEAD|OPTIONS)$/i.test(v)) writes = true;
    } else if (/^(-d|-F|--data|--data-\w+|--form|--form-string|--json|--post-data|--body-data)$/.test(flag)) {
      writes = true;
      const at = (flag === "--data-urlencode" ? /^[^=]*@(.+)$/ : /(?:^|=)@([^;,]+)/).exec(v);
      if (at && at[1] !== "-") files.push(at[1]);
    } else if (/^(-T|--upload-file|--post-file|--body-file)$/.test(flag)) {
      writes = true;
      files.push(v);
    } else if (/^(-K|--config)$/.test(flag)) {
      files.push(v);
    }
  };
  const httpie = seg.cmd === "http" || seg.cmd === "https" || seg.cmd === "xh" || seg.cmd === "xhs" || seg.cmd === "httpie";
  let positional = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    if (x.startsWith("--")) {
      const eq = x.indexOf("=");
      if (eq !== -1) value(x.slice(0, eq), x.slice(eq + 1));
      else if (LONG_HTTP_VALUE.test(x)) value(x, a[(i += 1)]);
      else if (httpie && (x === "--form" || x === "--multipart")) writes = true;
    } else if (/^-[A-Za-z]/.test(x) && !httpie) {
      for (let j = 1; j < x.length; j += 1) {
        if (seg.cmd === "curl" && CURL_VALUE.includes(x[j])) {
          value(`-${x[j]}`, x.slice(j + 1) || a[(i += 1)]);
          break;
        }
      }
    } else if (/^-[A-Za-z]/.test(x)) {
      if (/^-[a-z]*f/.test(x)) writes = true;
    } else if (httpie) {
      positional += 1;
      if (positional === 1 && /^(POST|PUT|PATCH|DELETE)$/i.test(x)) writes = true;
      const item = /^[^=:@\s]+(:=@|=@|@|:=|=)(.*)$/.exec(x);
      if (item && !/^[a-z]+:\/\//i.test(x) && !x.includes("==")) {
        writes = true;
        if (item[1].endsWith("@")) files.push(item[2]);
      }
    }
  }
  return { writes, files };
}
