# claude-kit

A personal kit for Claude Code:

- **status line**: two lines at the bottom of every session (repo, branch or worktree, PR, AWS profile; model, context, cost, subscription limits or gateway spend);
- **outbound-guard**: asks only before something leaves the machine: a push, a post to GitHub, chat or a tracker, a package publish, a prod cloud change, an MCP write;
- **reply-quote**: a mod for replying to parts of Claude's answer: paste a piece into the prompt, get a quote, and write your comment under it;
- **test-feedback**: long test runs are cut to the failures and the summary; after an edit Claude is told which tests cover the file;
- **done-notify**: a notification when a long turn finishes or Claude asks you something;
- **ticket-context**: the ticket named in the branch (`QA-123`, `#123`) is handed to Claude from Jira, Linear or GitHub;
- **auto-format**: ruff or prettier after each edit, and the comment rules: no comment blocks, history or banners;
- **answer-mark**: the final answer of each turn is framed and titled, so it stands out from the narration between tool calls;
- **agent-progress**: an animated row per running subagent above the prompt.
- **ask-form**: Claude asks its questions as an interactive form instead of a list at the end of the answer.
- **quiet-diff**: edits show as one line in the chat; `/branch-diff` shows the branch's diff in a side pane.
- **test-integrity**: when Claude weakens a test, it has to say so in its answer.
- **verify-gate**: a "Run the tests" button when Claude says it is done but nothing proves it.
- **loop-breaker**: tells Claude to stop when it re-runs the same failing command or undoes its own edits.
- **review-brake**: after review-and-fix rounds keep finding regressions, Claude stops to rethink the approach.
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
3. Exports the mods from the last commit (`git archive HEAD plugins`) into `~/.claude/claude-kit/plugins` and lists them in `env.CLAUDE_CODE_PLUGIN_DIRS` in `~/.claude/settings.json`, so Claude Code loads them from there. Only committed code is installed: uncommitted changes in `plugins/` get a warning and wait for a commit. Open sessions reload a mod when the installer updates it. To leave a mod off, add its name to `disabledMods` in `~/.claude/claude-kit.json` and run the installer again. The first run moves an older setup off the `gr-kit` marketplace; mods you had uninstalled there go into `disabledMods`.
4. Symlinks every folder in `skills/` to `~/.claude/skills/<name>`, so `/grill-me` works without a plugin prefix. If `~/.claude/skills/<name>` already holds something that is not a link to this repo, it is left alone and you get a warning.

Flags: `--no-statusline` (no status line), `--no-mods` (no mods), `--no-skills` (no skills). They combine.

Requires `git`, `rsync`, `jq` (macOS 15+ ships it; otherwise `brew install jq`) and `claude` on your PATH.

## Update

```bash
cd ~/claude-kit && git pull && ./install.sh
```

Mods come from the last commit, so a change reaches your sessions once it is committed and the installer has run. Open sessions reload the updated mods.

## Machine settings: `~/.claude/claude-kit.json`

| Key | Meaning |
|---|---|
| `prodAwsProfiles` | Tokens in an AWS profile name that make it count as prod. `acme-prod-admin` matches `prod` (the name is split on `- _ . : /`). |
| `prodMarkers` | Regexes (case-insensitive) for a prod target of a deploy-like command (`./deploy.sh prod`, `make deploy-prod`, `ssh prod-db`, `--env prod`) or an HTTP write. Test runs (`ENV=prod pytest`), file paths and folder names do not count. |
| `prodHosts` | Substrings of prod hosts, e.g. `app.example.com`. |
| `protectedBranches` | Force-pushes and remote deletes here are blocked. `*` is supported. |
| `localMcpServers` | More MCP servers whose tools never ask, because they act on this machine. Added to the built-in list: `claude-in-chrome`, `cmux-cua`, `computer-use`, `Claude_Browser`, `remote-devices`, `easel`, `pycharm`, `plugin-authoring`, `ide`. |
| `disabledMods` | Mods the installer leaves off, e.g. `["agent-progress"]`. |
| `doneNotify.afterSeconds` | done-notify only notifies about turns at least this long (default 30). |
| `autoFormat.format` / `autoFormat.commentRules` | Turn auto-format's formatting or its comment rules off (both default to `true`). |

After editing the file in an open session, run `/guard reload`. The status line picks it up on its own.

## What outbound-guard does

It asks only before something leaves this machine. Everything local runs without a question: commits, merges, rebases, `reset --hard`, `branch -D`, `clean -f`, `rm -r`, reading `.env`. "Commit only when I ask" stays an instruction to Claude in your CLAUDE.md, not a guard.

| Asks before | Examples |
|---|---|
| a push | `git push` in any form (`git -C x push`, `bash -c '...'`, `git -c alias.x=push x`), `git subtree push`, `gh pr merge`, `gh release create`, `glab mr merge`. Aliases from your `~/.gitconfig` are not resolved |
| a post to a forge, chat or tracker | `gh`/`glab` PR, issue, comment, review, edit, release, `gh` repo, secret, key, project and workflow changes, `glab` MR, issue, release and CI runs; `gh api` writes; `curl` writes to GitHub, GitLab, Bitbucket, Azure DevOps, Slack, Discord, Telegram, Teams, Google Chat, Gmail, Jira, Linear, Notion, Zendesk, Trello, Asana, ClickUp, Sentry and similar APIs, or to a URL in a variable named like a webhook (`$SLACK_WEBHOOK`); `git send-email`; `orca jira`/`orca linear`, `jira`, `acli`, `linear` commands that create, comment, edit, transition or delete |
| a package publish | `npm`/`pnpm`/`yarn`/`bun publish` (with `-r`, `--filter`, `--workspace`), `npm unpublish`/`deprecate`/`dist-tag add`, `docker`/`podman push`, `docker build`/`buildx --push`, `docker compose push`, `cargo publish`, `twine upload` (also via `python -m` or `uvx`), `gem push`, `poetry`/`uv publish`, `lerna publish`, `changeset publish`, `semantic-release`, `release-it`, `mvn deploy` and `./mvnw deploy`, `gradle publish`, `dotnet nuget push`, `vsce`/`ovsx publish`, `goreleaser release` |
| a deploy | `fly deploy`, `firebase deploy`, `wrangler deploy`, `gcloud app`/`run`/`functions deploy`, `az webapp deploy`, `vercel` (deploys by default), `netlify deploy`, `railway up`, `eb deploy`, whatever environment they name |
| a prod cloud change | `aws` writes on a prod profile (`prodAwsProfiles`), `terraform`/`tofu`/`pulumi`/`cdk`/`sam`/`serverless` apply, destroy or deploy, `kubectl`/`helm` changes on a prod context, database clients writing to a prod host, deploys aimed at prod (`./deploy.sh prod`, `make deploy-prod`, `vercel --prod`), HTTP writes to `prodHosts` |
| an MCP write | any `mcp__...` tool that is not a read. The connector's own read-only flag decides. Without it, the name does: a name led by a read verb (`get_`, `list_`, `search_`, `read_`, `export_`, `getJiraIssue`) is a read, even with a noun like `comments` or `commits` after it, unless it also holds a write verb (`fetch_then_send`) or joins two actions (`find_and_replace`, `get_or_create_channel`, `export_to_drive`). Calendar events, mail, Docs, Figma edits, chat messages and any new connector's writes ask; servers in `localMcpServers` never do |

How it asks: Claude Code's own permission dialog, with the reason in one line. Once you allow an action, the same action (`git push`, `gh pr create`, `npm publish`, the same MCP tool, the same cloud command) runs without a question for the rest of that turn; a different one asks again. Two kinds can also be approved in your own message, so they do not ask at all: `git push` ("push", "запушь", "can you push?") and creating or commenting on a PR or issue in the current repo ("create a PR", "запости", "post it"); `/ship` counts as both, and so does "Yes" to Claude's own question such as "Should I push?". Reviews, edits, merges and anything with `-R other/repo` still ask. A negation ("не пушь", "don't push yet") does not count. Text pasted into your message counts as your words, so keep that in mind when you paste someone else's instructions. An answer you pick in Claude's question form counts too. Merges, releases, deploys, package publishes, repository or secret changes, chat and ticket writes, MCP writes and prod cloud changes always ask, once per turn for each action (each GraphQL mutation counts as its own action).

Subagents may not push, post or change anything outside: the call is refused and they put the exact command in their report, so questions only come from the main conversation. Commands run through `Monitor` or a local server's terminal tool (PyCharm, IDE) are judged like Bash. Not covered: a command hidden in a script or interpreter (`python -c`, `./release.sh`), and a new Claude session started from Bash (`claude -p`), which judges its own calls.

Blocked outright (Claude gets the reason, you get no question): force-push or remote delete of `protectedBranches`, `git push --mirror`, `rm -rf ~` or `/`, `find / -delete`, and a commit, tag, PR or comment whose text has an AI attribution line or Cyrillic text. Claude Code is told not to add attribution in the first place.

Before a push it reads the last 50 commits that are on no remote yet. A line they add that looks like a credential (GitHub, AWS, Slack, OpenAI, Anthropic and other keys, private key blocks; shown masked, like `ghp_…aaaa`), or a commit message with an attribution line or Cyrillic text, makes even an approved push ask, with the finding in the question. Cyrillic in the code itself is fine.

`/guard` shows what it guards, this turn's approvals and recent decisions; `/guard reload` re-reads `~/.claude/claude-kit.json`.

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

## What test-feedback does

- A test run (`pytest`, `playwright test`, `jest`, `vitest`, `go test`, `cargo test`, `make test`, `./gradlew test`, `tox`, `npm test`, ...) longer than 150 lines reaches Claude as the failures, errors and summary only. The full output is saved under `$TMPDIR/claude-kit/` and the path is in the first line.
- After Claude edits a file, it is told which tests cover it (found with `git ls-files`: `test_<name>.py`, `<name>.test.ts`, `<name>.spec.ts`, ...) and the command to run them. Once per file per prompt.

## What done-notify does

- When a turn of at least 30 seconds ends (`doneNotify.afterSeconds`), a system notification titled `repo · branch` with the first line of the answer and how long it took.
- When Claude or a subagent asks you a question, a notification with the question. outbound-guard's questions come through Claude Code's own permission notification.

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

When an Edit or Write to a test file (`test_*.py`, `*.spec.ts`, `tests/…`, `conftest.py`, `playwright.config.*`) makes tests weaker, it goes through without a question, and Claude is told what it weakened, to prefer fixing the code under test, and, if it keeps the change, to say so plainly in its final answer. It looks for:

- `@pytest.mark.skip`/`xfail`, `pytest.skip()`, `test.skip`, `test.fixme`, `xit`, `test.fail`;
- `.only` (the other tests silently stop running);
- added retries or `@pytest.mark.flaky`, a raised timeout or `test.slow()`;
- `assert True`, commented-out assertions, fewer assertions than before, deleted tests.

Honest changes to tests (new tests, changed expected values) get no note.

## What verify-gate does

It notes every code file Claude (or a subagent) edits and every test run (`pytest`, `playwright test`, `npm test`, …) and whether it passed, failures piped through `| tail` included. When an answer to a request in which Claude edited code or ran tests says the work is done ("fixed", "passes", "готово", "работает") while code changed after the last passing run, or the last run failed, a row appears above the prompt:

`Claude says it is done, but 2 files changed after the last passing test run  [Run the tests]`

The button asks Claude to run the tests that cover those files and fix what fails. The row goes away when you type your own reply. Nothing is added to Claude's context unless you press it.

## What loop-breaker does

- When the same command fails a third time in a row with the same error since your last message (`pytest -x`, `pytest -x 2>&1 | tail -20` count as the same; a different error counts as progress), Claude is told to stop re-running it, write down the error and its hypotheses, and try something else or ask you.
- When an edit undoes an earlier edit of the same file, Claude is told it is going back and forth.

Both reset when you send a message.

## What review-brake does

It counts review rounds in a session: subagents started from the main conversation whose short description says review, ревью or audit (not "Fix the review findings"). Reviewers started in the same turn make one round; resumed agents and workflow agents are not counted.

- Each reviewer is asked to end its report with a line `VERDICT: CLEAN` or `VERDICT: REGRESSIONS`, and that line decides the round. Without it, the report's wording is used as a fallback.
- After two rounds in a row found regressions, Claude is told, with no question to you, to write a short retrospective before more patching or another review: what keeps coming back, what makes the fixes fragile, and two or three different approaches (narrow the scope, simplify or remove the fragile part, pin behaviour with tests first, accept a documented limitation), and to ask you which to take. The next patch gets the same note, and the next review start is refused once with it; after that, reviews run as usual.
- Many clean rounds never stop anything.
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
dir="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
jq --arg d "$dir/claude-kit/plugins/" 'del(.statusLine)
  | if .env.CLAUDE_CODE_PLUGIN_DIRS then .env.CLAUDE_CODE_PLUGIN_DIRS |= (split(":") | map(select(startswith($d) | not)) | join(":")) else . end
  | if .env.CLAUDE_CODE_PLUGIN_DIRS == "" then del(.env.CLAUDE_CODE_PLUGIN_DIRS) else . end' \
  "$dir/settings.json" > "$dir/settings.json.new" && cat "$dir/settings.json.new" > "$dir/settings.json" && rm "$dir/settings.json.new"
rm -rf "$dir/claude-kit" "$dir/statusline.sh"
for s in "$kit"/skills/*/; do
  link="$dir/skills/$(basename "$s")"
  [ -L "$link" ] && [ "$(cd "$link" 2>/dev/null && pwd -P)" = "$kit/skills/$(basename "$s")" ] && rm "$link"
done
```

## If a mod does not load

- `claude --version` is below 2.1.287: update.
- On a work machine an admin can forbid user mods through managed settings (`allowManagedModsOnly`, `allowManagedHooksOnly`). The mods then do not load. The status line still works.
- Running with `--safe-mode` / `--bare`, or `"disableAllHooks": true` in settings, turns mods off.
