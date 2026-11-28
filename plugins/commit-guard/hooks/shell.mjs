// Shell parsing shared with prod-guard: split a command into segments and words.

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

const PREFIXES = new Set(["sudo", "command", "exec", "env", "nohup", "time", "then", "do", "else", "!", "xargs"]);

/** { cmd, args, env, text } for one segment, or null when it is empty. */
export function parseSegment(segment) {
  const text = segment.trim().replace(/^[({]+\s*/, "").replace(/\s*[)}]+$/, "");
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
      words.shift();
      while (words.length > 0 && /^-/.test(words[0]) && words[0] !== "--") {
        words.shift(); // sudo -E, env -i, ...
      }
      changed = true;
    }
  }
  if (words.length === 0) {
    return Object.keys(env).length > 0 ? { cmd: "", args: [], env, text } : null;
  }
  const cmd = words[0].split("/").pop();
  return { cmd, args: words.slice(1), env, text };
}

export function segments(command) {
  return splitCommand(stripHeredocs(command).replace(/\\\n/g, " "))
    .map(parseSegment)
    .filter((s) => s !== null);
}
