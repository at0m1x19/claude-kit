import { gitSubcommand, HTTP_CLIENTS, httpRequest, segments } from "./shell.mjs";

const TEMPLATE_SUFFIX = /\.(example|sample|template|dist|defaults?)$/i;
const SECRET_NAMES = new Set([
  ".netrc", ".pgpass", ".git-credentials", ".pypirc", "credentials.json", "credentials", ".envrc", ".vault-token",
  ".htpasswd", ".boto", ".s3cfg", ".dockercfg", "application_default_credentials.json", ".npmrc", ".credentials.json",
  "credentials.tfrc.json", ".zsh_history", ".bash_history", "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
]);
const SSH_PUBLIC = new Set(["known_hosts", "known_hosts.old", "config", "authorized_keys"]);
const HOME_SECRETS = [/\/\.aws\/credentials$/, /\/\.config\/gh\/hosts\.yml$/, /\/\.docker\/config\.json$/, /\/\.kube\/config$/,
  /\/\.config\/gcloud\/.*\.json$/];
const SECRET_STEM = /^(\.env|\.envrc|id_(rsa|dsa|ecdsa|ed25519)|credentials|secrets?(\.|$)|\.netrc|\.pgpass|service[-_]?account|client_secret|\.vault-token)/i;
const SECRET_KEY_EXT = /\.(pem|key|p12|pfx|jks|keystore|tfvars|tfstate)$/i;
const SECRET_DIR = /(^|\/)\.(ssh|aws|kube|gnupg)\/$/;
const PUBLIC_PEM = /(cert|^ca[._-]|^ca$|chain|bundle|crt|pub)/i;

const MAX_EXPANSIONS = 64;

function expandBraces(p) {
  if (p.length > 300 || /[\s"':]/.test(p)) return [p];
  let out = [p];
  for (let round = 0; round < 6; round += 1) {
    const next = [];
    let grew = false;
    for (const one of out) {
      const m = /\{([^{}]*,[^{}]*)\}/.exec(one);
      if (!m) {
        next.push(one);
        continue;
      }
      grew = true;
      for (const alt of m[1].split(",")) next.push(one.slice(0, m.index) + alt + one.slice(m.index + m[0].length));
    }
    out = next.slice(0, MAX_EXPANSIONS);
    if (!grew) break;
  }
  return out;
}

function plainSecretPath(p, home) {
  const lower = p.toLowerCase();
  const base = lower.split("/").pop();
  if (TEMPLATE_SUFFIX.test(base) || base.endsWith(".pub")) return false;
  if (/^\.env(\..+)?$/.test(base) || /\.env$/.test(base)) return true;
  if (/\.(key|p12|pfx|jks|keystore|tfstate|tfstate\.backup|tfvars|tfvars\.json)$/.test(base)) return true;
  if (base.endsWith(".pem") && !PUBLIC_PEM.test(base)) return true;
  if (/^secrets?\.(ya?ml|json|toml|env|ini)$/.test(base)) return true;
  if (/^(service[-_]?account.*|client_secret.*)\.json$/.test(base)) return true;
  if (SECRET_NAMES.has(base) || /^id_(rsa|dsa|ecdsa|ed25519)(_\w+)?$/.test(base)) return true;
  if (/(^|\/)\.ssh\//.test(lower) && !SSH_PUBLIC.has(base)) return true;
  const absolute = home && p.startsWith(`${home}/`) ? lower : null;
  return absolute !== null && HOME_SECRETS.some((re) => re.test(absolute));
}

/** True for a path likely to hold credentials; a glob counts when it names a secret. */
export function isSecretPath(path, home = "") {
  let p = String(path ?? "").trim();
  if (!p || p.startsWith("!")) return false;
  if (home) p = p.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  const raw = [...p.matchAll(/\{([^{}]*)\}/g)].flatMap((g) => {
    const dir = p.slice(0, g.index).replace(/[^/]*$/, "");
    return g[1].split(",").map((alt) => `${dir.replace(/[{}]/g, "")}${alt}`);
  });
  return [...expandBraces(p), ...raw].some((one) => {
    if (!/[*?[]/.test(one)) return plainSecretPath(one, home);
    const cut = one.lastIndexOf("/");
    const dir = cut === -1 ? "" : one.slice(0, cut + 1);
    const base = one.slice(cut + 1);
    if (/[*?[]/.test(dir)) return /\.(ssh|aws|kube|gnupg)\//.test(dir);
    if (SECRET_DIR.test(dir)) return !base.endsWith(".pub") && !SSH_PUBLIC.has(base);
    const literal = base.replace(/\[[^\]]*\]|[*?]/g, "");
    if (literal.length < 2) return false;
    return SECRET_STEM.test(literal) || (SECRET_KEY_EXT.test(literal) && !PUBLIC_PEM.test(literal));
  });
}

const PATH_SAFE_CMDS = new Set(["ls", "stat", "test", "[", "touch", "chmod", "chown", "mkdir", "rm", "mv", "cp", "source", ".",
  "file", "wc", "du", "echo", "printf", "ssh", "scp", "sftp", "ssh-add", "ssh-keygen", "ssh-copy-id", "rsync", "docker",
  "docker-compose", "podman", "terraform", "tofu", "direnv", "kubectl", "helm", "gpg", "age", "sops", "chezmoi", "realpath",
  "dirname", "basename", "cd", "pushd", "find", "fd", "readlink", "ln", "unlink", "shred", "trash"]);
const GIT_SHOWS = new Set(["add", "show", "cat-file", "diff", "log", "blame", "grep", "archive"]);
const GIT_NO_CONTENT = /^--(stat|name-only|name-status|numstat|shortstat|summary|dirstat.*)$/;
const PATTERN_FIRST = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "sift"]);
const SKIP_NEXT = new Set(["-g", "--glob", "--iglob", "--exclude", "--include", "--exclude-dir", "-e", "--regexp", "-name", "-iname",
  "-path", "-ipath", "--cacert", "--capath", "-m", "--message", "-out", "--env-file", "-o", "--output"]);
const SKIP_ATTACHED = /^--(exclude|include|glob|iglob|exclude-dir|env-file|output)=/;
const INTERPRETERS = new Set(["python", "python3", "node", "ruby", "perl", "php", "deno", "bun", "irb"]);
const READERS = new Set(["cat", "head", "tail", "less", "more", "bat", "strings", "xxd", "od", "base64", "grep", "nl", "tac"]);
const SECRET_PARTS = new Set(["SECRET", "SECRETS", "TOKEN", "PASSWORD", "PASSWD", "PASS", "APIKEY", "CREDENTIALS", "CREDS", "PAT",
  "DSN", "PRIVATE", "AUTH"]);
const NOT_SECRET_SUFFIX = new Set(["PATH", "FILE", "DIR", "NAME", "LENGTH", "SIZE", "COUNT", "TYPE", "ID", "HEADER", "MODE", "TTL", "EXPIRY"]);

export function isSecretVar(name) {
  const upper = String(name ?? "").toUpperCase();
  if (upper === "PWD" || upper === "OLDPWD") return false;
  const parts = upper.split("_").filter(Boolean);
  if (parts.length === 0 || NOT_SECRET_SUFFIX.has(parts[parts.length - 1])) return false;
  if (/^(DATABASE|DB|REDIS|MONGO|POSTGRES|MYSQL|AMQP|BROKER)_?(URL|URI)$|CONNECTION_STRING$/.test(upper)) return true;
  if (parts.some((p) => SECRET_PARTS.has(p))) return true;
  return parts[parts.length - 1] === "KEY" && parts.length > 1;
}

function readsPaths(seg) {
  if (seg.cmd === "git") {
    const { sub, rest } = gitSubcommand(seg.args);
    return GIT_SHOWS.has(sub) && !rest.some((a) => GIT_NO_CONTENT.test(a));
  }
  if (seg.cmd === "openssl") return !["x509", "req", "verify", "s_client", "crl", "genrsa", "genpkey", "rand", "dgst"].includes(seg.args[0]);
  if (HTTP_CLIENTS.has(seg.cmd)) return null;
  return !PATH_SAFE_CMDS.has(seg.cmd);
}

function words(seg, valueOpts) {
  return seg.args.filter((a, i) => !a.startsWith("-") && !valueOpts.test(seg.args[i - 1] ?? ""));
}

/** A command that prints a credential by design, or null. */
function printsCredential(seg) {
  const [a = "", b = "", c = ""] = seg.args;
  const has = (...xs) => xs.some((x) => seg.args.includes(x));
  const flagLetters = seg.args.filter((x) => /^-[a-zA-Z]+$/.test(x)).join("");
  if (seg.cmd === "gh" && a === "auth" && (b === "token" || (b === "status" && has("-t", "--show-token")))) return "gh auth token";
  if (seg.cmd === "git" && gitSubcommand(seg.args).sub === "credential" && gitSubcommand(seg.args).rest[0] === "fill") return "git credential fill";
  if (seg.cmd === "aws") {
    const [svc = "", op = ""] = words(seg, /^--(profile|region|output|query|endpoint-url|secret-id|name|names)$/);
    if (svc === "configure" && (op === "export-credentials" || (op === "get" && /secret|token|key_id/i.test(c)))) return `aws configure ${op}`;
    if (svc === "sts" && /^get-(session-token|federation-token)$|^assume-role/.test(op)) return `aws sts ${op}`;
    if (svc === "secretsmanager" && /^(get-secret-value|batch-get-secret-value)$/.test(op)) return "aws secretsmanager value";
    if (svc === "ssm" && /^get-parameters?(-by-path)?$/.test(op) && has("--with-decryption")) return "aws ssm decrypted parameter";
    if (svc === "ecr" && op === "get-login-password") return "aws ecr login password";
  }
  if (seg.cmd === "kubectl") {
    const kw = words(seg, /^(-n|--namespace|--context|--kubeconfig|-l|--selector|-o|--output)$/);
    const output = seg.args.find((x, i) => /^(-o|--output)$/.test(seg.args[i - 1] ?? "")) ?? seg.args.find((x) => /^(-o|--output=)/.test(x))?.replace(/^(-o|--output=)/, "");
    const values = /^(yaml|json|jsonpath|go-template)/.test(output ?? "");
    if ((kw[0] === "get" && /(^|,)secrets?(\/|,|$)/.test(kw[1] ?? "") && values) || (kw[0] === "edit" && /^secrets?(\/|$)/.test(kw[1] ?? ""))) {
      return "kubectl secret values";
    }
    if (kw[0] === "config" && kw[1] === "view" && has("--raw")) return "kubectl config view --raw";
  }
  if (seg.cmd === "gcloud" && seg.args.some((x) => /^print-(access|identity)-token$/.test(x))) return "gcloud auth token";
  if (seg.cmd === "gcloud" && a === "secrets" && b === "versions" && c === "access") return "gcloud secret value";
  if (seg.cmd === "az" && has("get-access-token")) return "az access token";
  if (seg.cmd === "az" && a === "keyvault" && b === "secret" && /^(show|download)$/.test(c)) return "az keyvault secret";
  if (seg.cmd === "security" && /^find-(generic|internet)-password$/.test(a) && /[wg]/.test(flagLetters)) return "keychain password";
  if (seg.cmd === "vault" && (a === "read" || (a === "kv" && b === "get"))) return "vault secret";
  if (seg.cmd === "op" && (a === "read" || (a === "item" && b === "get"))) return "1Password item";
  const passVerbs = ["ls", "list", "find", "search", "init", "insert", "edit", "generate", "rm", "mv", "cp", "git"];
  if (seg.cmd === "pass" && (a === "show" || (a && !a.startsWith("-") && !passVerbs.includes(a)))) return "pass entry";
  if (seg.cmd === "sops" && (has("-d", "--decrypt") || a === "decrypt")) return "sops decrypt";
  if (seg.cmd === "heroku" && a === "auth:token") return "heroku auth:token";
  if (seg.cmd === "doppler" && a === "secrets") return "doppler secrets";
  if ((seg.cmd === "terraform" || seg.cmd === "tofu") && a === "output" && seg.args.some((x) => /^-(json|raw)/.test(x))) return "terraform output";
  if ((seg.cmd === "terraform" || seg.cmd === "tofu") && a === "state" && b === "pull") return "terraform state pull";
  const listsOnly = seg.args.some((x) => /^(--services|--volumes|--profiles|--images|--networks|--hash|-q|--quiet)$/.test(x));
  if (((seg.cmd === "docker" && a === "compose" && b === "config") || (seg.cmd === "docker-compose" && a === "config")) && !listsOnly) return "docker compose config";
  if (seg.cmd === "kubectl" && seg.args.includes("exec") && seg.args.slice(seg.args.indexOf("--") + 1).some((x) => x === "env" || x === "printenv")
      && seg.args.includes("--")) return "pod environment";
  if ((seg.cmd === "docker" || seg.cmd === "podman") && a === "exec" && seg.args.slice(1).some((x) => x === "env" || x === "printenv")) return "container environment";
  return null;
}

function shownVars(text) {
  const found = [];
  const expanded = text.replace(/'[^']*'/g, "");
  for (const m of expanded.matchAll(/\$\{(#?)([A-Za-z0-9_]+)([^}]*)\}|\$([A-Za-z0-9_]+)/g)) {
    const name = m[2] ?? m[4];
    if (m[1] === "#" || /^:?[+?]/.test(m[3] ?? "")) continue;
    if (isSecretVar(name)) found.push(`$${name}`);
  }
  return found;
}

function redirectedToFile(seg) {
  return seg.args.some((a, i) => (/^[0-9]*>>?$/.test(a) && seg.args[i + 1] && !seg.args[i + 1].startsWith("&"))
    || /^[0-9]*>>?[^&>]/.test(a));
}

function isEnvDump(seg) {
  const plain = seg.args.filter((a, i) => !/^[0-9]*[<>&]/.test(a) && !/^[0-9]*[<>]+&?$/.test(seg.args[i - 1] ?? ""));
  if (seg.cmd === "env" || seg.cmd === "printenv") return plain.every((a) => a.startsWith("-"));
  if (seg.cmd === "export") return plain.length === 0 || plain.every((a) => a === "-p");
  if (seg.cmd === "set") return plain.length === 0;
  if (seg.cmd === "declare" || seg.cmd === "typeset") return plain.length > 0 && plain.every((a) => /^-[a-zA-Z]*[px]/.test(a));
  return false;
}

function scriptText(seg) {
  if (!INTERPRETERS.has(seg.cmd)) return null;
  const i = seg.args.findIndex((a) => /^(-c|-e|-p|-r|--eval|--print)$/.test(a));
  return i === -1 ? null : seg.args[i + 1] ?? null;
}

function withoutCapturedSecrets(command) {
  const text = String(command ?? "");
  return (text.includes("--password-stdin") ? text.replace(/[^|;&\n]+\|\s*(?=[^|;&\n]*--password-stdin)/g, "true | ") : text)
    .replace(/\b([A-Za-z_]\w*)=\$\((?:[^()]|\([^()]*\))*\)/g, "$1=captured");
}

/** Secret files a command reads or sends, credential printers, and environment dumps. */
export function bashExposure(command, home = "") {
  const found = [];
  let dir = "";
  for (const seg of segments(withoutCapturedSecrets(command))) {
    const at = (p) => (dir && !p.startsWith("/") && !p.startsWith("~") && !p.startsWith("$") ? `${dir}/${p}` : p);
    if ((seg.cmd === "cd" || seg.cmd === "pushd") && seg.args[0]) dir = seg.args[0].startsWith("/") || seg.args[0].startsWith("~") ? seg.args[0] : at(seg.args[0]);
    if (isEnvDump(seg)) found.push(`${[seg.cmd, ...seg.args].join(" ")} (prints every environment variable)`);
    const printed = printsCredential(seg);
    if (printed) found.push(printed);
    for (const f of seg.inputs ?? []) if (isSecretPath(at(f), home)) found.push(f);
    if (HTTP_CLIENTS.has(seg.cmd)) {
      for (const f of httpRequest(seg).files) if (isSecretPath(at(f), home)) found.push(f);
    }
    const script = scriptText(seg);
    if (script) {
      for (const m of script.matchAll(/(["'])([^"'\n]+)\1/g)) if (isSecretPath(at(m[2]), home)) found.push(m[2]);
      for (const m of script.matchAll(/process\.env\.([A-Za-z_]\w*)|environ(?:\.get)?\(?\[?\s*["']([A-Za-z_]\w*)/g)) {
        if (isSecretVar(m[1] ?? m[2])) found.push(`$${m[1] ?? m[2]}`);
      }
    }
    if (seg.cmd === "find" && seg.args.some((a, i) => /^-(exec|execdir|ok)$/.test(a) && READERS.has((seg.args[i + 1] ?? "").split("/").pop()))) {
      seg.args.forEach((a, i) => {
        if (/^-(name|iname|path|ipath)$/.test(seg.args[i - 1] ?? "") && isSecretPath(a, home)) found.push(a);
      });
    }
    const reads = readsPaths(seg);
    const patternAt = PATTERN_FIRST.has(seg.cmd) && !seg.args.some((a) => /^(-e|-f|--regexp|--file)$/.test(a))
      ? seg.args.findIndex((a, i) => !a.startsWith("-") && !SKIP_NEXT.has(seg.args[i - 1] ?? "")) : -1;
    if (reads) {
      seg.args.forEach((word, i) => {
        if (i === patternAt || SKIP_NEXT.has(seg.args[i - 1]) || SKIP_ATTACHED.test(word) || word === "-") return;
        const target = word.replace(/^[0-9]*[<>]+/, "").replace(/^--?[\w-]+=/, "").replace(/^@/, "");
        if (target && isSecretPath(at(target), home)) found.push(target);
      });
    }
    for (const m of seg.text.matchAll(/(?<![<0-9&])<(?![<(&])\s*([^\s;|&<>]+)/g)) {
      if (isSecretPath(at(m[1]), home) && !found.includes(m[1])) found.push(m[1]);
    }
    if (seg.cmd === "printenv") seg.args.filter((a) => isSecretVar(a)).forEach((a) => found.push(`$${a}`));
    const hereString = seg.args.includes("<<<");
    if ((seg.cmd === "echo" || seg.cmd === "printf" || hereString) && !redirectedToFile(seg)) found.push(...shownVars(seg.text));
  }
  return [...new Set(found)];
}

const TOKENS = [
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style API key", /\bsk-(proj-)?(?=[A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{32,}/],
  ["AWS access key id", /\b(AKIA|ASIA)(?![0-9A-Z]{9}EXAMPLE\b)[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}/],
  ["GitLab token", /\bglpat-[A-Za-z0-9_-]{20,}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["Stripe live key", /\b(sk|rk)_live_[A-Za-z0-9]{20,}/],
];

/** Credential-looking strings in a text, as { name, masked }: the value is never kept whole. */
export function tokenMatches(text) {
  const s = String(text ?? "");
  const found = [];
  for (const [name, re] of TOKENS) {
    const m = new RegExp(re.source, re.flags.replace("g", "") + "g").exec(s);
    if (m) found.push({ name, masked: m[0].length > 12 ? `${m[0].slice(0, 4)}…${m[0].slice(-4)}` : "…" });
  }
  return found;
}

/** Names of the credential kinds found in a text. */
export function tokensIn(text) {
  return tokenMatches(text).map((t) => t.name);
}

/** The text with every credential-looking string masked, for showing it in a question. */
export function masked(text) {
  let out = String(text ?? "");
  for (const [, re] of TOKENS) {
    out = out.replace(new RegExp(re.source, re.flags.replace("g", "") + "g"), (v) => (v.length > 12 ? `${v.slice(0, 4)}…${v.slice(-4)}` : "…"));
  }
  return out;
}
