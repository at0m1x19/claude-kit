import { segments, splitCommand, stripHeredocs } from "./shell.mjs";

const TEMPLATE_SUFFIX = /\.(example|sample|template|dist|defaults?)$/i;
const SECRET_NAMES = new Set([
  ".netrc", ".pgpass", ".git-credentials", ".pypirc", "credentials.json", "credentials", ".envrc", ".vault-token",
  ".htpasswd", ".boto", ".s3cfg", ".dockercfg", "application_default_credentials.json",
  "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
]);
const SSH_PUBLIC = new Set(["known_hosts", "known_hosts.old", "config", "authorized_keys"]);
const HOME_SECRETS = [/\/\.aws\/credentials$/, /\/\.config\/gh\/hosts\.yml$/, /\/\.docker\/config\.json$/, /\/\.kube\/config$/, /\/\.npmrc$/, /\/\.config\/gcloud\/.*\.json$/];

/** True for a path whose file is likely to hold credentials. */
export function isSecretPath(path, home = "") {
  let p = String(path ?? "").trim();
  if (!p || /[*?[\]]/.test(p) || p.startsWith("!")) return false;
  if (home) p = p.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  const base = p.split("/").pop();
  if (TEMPLATE_SUFFIX.test(base) || base.endsWith(".pub")) return false;
  if (/^\.env(\..+)?$/.test(base) || /\.env$/.test(base)) return true;
  if (/\.(pem|key|p12|pfx|jks|keystore|tfvars|tfstate)$/i.test(base)) return true;
  if (/^secrets?\.(ya?ml|json|toml|env|ini)$/i.test(base)) return true;
  if (/^service[-_]?account.*\.json$/i.test(base)) return true;
  if (SECRET_NAMES.has(base) || /^id_(rsa|dsa|ecdsa|ed25519)(_\w+)?$/.test(base)) return true;
  if (/(^|\/)\.ssh\//.test(p) && !SSH_PUBLIC.has(base)) return true;
  const absolute = home && p.startsWith(`${home}/`) ? p : null;
  return absolute !== null && HOME_SECRETS.some((re) => re.test(absolute));
}

const PATH_SAFE_CMDS = new Set(["ls", "stat", "test", "[", "touch", "chmod", "chown", "mkdir", "rm", "mv", "cp", "source", ".",
  "file", "wc", "du", "echo", "printf", "ssh", "scp", "sftp", "ssh-add", "ssh-keygen", "ssh-copy-id", "rsync", "docker", "docker-compose",
  "podman", "terraform", "tofu", "direnv", "kubectl", "helm", "gpg", "age", "sops", "chezmoi", "realpath", "dirname", "basename"]);
const GIT_SHOWS = new Set(["add", "show", "cat-file", "diff", "log", "blame", "grep", "archive"]);
const SKIP_NEXT = new Set(["-g", "--glob", "--iglob", "--exclude", "--include", "--exclude-dir", "-e", "--regexp", "-name", "-iname", "-path", "--cacert", "--capath", "-m", "--message"]);
const SECRET_VAR = /^[A-Z0-9_]*(SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*$/;
const ENV_DUMP = /^\s*(env|printenv|export|export\s+-p|set|declare\s+-[a-zA-Z]*[px][a-zA-Z]*|typeset\s+-[a-zA-Z]*x[a-zA-Z]*)\s*$/;

function readsPaths(seg) {
  if (seg.cmd === "git") {
    const sub = seg.args.find((a) => !a.startsWith("-"));
    return GIT_SHOWS.has(sub);
  }
  if (seg.cmd === "openssl") return !seg.args.includes("-noout") && !["x509", "req", "verify", "s_client", "crl"].includes(seg.args[0]);
  if (seg.cmd === "curl" || seg.cmd === "wget" || seg.cmd === "http" || seg.cmd === "xh") return null;
  return !PATH_SAFE_CMDS.has(seg.cmd);
}

/** A command that prints a credential by design, or null. */
function printsCredential(seg) {
  const [a = "", b = "", c = ""] = seg.args;
  const has = (...xs) => xs.some((x) => seg.args.includes(x));
  if (seg.cmd === "gh" && a === "auth" && (b === "token" || (b === "status" && has("-t", "--show-token")))) return "gh auth token";
  if (seg.cmd === "aws" && a === "configure" && (b === "export-credentials" || (b === "get" && /secret|token|key_id/i.test(c)))) return `aws configure ${b}`;
  if (seg.cmd === "aws" && a === "sts" && /^get-(session-token|federation-token)$|^assume-role/.test(b)) return `aws sts ${b}`;
  if (seg.cmd === "kubectl" && (a === "get" || a === "edit") && /^secrets?(\/|$)/.test(b) && (has("-o", "--output") || seg.args.some((x) => /^(-o|--output=)(yaml|json|jsonpath|go-template)/.test(x)) || a === "edit")) return "kubectl secret values";
  if (seg.cmd === "gcloud" && seg.args.some((x) => /^print-(access|identity)-token$/.test(x))) return "gcloud auth token";
  if (seg.cmd === "az" && has("get-access-token")) return "az access token";
  if (seg.cmd === "security" && /^find-(generic|internet)-password$/.test(a) && (has("-w", "-g"))) return "keychain password";
  if (seg.cmd === "vault" && (["read", "kv"].includes(a)) && (a === "read" || b === "get")) return "vault secret";
  if (seg.cmd === "op" && (a === "read" || (a === "item" && b === "get"))) return "1Password item";
  if (seg.cmd === "pass" && (a === "show" || (a && !a.startsWith("-") && !["ls", "list", "find", "search", "init", "insert", "edit", "generate", "rm", "mv", "cp", "git"].includes(a)))) return "pass entry";
  if (seg.cmd === "sops" && has("-d", "--decrypt")) return "sops --decrypt";
  if (seg.cmd === "heroku" && a === "auth:token") return "heroku auth:token";
  if (seg.cmd === "doppler" && a === "secrets") return "doppler secrets";
  return null;
}

function shownVars(text) {
  const found = [];
  for (const m of text.matchAll(/\$\{(#?)([A-Za-z0-9_]+)([^}]*)\}|\$([A-Za-z0-9_]+)/g)) {
    const name = m[2] ?? m[4];
    if (m[1] === "#" || /^:?[+?]/.test(m[3] ?? "")) continue;
    if (SECRET_VAR.test(name)) found.push(`$${name}`);
  }
  return found;
}

/** What in a Bash command would show secrets: secret files it reads, credential printers, or environment dumps. */
export function bashExposure(command, home = "") {
  const found = [];
  for (const raw of splitCommand(stripHeredocs(String(command ?? "")))) {
    if (ENV_DUMP.test(raw)) found.push(`${raw.trim()} (prints every environment variable)`);
  }
  for (const seg of segments(String(command ?? ""))) {
    const printed = printsCredential(seg);
    if (printed) found.push(printed);
    const reads = readsPaths(seg);
    seg.args.forEach((word, i) => {
      if (SKIP_NEXT.has(seg.args[i - 1]) || /^--(exclude|include|glob|iglob|exclude-dir)=/.test(word)) return;
      const sent = word.startsWith("@") || ["-T", "--upload-file", "--data-binary", "--post-file", "--body-file"].includes(seg.args[i - 1]);
      if (reads === false || (reads === null && !sent)) return;
      const target = word.replace(/^[<>]+/, "").replace(/^--?[\w-]+=/, "").replace(/^@/, "");
      if (isSecretPath(target, home)) found.push(target);
    });
    for (const m of seg.text.matchAll(/(^|\s)<\s*(\S+)/g)) {
      if (isSecretPath(m[2], home) && !found.includes(m[2])) found.push(m[2]);
    }
    if (seg.cmd === "printenv") seg.args.filter((a) => SECRET_VAR.test(a)).forEach((a) => found.push(`$${a}`));
    if (seg.cmd === "echo" || seg.cmd === "printf") found.push(...shownVars(seg.text));
  }
  return [...new Set(found)];
}

const TOKENS = [
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style API key", /\bsk-(proj-)?[A-Za-z0-9_-]{32,}/],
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
