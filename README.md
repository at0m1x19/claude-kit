# claude-kit

A personal kit for Claude Code:

- **status line**: two lines at the bottom of every session (repo, branch or worktree, PR, AWS profile; model, context, cost, subscription limits or gateway spend);
- **prod-guard**: a mod that holds risky Bash commands before they run;
- **reply-quote**: a mod for replying to parts of Claude's answer: paste a piece into the prompt, get a quote, and write your comment under it;
- **commit-guard**: git commits, pushes and GitHub posts run only when your latest message asks for them; no AI attribution, English only;
- **secrets-guard**: asks before Claude reads or prints credentials, or writes a literal token somewhere;
- **test-feedback**: long test runs are cut to the failures and the summary; after an edit Claude is told which tests cover the file;
- **done-notify**: a notification when a long turn finishes or Claude asks you something;
- **ticket-context**: the ticket named in the branch (`QA-123`, `#123`) is handed to Claude from Jira, Linear or GitHub;
- **auto-format**: ruff or prettier after each edit, and the comment rules: no comment blocks, history or banners;
- **answer-mark**: the final answer of each turn is framed and titled, so it stands out from the narration between tool calls;
- **agent-progress**: an animated row per running subagent above the prompt.
- **ask-form**: Claude asks its questions as an interactive form instead of a list at the end of the answer.
- **quiet-diff**: edits show as one line in the chat; `/branch-diff` shows the branch's diff in a side pane.
- **test-integrity**: asks before Claude makes a test pass by weakening it.
- **verify-gate**: a "Run the tests" button when Claude says it is done but nothing proves it.
- **loop-breaker**: stops Claude when it re-runs the same failing command or undoes its own edits.
- **review-brake**: stops review-and-fix loops that keep finding regressions, and has Claude rethink the approach.
- **/grill-me**: a skill that interviews you about a plan or design until every decision is settled.

Tested on Claude Code 2.1.332. The mods need version 2.1.287 or newer (`claude update`).

## Install on a new machine

```bash
git clone git@github.com:at0m1x19/claude-kit.git ~/claude-kit
cd ~/claude-kit
./install.sh
```

What `install.sh` does (safe to run again; it updates what is already installed):

1. Creates `~/.claude/claude-kit.json` from `config.example.json` if the file does not exist yet. These are per-machine settings and are not tracked in git.
2. Symlinks `~/.claude/statusline.sh` to the script in the repo and sets `statusLine` in `~/.claude/settings.json`. The old settings file is saved as `settings.json.bak.*`, and an existing `statusline.sh` of your own is moved to `statusline.sh.bak.*`.
3. Adds the repo folder as the `gr-kit` marketplace and installs every mod from it (`prod-guard@gr-kit`, `reply-quote@gr-kit`, ...). To skip one, uninstall it afterwards: `claude plugin uninstall <mod>@gr-kit`. Running the installer again updates the mods you have and does not bring back the ones you removed (it keeps the list in `~/.claude/claude-kit-installed.txt`).
4. Symlinks every folder in `skills/` to `~/.claude/skills/<name>`, so `/grill-me` works without a plugin prefix. If `~/.claude/skills/<name>` already holds something that is not a link to this repo, it is left alone and you get a warning.

Flags: `--no-statusline` (no status line), `--no-mods` (no mods), `--no-skills` (no skills). They combine.

Requires `jq` (macOS 15+ ships it; otherwise `brew install jq`) and `claude` on your PATH.

## Update

```bash
cd ~/claude-kit && git pull && ./install.sh
```

The marketplace points at a local folder, so the mods are read straight from the repo. After `git pull`, opening a new session is enough.

## Machine settings: `~/.claude/claude-kit.json`

| Key | Meaning |
|---|---|
| `prodAwsProfiles` | Tokens in an AWS profile name that make it count as prod. `acme-prod-admin` matches `prod` (the name is split on `- _ . : /`). |
| `prodMarkers` | Regexes (case-insensitive). They are matched where an environment is picked: env variable values (`ENV=prod`, except `NODE_ENV`), URLs, flags such as `--env`/`--profile`/`--context`/`--host`, and a standalone argument (`./deploy.sh prod`). File names like `Dockerfile.prod` or `build:prod` do not count. |
| `prodHosts` | Substrings of prod hosts, e.g. `app.example.com`. |
| `protectedBranches` | Force-pushes here are blocked. `*` is supported. |
| `doneNotify.afterSeconds` | done-notify only notifies about turns at least this long (default 30). |
| `autoFormat.format` / `autoFormat.commentRules` | Turn auto-format's formatting or its comment rules off (both default to `true`). |
| `safeRmPaths` | `rm -rf` on these paths goes through without a question (test artifacts, caches). Names without a leading `/` only apply inside the session folder, so `rm -rf ~/Documents/reports` still asks. |

After editing the file in an open session, run `/guard reload`. The status line picks it up on its own.

## What prod-guard does

| Decision | Examples |
|---|---|
| **Block** (the command does not run; Claude gets an explanation) | force-push to `main`/`master`/`release/*`; deleting a protected branch on the remote (`git push --delete origin main`, `git push origin :main`); `git push --mirror`; destructive `aws` calls on a prod profile (`delete-*`, `terminate-*`, `stop-*`, `s3 rm/mv/rb`, `s3 sync --delete`, etc.); `rm -rf ~` or `/` |
| **Ask** (the session waits: in agent view it shows under *Needs input*, plus a system notification) | force-push to other branches; deleting other branches on the remote; `git branch -D`; `git reset --hard`; `git clean -f`; `git checkout -f`, `git checkout -- <files>`, `git restore <files>`; `git stash drop/clear`; `git branch -f <protected>`, `git update-ref`, `git switch -f`; `rm -r` outside safe paths; changing `aws` calls on a prod profile; `ENV=prod pytest`, `BASE_URL=https://<prod> npx playwright test`; `curl -X POST/PUT/DELETE` against prod; `terraform apply/destroy`; `kubectl`/`helm` changes on a prod context (from `--context` or your current kube context); `psql`/`mysql`/`redis-cli` and other database clients against a prod host; `deploy:prod`, `make deploy-prod`, `vercel --prod`, `-e prod`, `export ENV=prod`; `pulumi`/`terragrunt`/`cdk` changes; `git checkout <file>` |
| **Allow** | everything else, including reads from prod (`curl` GET, `aws ... describe/list/get`, `aws logs tail`) |

The AWS profile is the first one found in `--profile`, `AWS_PROFILE`/`AWS_DEFAULT_PROFILE` before the command, an earlier `export AWS_PROFILE=...` in the same command, then the session environment. So `--profile staging` is not treated as prod even when the session profile is.

The guards look through wrappers and nested commands: `timeout`, `nice`, `sudo -u`, `caffeinate`, `xargs`, `script`, `op run --`, `bash -c '...'`, `eval`, `su -c`, `trap`, `$(...)`, `<(...)`, `find -exec`, `case`, heredocs and here-strings fed to a shell (`bash <<EOF`, `echo '...' | sh`), and heredocs piped into git (`cat <<EOF | git commit -F -`). A bare word like `prod` only counts for deploy-like commands, so `pip install prod` or `conda activate prod` pass; build tools (`eslint --env production`, `cargo build --profile production`) pass too.

The question says in plain words who wants to run the command (Claude or which subagent), the command itself, why you are asked and what each button does. If you answer "Run", the command then goes through Claude Code's normal permission check, so you may be asked a second time. "Cancel" cancels it. If you type a question instead, the command is cancelled and Claude gets your text and answers it first; a subagent stops and returns the answer as its report. If the mod itself breaks, the command does not run (fail closed).

`/guard` in a session shows the loaded rules and recent decisions.

## What reply-quote does

1. Select part of Claude's answer (or of a command's output) with the mouse. In Claude Code's fullscreen mode (`/tui fullscreen`; agent view sessions always use it) the selection is copied when you release the button. In classic mode, select and press `Cmd+C`.
2. Paste it into the prompt (`Cmd+V`). Instead of the raw text you get a quote:
   ```
   > Sessions keep running after you close agent view or
   > the terminal.
   ```
   The cursor lands on the line below it: write your comment.
3. Repeat for the next piece: the new quote goes after your comment, separated by a blank line.
4. Send. Along with the prompt, Claude gets a note that the `>` blocks are quotes and the text under each is your comment on it, and it answers each one.

The mod only touches pastes found in the last 40 messages of the session (Claude's answers and tool output). Logs, code and anything copied from elsewhere are pasted as usual. `●` markers, table borders and terminal indentation are stripped from the quote, and a quote longer than 40 lines is cut down to its beginning and end.

`/quote off` turns it off (remembered on this machine), `/quote on` turns it back on, `/quote` shows the current state.

Limitation: Claude Code may collapse a very long paste into `[Pasted text #1]`, and then it will most likely be pasted as usual, without a quote.

## What commit-guard does

These commands need your approval. If your messages in the current turn ask for the action, they run; if not, you get an Allow / Deny question (with a system notification) instead of a silent block. Allow counts for the rest of that turn.

| Action | Commands | Words that approve it |
|---|---|---|
| commit | `git commit`, `commit-tree`, `merge`, `rebase`, `pull --rebase`, `reset` that moves HEAD (`--hard`/`--soft`, `HEAD~1`, a hash, `main`, `origin/…`), `cherry-pick`, `revert`, `am`, `tag`, `update-ref`, `branch -f`, `checkout -B` | "commit", "закоммить", "коммить", "зафиксируй" |
| push | `git push`, `gh pr merge`, `gh release create` | "push", "запушь" |
| publish | `gh pr create/comment/review/edit`, `gh issue create/comment`, `gh repo create/delete/archive`, `gh release delete`, `gh workflow run`, `gh secret set`, `gh api` with POST/PATCH/PUT/DELETE, `curl` writes to the GitHub or GitLab API | "post", "publish", "запости", "опубликуй", "оставь ревью", "create a PR", "создай PR" |

Approval is per action: "commit" does not allow a push, and "push" does not allow committing. Only a request counts: "commit", "fix the test and commit", "can you commit?", "закоммить", "можешь закоммитить?". A question ("did you commit?"), a mention ("the commit message", "pre-commit hook"), a negation ("no need to push", "не пушь") and quoted text (lines starting with `>`, code in backticks) are not approval. Conditions are fine ("commit when the tests pass", "запушь когда закончишь"); "later" or "завтра" are not. An answer you pick in Claude's question form ("Commit and push") counts as approval for that turn, the same as typing it. A turn started by a notification rather than by you clears it.

Even when approved, a command is refused if its message (including a `-F` / `--body-file` file) has a `Co-Authored-By` / "Generated with Claude Code" line or Cyrillic text. Claude Code is also told not to add attribution in the first place.

## What secrets-guard does

Before the call runs, a question (Allow / Deny) when Claude:

- reads or edits `.env*` (not `.env.example`), `.envrc`, `*.pem`, `*.key`, `*.tfvars`, `secrets.yaml`, SSH private keys, `~/.aws/credentials`, `~/.config/gh/hosts.yml`, `~/.config/gcloud/*.json`, `~/.docker/config.json`, `~/.kube/config`, `~/.npmrc`, `.netrc`, `service-account*.json` and the like;
- runs a command that would print them (`cat .env`, `git add .env`, `git show HEAD:.env`, `python app.py < .env`, `curl -d @.env`), dumps the environment (`env`, `printenv`, `export`), echoes a variable named like a secret (`echo $GITHUB_TOKEN`) or prints a credential by design (`gh auth token`, `aws configure get aws_secret_access_key`, `kubectl get secret -o yaml`, `vault kv get`, `op read`, `sops -d`, keychain `security ... -w`);
- puts a literal credential (GitHub, Anthropic, OpenAI, AWS, Slack, Google, GitLab, npm, Stripe keys, private key blocks) into a file or a command.
- searches inside such a file with the Grep tool.

Also covered: globs and brace lists (`cat .env*`, `cat {.env,.env.local}`), any letter case (`.ENV`), environment dumps however they are wrapped (`sudo env`, `env 2>&1`, `echo "$(env)"`), uploads (`curl -F f=@.env`, `wget --post-file`), scripts (`python -c "open('.env')"`, `node -p process.env.API_KEY`), cloud secret stores (`aws secretsmanager`, `aws ssm --with-decryption`, `gcloud secrets`, `az keyvault`), `terraform output -json`, `kubectl config view --raw`, `docker compose config`.

Commands that use a secret without showing it go through: `ls`, `cp`, `rm`, `source .env`, `echo .env >> .gitignore`, `git rm --cached .env`, `ssh -i key`, `docker --env-file .env`, `curl --cacert`. The AWS documentation key `AKIA…EXAMPLE` is not treated as a credential.

The question says in plain words who asks (Claude or which subagent), what it wants to do with the command or file (keys are shown masked, like `AKIA…XZ4K`), why you are asked, and what Allow and Deny do. You also get a system notification, so a background subagent waiting on it does not stall unnoticed. If you type a question instead of picking a button, Claude gets your text and answers it.

## What test-feedback does

- A test run (`pytest`, `playwright test`, `jest`, `vitest`, `go test`, `cargo test`, `make test`, `./gradlew test`, `tox`, `npm test`, ...) longer than 150 lines reaches Claude as the failures, errors and summary only. The full output is saved under `$TMPDIR/claude-kit/` and the path is in the first line.
- After Claude edits a file, it is told which tests cover it (found with `git ls-files`: `test_<name>.py`, `<name>.test.ts`, `<name>.spec.ts`, ...) and the command to run them. Once per file per prompt.

## What done-notify does

- When a turn of at least 30 seconds ends (`doneNotify.afterSeconds`), a system notification titled `repo · branch` with the first line of the answer and how long it took.
- When Claude or a subagent asks you a question, a notification with the question. Questions from prod-guard and secrets-guard already send their own, so you get one, not two.

It uses your usual notification channel (`preferredNotifChannel`). Interrupted turns and finished subagents stay quiet. Changes to `doneNotify.afterSeconds` apply from the next turn.

## What ticket-context does

On the first prompt of a session (and again after the branch changes), the ticket the branch names is added to what Claude reads: title, status, type, link and description (cut to 3,000 characters), marked as data rather than instructions. After `/clear` it is added again. Names that only look like keys (`UTF-8`, `SHA-256`, `ISO-8601`) and dates or versions (`release/2024-11-28`, `release/1.2.3`) are not tickets. A lookup that fails is not retried for 10 minutes, and one that takes longer than 4 seconds is dropped, so a ticket tracker behind a VPN that is off does not slow your prompts.

| Branch | Looked up in | Needs |
|---|---|---|
| `QA-123-fix-login`, `feature/WEB-42_checkout` | Jira, else Linear | `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN` (Jira Cloud) or `JIRA_PAT` (Data Center); or `LINEAR_API_KEY` |
| `123-flaky-login`, `fix/issue-77` | GitHub Issues of the repo | `gh` logged in |

Set the variables in your shell profile or in the `env` block of `~/.claude/settings.json`. Lower-case keys (`qa-123-...`) count only for the projects listed in `TICKET_PROJECTS` (e.g. `QA,WEB`).

`/ticket` shows the ticket, `/ticket QA-123` or `/ticket #123` pins another one for the session, `/ticket off` stops it.

## What auto-format does

- After an Edit or Write, the file goes through **ruff format** (`.py`) or **prettier** (JS/TS, JSON, CSS, HTML, Markdown, YAML), only when the project configures that tool (`ruff.toml`, `[tool.ruff]` in `pyproject.toml`, `.prettierrc*`, `prettier` in `package.json`). It uses `.venv/bin/ruff` or `ruff` on the PATH, and `node_modules/.bin/prettier`. Claude is told when a file was reformatted.
- **Comment rules.** The rules are part of Claude's system prompt, and an Edit or Write that adds any of these is refused with the reason, so Claude rewrites it:
  - a comment block of two or more lines;
  - a historical or narrative comment ("previously…", "used to…", "fixed the bug…", "as of v2…");
  - a section banner or decorative comment;
  - a comment longer than 100 characters.

  Tool directives (`# noqa`, `// eslint-disable`, `#!`, `@ts-expect-error`, ...) and existing comments you did not touch are left alone. Applies to code and config files (Python, shell, YAML, TOML, JS/TS, Go, Java, CSS, ...), not to Markdown. `/comments off` turns the rules off for the session when you really want a comment.

## What answer-mark does

When a turn ends, its final answer gets a rounded frame with an **Answer** title, so you can tell where the narration between tool calls stops and the result starts. Text Claude wrote between tool calls is left as it is.

- `/answer` scrolls back to the start of the last answer (in the fullscreen layout, `/tui fullscreen`).
- After an answer longer than 30 lines, a **↑ Jump to the answer** button sits above the prompt until your next message.
- `/answer header` draws only a title line above the answer instead of a frame, `/answer off` turns it off, `/answer frame` brings the frame back. The choice is remembered on this machine.
- Your own messages get a green rounded frame, so you can find your questions when scrolling. `/answer mine off` turns that off, `/answer mine on` back on.

It only changes what is drawn: Claude reads nothing extra and the transcript is unchanged.

## What agent-progress does

While subagents run, each gets a row above the prompt, with a spinner:

```
⠹ Review claude-kit repo · general-purpose · 2m14s · 37 tools · 12.3k tok · Read rules.mjs
```

The task, the agent type, how long it has run, its tool calls and tokens so far, and its latest action. A finished agent shows `✔` (`✘` if it failed, `■` if you stopped it) for a few seconds, then its row goes. When there are more agents than rows, the rest are counted (`+2 more agents`). Nothing is added to Claude's context.


## What ask-form does

When Claude needs you to choose or decide something, it asks in Claude Code's question form: each question with 2-4 options to pick from, and a field to type your own answer. Up to 4 questions at a time; with more, the next batch comes after you answer. No more numbered questions at the end of a long answer that you have to copy and answer one by one.

- Claude is told this in its system prompt (a few lines, cached with the rest of it).
- If an answer still ends with questions written as text, a row appears above the prompt: `Claude asked 3 questions in text  [Answer in a form]`. The button (or `/ask`) has Claude ask them again as a form. The row goes away as soon as you type your own reply.
## What quiet-diff does

- Each edit in the chat is one dim line, `✎ edited src/app.py · +12 −3  (ctrl+o for the diff)`, instead of the full diff. Files changed by a shell command get the same treatment: `✎ changed a.mjs +2 −1, b.ts +5 −0`. `ctrl+o` (the full transcript) still shows every diff. `/quiet-diff off` brings the full diffs back.
- `/branch-diff [base]` opens a side pane with everything not yet pushed: the commits, the per-file stats and the full diff against the upstream branch (or `origin/main`), uncommitted changes included. Page with the buttons; `⟳ reload` refreshes it. The pane is not sent to Claude, so it costs no tokens.
- Claude Code's own `/diff` shows uncommitted changes and per-turn diffs; `/branch-diff` is for the whole branch before a push.

## What test-integrity does

When an Edit or Write to a test file (`test_*.py`, `*.spec.ts`, `tests/…`, `conftest.py`, `playwright.config.*`) would make tests weaker, you are asked first, in plain words:

- `@pytest.mark.skip`/`xfail`, `pytest.skip()`, `test.skip`, `test.fixme`, `xit`, `test.fail`;
- `.only` (the other tests silently stop running);
- added retries or `@pytest.mark.flaky`, a raised timeout or `test.slow()`;
- `assert True`, commented-out assertions, fewer assertions than before, deleted tests.

On Deny, Claude is told to fix the code under test, or to explain why the test is wrong and ask you. Honest changes to tests (new tests, changed expected values) go through without a question.

## What verify-gate does

It notes every code file Claude (or a subagent) edits and every test run (`pytest`, `playwright test`, `npm test`, …) and whether it passed, failures piped through `| tail` included. When an answer to a request in which Claude edited code or ran tests says the work is done ("fixed", "passes", "готово", "работает") while code changed after the last passing run, or the last run failed, a row appears above the prompt:

`Claude says it is done, but 2 files changed after the last passing test run  [Run the tests]`

The button asks Claude to run the tests that cover those files and fix what fails. The row goes away when you type your own reply. Nothing is added to Claude's context unless you press it.

## What loop-breaker does

- When the same command fails a third time in a row with the same error since your last message (`pytest -x`, `pytest -x 2>&1 | tail -20` count as the same; a different error counts as progress), Claude is told to stop re-running it, write down the error and its hypotheses, and try something else or ask you. You get a system notification.
- When an edit undoes an earlier edit of the same file, Claude is told it is going back and forth; on the second time you get a notification.

Both reset when you send a message.

## What review-brake does

It counts review rounds in a session: subagents started from the main conversation whose short description says review, ревью or audit (not "Fix the review findings"). Reviewers started in the same turn make one round; resumed agents and workflow agents are not counted.

- Each reviewer is asked to end its report with a line `VERDICT: CLEAN` or `VERDICT: REGRESSIONS`, and that line decides the round. Without it, the report's wording is used as a fallback.
- After two rounds in a row found regressions, the next time the main conversation starts patching code you get a question: **Continue** or **Stop and rethink**.
- From round 4 (`"reviewBrake": { "maxRounds": 3 }` in `~/.claude/claude-kit.json`), or after two bad rounds in a row, starting another review asks the same question.
- **Stop and rethink** tells Claude not to start another review or keep patching, but to write a short retrospective: what keeps coming back, why the fixes cause regressions, and two or three different approaches (narrow the scope, simplify or remove the fragile part, pin behaviour with tests first, accept a documented limitation), then ask you which one to take. Closing the question stops too; text typed instead goes to Claude.
- From round 2 a line above the prompt shows the count: `Review round 5 · 3 in a row found regressions · /reviews`. `/reviews` lists the rounds; `/reviews reset` starts over. `/clear` resets it too.

## What /grill-me does

`/grill-me` makes Claude interview you about a plan or design until every branch of the decisions is settled. It asks in rounds: each round holds the questions that can be answered now, each with Claude's recommended answer, and Claude looks up facts itself instead of asking you. It does nothing with the plan until you agree the picture is complete. Call it before a large task, when the plan is still in your head.

Claude does not start it on its own. `/grill-me` hands over to the `grilling` skill, which is installed next to it. Claude can start `grilling` by itself when you ask to be grilled.

Both are frozen copies of [mattpocock/skills](https://github.com/mattpocock/skills) (MIT). The commit they were taken from and the license are in [`skills/README.md`](skills/README.md). They change only when you update them in this repo.

## Status line

```
my-service · wt:flaky-login · Branch: fix/flaky-login · Uncommitted changes: 3 · api-endpoints · PR#42 · aws:acme-prod-admin
Opus high │ ▓▓▓▓▓▓░░░░ 63% │ $1.23 │ 5h ▰▰▱▱▱▱▱▱ 23% ↻ 1h30 │ 7d ▰▰▰▱▱▱▱▱ 41% ↻ 4d 6h
```

- A prod AWS profile is red, others are grey.
- On a personal subscription it shows the 5-hour and weekly limits, each as a bar with the share used and the time until it resets (`↻ 3h57`, `↻ 4d 6h`). Behind a company gateway with a spend limit: `spend $314/$1000 (31%) monthly`.
- Context and limits: green below 50%, yellow below 80%, red above.
- The count of uncommitted changes is cached for 15 seconds and hidden when there are none.

## Checks

```bash
claude plugin validate .                        # marketplace and mods
for p in plugins/*; do (cd "$p" && claude plugin test); done
echo '{}' | ./statusline/statusline.sh          # status line on empty input
```

## Uninstall

Run from the repo folder:

```bash
kit=$(pwd -P)
for p in prod-guard reply-quote commit-guard secrets-guard test-feedback done-notify ticket-context auto-format answer-mark agent-progress ask-form quiet-diff test-integrity verify-gate loop-breaker review-brake; do
  claude plugin uninstall "$p@gr-kit"
done
claude plugin marketplace remove gr-kit
dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
jq 'del(.statusLine)' "$dir/settings.json" > "$dir/settings.json.new" && cat "$dir/settings.json.new" > "$dir/settings.json" && rm "$dir/settings.json.new"
rm "$dir/statusline.sh" "$dir/claude-kit-installed.txt"
for s in "$kit"/skills/*/; do
  link="$dir/skills/$(basename "$s")"
  [ -L "$link" ] && [ "$(cd "$link" 2>/dev/null && pwd -P)" = "$kit/skills/$(basename "$s")" ] && rm "$link"
done
```

## If a mod does not load

- `claude --version` is below 2.1.287: update.
- On a work machine an admin can forbid user mods through managed settings (`allowManagedModsOnly`, `allowManagedHooksOnly`). The mod then shows as installed in `/plugin` but is not active. The status line still works.
- Running with `--safe-mode` / `--bare`, or `"disableAllHooks": true` in settings, turns mods off.
