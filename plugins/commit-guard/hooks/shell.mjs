// Shell parsing shared by prod-guard, commit-guard and secrets-guard; keep the three copies identical.

/** Drops heredoc bodies, so text inside `cat <<EOF ... EOF` is not read as commands. */
export function stripHeredocs(command) {
  return command.replace(/<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$)/g, "<<heredoc");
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
    if (c === "'") {
      const end = text.indexOf("'", i + 1);
      const stop = end === -1 ? text.length : end;
      cur += text.slice(i + 1, stop);
      i = stop;
    } else if (c === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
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

/** Splits a command on && || ; | & and newlines that are outside quotes. */
export function splitCommand(command) {
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (quote) {
      cur += c;
      if (c === "\\" && quote === '"' && i + 1 < command.length) {
        i += 1;
        cur += command[i];
      } else if (c === quote) {
        quote = null;
      }
      continue;
    }
    if (c === "\\" && i + 1 < command.length) {
      i += 1;
      cur += c + command[i];
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      cur += c;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      parts.push(cur);
      cur = "";
      i += 1;
      continue;
    }
    if (c === ";" || c === "\n" || c === "|" || (c === "&" && !/[<>]$/.test(cur) && command[i + 1] !== ">")) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  parts.push(cur);
  return parts;
}

/** Bodies of $(...) and `...` outside single quotes, run before the command that holds them. */
export function substitutions(command) {
  const found = [];
  let single = false;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (c === "\\" && !single) {
      i += 1;
      continue;
    }
    if (c === "'") single = !single;
    if (single) continue;
    if (c === "$" && command[i + 1] === "(" && command[i + 2] !== "(") {
      let depth = 1;
      let j = i + 2;
      for (; j < command.length && depth > 0; j += 1) {
        if (command[j] === "(") depth += 1;
        else if (command[j] === ")") depth -= 1;
      }
      found.push(command.slice(i + 2, j - 1));
      i = j - 1;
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
  "chronic", "unbuffer", "caffeinate", "stdbuf", "ionice", "doas", "sudo", "env", "nice", "xargs", "exec", "timeout", "gtimeout", "watch"]);
const VALUE_FLAGS = {
  sudo: new Set(["-u", "-g", "-h", "-p", "-C", "-U", "-r", "-t", "-D", "-T", "--user", "--group", "--host", "--prompt"]),
  doas: new Set(["-u", "-C"]),
  env: new Set(["-u", "-C", "-S", "--unset", "--chdir"]),
  nice: new Set(["-n", "--adjustment"]),
  ionice: new Set(["-c", "-n", "-p", "--class", "--classdata"]),
  caffeinate: new Set(["-w", "-t"]),
  stdbuf: new Set(["-i", "-o", "-e"]),
  xargs: new Set(["-n", "-I", "-i", "-P", "-L", "-l", "-d", "-E", "-e", "-s", "-a", "--max-args", "--replace", "--max-procs", "--delimiter", "--arg-file"]),
  exec: new Set(["-a"]),
  timeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
  gtimeout: new Set(["-s", "-k", "--signal", "--kill-after"]),
  watch: new Set(["-n", "-d", "--interval"]),
};
const TAKES_POSITIONAL = new Set(["timeout", "gtimeout"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "fish"]);
const FIND_EXEC = new Set(["-exec", "-execdir", "-ok", "-okdir"]);

/** { cmd, args, env, text } for one segment, or null when it is empty. */
export function parseSegment(segment) {
  let text = segment.trim().replace(/^(\s*(\((?!\))|\{(?=\s|$)|function\s+[A-Za-z_][\w-]*(\s*\(\))?|[A-Za-z_][\w-]*\s*\(\)))+\s*/, "").replace(/(^|\s)\}+$/, "").trim();
  while (/\)$/.test(text) && (text.match(/\)/g) ?? []).length > (text.match(/\(/g) ?? []).length) text = text.slice(0, -1).trimEnd();
  const words = tokenize(text);
  const env = {};
  let changed = true;
  while (changed && words.length > 0) {
    changed = false;
    const assign = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(words[0]);
    if (assign) {
      env[assign[1]] = assign[2];
      words.shift();
      changed = true;
    } else if (PREFIXES.has(words[0])) {
      const prefix = words.shift();
      const valued = VALUE_FLAGS[prefix] ?? new Set();
      while (words.length > 0 && /^-/.test(words[0]) && words[0] !== "--") {
        const flag = words.shift();
        if (valued.has(flag)) words.shift();
      }
      if (words[0] === "--") words.shift();
      if (TAKES_POSITIONAL.has(prefix)) words.shift();
      changed = true;
    }
  }
  if (words.length === 0) {
    return Object.keys(env).length > 0 ? { cmd: "", args: [], env, text } : null;
  }
  const cmd = words[0].split("/").pop();
  return { cmd, args: words.slice(1), env, text };
}

/** Commands a segment runs on its behalf: `bash -c "..."`, `eval ...`, `find -exec ... ;`. */
function nested(seg) {
  if (SHELLS.has(seg.cmd)) {
    const c = seg.args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
    return c !== -1 && seg.args[c + 1] !== undefined ? [seg.args[c + 1]] : [];
  }
  if (seg.cmd === "eval") return [seg.args.join(" ")];
  if (seg.cmd === "find") {
    const out = [];
    seg.args.forEach((a, i) => {
      if (!FIND_EXEC.has(a)) return;
      const rest = seg.args.slice(i + 1);
      const end = rest.findIndex((w) => w === ";" || w === "+");
      out.push((end === -1 ? rest : rest.slice(0, end)).map((w) => (/[\s'"]/.test(w) ? `'${w}'` : w)).join(" "));
    });
    return out;
  }
  return [];
}

export function segments(command, depth = 0) {
  const flat = stripHeredocs(String(command ?? "")).replace(/\\\n/g, " ");
  const inner = depth < 4 ? substitutions(flat).flatMap((s) => segments(s, depth + 1)) : [];
  const own = splitCommand(flat).map(parseSegment).filter((s) => s !== null);
  const runs = depth < 4 ? own.flatMap((s) => [s, ...nested(s).flatMap((n) => segments(n, depth + 1))]) : own;
  return [...inner, ...runs];
}
