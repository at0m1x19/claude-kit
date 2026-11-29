const LAUNCHER = /^((\S+=\S*|cd\s+\S+\s*;?|sudo|env|time|nice|command|exec|timeout\s+\S+|npx|bunx|pnpx|uvx|uv run|poetry run|pipenv run|pdm run|hatch run|rye run|pnpm exec|yarn exec|bundle exec|docker(-compose| compose) (run|exec)( -\S+| --\S+)* \S+)\s+)*/
const SCRIPT = 'test(:[\\w:-]+|-(unit|e2e|integration|ci|all|api|ui|smoke|watch|headed))?'
const RUNNER = new RegExp('^(' + [
  '(\\S*/)?(pytest|py\\.test)', 'python[0-9.]* -m (pytest|unittest)', 'python[0-9.]* manage\\.py test', 'tox( -e \\S*(py|test)\\S*)?(?! -e)',
  'nox( -s \\S*test\\S*)?(?! -s)', 'playwright test', 'jest', 'vitest', 'mocha', 'ava', 'cypress run', 'go test', 'cargo (test|nextest)',
  'mvn( \\S+)* (test|verify)', '(\\./)?gradlew?( \\S+)* (test|check)\\b', `make( \\S+)* (tests?|check|${SCRIPT})`,
  `(npm|yarn|pnpm|bun)( (-\\S+|--prefix \\S+|-C \\S+|-r|--filter \\S+|workspace \\S+))*( run)? ${SCRIPT}`,
  'bun test', '(pnpm|yarn|bun) (vitest|jest|mocha|playwright test|cypress run)', 'claude plugin test', 'rspec', 'rake (test|spec)', 'node --test',
  '(\\./vendor/bin/)?phpunit', 'dotnet test', 'swift test', 'mix test', 'ctest', 'deno test',
].join('|') + ')(\\s|$)')

function withoutDataText(command: string): string {
  const lines = command.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i += 1) {
    out.push(lines[i] ?? '')
    const doc = /<<-?\s*['"]?([A-Za-z_]\w*)['"]?/.exec(lines[i] ?? '')
    if (doc) {
      while (i + 1 < lines.length && (lines[i + 1] ?? '').trim() !== doc[1]) i += 1
      i += 1
    }
  }
  return out.join('\n').replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, "''")
}

export function isTestCommand(command: string): boolean {
  return withoutDataText(String(command ?? ''))
    .split(/&&|\|\||[;|&\n]/)
    .map((part) => part.trim().replace(/^[({]+\s*/, '').replace(/\s*[)}]+$/, '').replace(LAUNCHER, '').replace(/^\S*\/(?=\S)/, ''))
    .some((part) => RUNNER.test(part))
}

const CODE = /\.(py|pyi|[cm]?[jt]sx?|java|kt|kts|go|rs|rb|php|cs|swift|scala|vue|svelte|sql|sh)$/

const SCRATCH = /^(~|\/Users\/[^/]+|\/home\/[^/]+|\/root)\/\.claude\/|^\/(private\/)?tmp\/|^\/var\/folders\/|(^|\/)(scratchpad|node_modules|\.venv)\//

export function isCode(path: string): boolean {
  const p = String(path ?? '')
  return CODE.test(p) && !SCRATCH.test(p)
}

const DONE = /\b(done|fixed|(it |now |all )?(works|passes|passing)|tests? pass|green|resolved|completed|implemented)\b|готово|исправил[аи]?|исправлено|теперь работает|тесты проходят|тесты зел[её]ные|сделано|сделал[аи]?|починил[аи]?|реализовал[аи]?/i
const NOT_DONE = /(?:\b(?:not|still|yet|ready to|will|would|can|could|should|let me|if)\b|n't\b)[^.!?\n—–-]{0,15}\b(done|fixed|works?|pass(es|ing)?|resolved|completed|implemented)\b|\bnot yet\b|(не|ещё не|пока не)\s+(готово|работает|проход|исправ|сделан)|готовы ли|если/i

export function claimsDone(answer: string): boolean {
  const text = String(answer ?? '')
  return DONE.test(text) && !NOT_DONE.test(text)
}

const FAILED_OUTPUT = /\b[1-9]\d* (failed|errors?)\b|^FAILED\b|^FAIL\b|^ERROR(:|\s+\S+::)|Tests?:.*\b[1-9]\d* failed|\b[1-9]\d* failing\b/m

export function failedRun(result: { isError?: boolean; result?: unknown; text?: string }): boolean {
  if (result.isError) return true
  const out = result.result as { stdout?: unknown; stderr?: unknown } | undefined
  const text = `${String(out?.stdout ?? '')}\n${String(out?.stderr ?? '')}`
  return /^Exit code (?!0\b)/.test(text) || FAILED_OUTPUT.test(text)
}

export function shortPath(path: string, cwd: string): string {
  return cwd && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path
}

export function verifyRequest(files: string[], failed: string | null): string {
  const lines = ['Before we call this done, run the tests that cover the code you changed and show me the result.']
  if (files.length > 0) lines.push(`Changed since the last passing run: ${files.join(', ')}.`)
  if (failed) lines.push(`The last test run failed: ${failed}`)
  lines.push('If something fails, fix it and run them again.')
  return lines.join(' ')
}

export function bandText(u: { files: string[]; failed: string | null }): string {
  if (u.failed && u.files.length === 0) return 'Claude says it is done, but the last test run failed'
  const n = u.files.length
  return `Claude says it is done, but ${n} file${n === 1 ? '' : 's'} changed after the last passing test run${u.failed ? ' (and that run failed)' : ''}`
}
