import { segments, splitCommand, stripHeredocs } from "./shell.mjs";

const TEMPLATE_SUFFIX = /\.(example|sample|template|dist|defaults?)$/i;
const SECRET_NAMES = new Set([
  ".netrc", ".pgpass", ".git-credentials", ".pypirc", "credentials.json",
  "id_rsa", "id_dsa", "id_ecdsa", "id_ed25519",
]);
const SSH_PUBLIC = new Set(["known_hosts", "known_hosts.old", "config", "authorized_keys"]);
const HOME_SECRETS = [/\/\.aws\/credentials$/, /\/\.config\/gh\/hosts\.yml$/, /\/\.docker\/config\.json$/, /\/\.kube\/config$/, /\/\.npmrc$/];

/** True for a path whose file is likely to hold credentials. */
export function isSecretPath(path, home = "") {
  let p = String(path ?? "").trim();
  if (!p) return false;
  if (home) p = p.replace(/^(~|\$HOME|\$\{HOME\})(?=\/|$)/, home);
  const base = p.split("/").pop();
  if (TEMPLATE_SUFFIX.test(base) || base.endsWith(".pub")) return false;
  if (/^\.env(\..+)?$/.test(base) || /\.env$/.test(base)) return true;
  if (/\.(pem|key|p12|pfx|jks|keystore)$/i.test(base)) return true;
  if (/^service[-_]?account.*\.json$/i.test(base)) return true;
  if (SECRET_NAMES.has(base) || /^id_(rsa|dsa|ecdsa|ed25519)(_\w+)?$/.test(base)) return true;
  if (/(^|\/)\.ssh\//.test(p) && !SSH_PUBLIC.has(base)) return true;
  const absolute = home && p.startsWith(`${home}/`) ? p : null;
  return absolute !== null && HOME_SECRETS.some((re) => re.test(absolute));
}

const PATH_SAFE_CMDS = new Set(["ls", "stat", "test", "[", "touch", "chmod", "chown", "mkdir", "rm", "mv", "cp", "source", ".", "file", "wc", "du"]);
const SECRET_VAR = /^[A-Z0-9_]*(SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY)[A-Z0-9_]*$/;

/** What in a Bash command would show secrets: secret files it reads, or environment dumps. */
export function bashExposure(command, home = "") {
  const found = [];
  for (const raw of splitCommand(stripHeredocs(String(command ?? "")))) {
    if (/^\s*(env|printenv|export\s+-p|set|declare\s+-x)\s*$/.test(raw)) found.push(`${raw.trim()} (prints every environment variable)`);
  }
  for (const seg of segments(String(command ?? ""))) {
    if (!PATH_SAFE_CMDS.has(seg.cmd)) {
      for (const word of seg.args) {
        const target = word.replace(/^[<>]+/, "").replace(/^--?[\w-]+=/, "").replace(/^@/, "");
        if (isSecretPath(target, home)) found.push(target);
      }
    }
    if (seg.cmd === "printenv") seg.args.filter((a) => SECRET_VAR.test(a)).forEach((a) => found.push(`$${a}`));
    if (seg.cmd === "echo" || seg.cmd === "printf") {
      for (const m of seg.text.matchAll(/\$\{?([A-Z0-9_]+)\}?/g)) {
        if (SECRET_VAR.test(m[1])) found.push(`$${m[1]}`);
      }
    }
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

/** Names of the credential kinds found in a text. */
export function tokensIn(text) {
  const s = String(text ?? "");
  return TOKENS.filter(([, re]) => re.test(s)).map(([name]) => name);
}
