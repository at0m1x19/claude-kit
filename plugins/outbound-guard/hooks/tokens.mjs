const TOKENS = [
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["Anthropic API key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style API key", /\bsk-(proj-)?(?=[A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*[0-9][A-Za-z0-9_-]*[0-9])(?=[A-Za-z0-9_-]*[A-Z])[A-Za-z0-9_-]{32,}/],
  ["AWS access key id", /\b(AKIA|ASIA)(?![0-9A-Z]{9}EXAMPLE\b)[0-9A-Z]{16}\b/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----/],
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
