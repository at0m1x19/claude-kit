# claude-kit

A personal kit for Claude Code:

- **status line**: two lines at the bottom of every session (repo, branch or worktree, PR, AWS profile; model, context, cost, subscription limits or gateway spend);
- **prod-guard**: a mod that holds risky Bash commands before they run;
- **reply-quote**: a mod for replying to parts of Claude's answer: paste a piece into the prompt, get a quote, and write your comment under it.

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
3. Adds the repo folder as the `gr-kit` marketplace and installs `prod-guard@gr-kit` and `reply-quote@gr-kit` from it.

Flags: `--no-statusline` (mods only), `--no-mods` (status line only).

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
| `safeRmPaths` | `rm -rf` on these paths goes through without a question (test artifacts, caches). Names without a leading `/` only apply inside the session folder, so `rm -rf ~/Documents/reports` still asks. |

After editing the file in an open session, run `/guard reload`. The status line picks it up on its own.

## What prod-guard does

| Decision | Examples |
|---|---|
| **Block** (the command does not run; Claude gets an explanation) | force-push to `main`/`master`/`release/*`; deleting a protected branch on the remote (`git push --delete origin main`, `git push origin :main`); `git push --mirror`; destructive `aws` calls on a prod profile (`delete-*`, `terminate-*`, `stop-*`, `s3 rm/mv/rb`, `s3 sync --delete`, etc.); `rm -rf ~` or `/` |
| **Ask** (the session waits: in agent view it shows under *Needs input*, plus a system notification) | force-push to other branches; deleting other branches on the remote; `git branch -D`; `git reset --hard`; `git clean -f`; `git checkout -f`, `git checkout -- <files>`, `git restore <files>`; `git stash drop/clear`; `rm -r` outside safe paths; changing `aws` calls on a prod profile; `ENV=prod pytest`, `BASE_URL=https://<prod> npx playwright test`; `curl -X POST/PUT/DELETE` against prod; `terraform apply/destroy`; `kubectl delete/apply` on a prod context |
| **Allow** | everything else, including reads from prod (`curl` GET, `aws ... describe/list/get`, `aws logs tail`) |

The AWS profile is taken from `--profile`, from `AWS_PROFILE`/`AWS_DEFAULT_PROFILE` before the command, from an earlier `export AWS_PROFILE=...` in the same command, or from the session environment.

If you answer "Run", the command then goes through Claude Code's normal permission check, so you may be asked a second time. Any other answer (including free text) cancels the command. If the mod itself breaks, the command does not run (fail closed).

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

## Status line

```
my-service · wt:flaky-login · fix/flaky-login*3 · api-endpoints · PR#42 · aws:acme-prod-admin
Opus high │ ▓▓▓▓▓▓░░░░ 63% │ $1.23 │ 5h 23% (1h30) · 7d 41%
```

- A prod AWS profile is red, others are grey.
- On a personal subscription it shows the 5h and 7d limits (and the time until the 5h reset). Behind a company gateway with a spend limit: `spend $314/$1000 (31%) monthly`.
- Context and limits: green below 50%, yellow below 80%, red above.
- The count of changed files (`*3`) is cached for 15 seconds.

## Checks

```bash
claude plugin validate .                        # marketplace and mods
(cd plugins/prod-guard && claude plugin test)   # 21 tests
(cd plugins/reply-quote && claude plugin test)  # 14 tests
echo '{}' | ./statusline/statusline.sh          # status line on empty input
```

## Uninstall

```bash
claude plugin uninstall prod-guard@gr-kit
claude plugin uninstall reply-quote@gr-kit
claude plugin marketplace remove gr-kit
jq 'del(.statusLine)' ~/.claude/settings.json > /tmp/s && mv /tmp/s ~/.claude/settings.json
rm ~/.claude/statusline.sh
```

## If a mod does not load

- `claude --version` is below 2.1.287: update.
- On a work machine an admin can forbid user mods through managed settings (`allowManagedModsOnly`, `allowManagedHooksOnly`). The mod then shows as installed in `/plugin` but is not active. The status line still works.
- Running with `--safe-mode` / `--bare`, or `"disableAllHooks": true` in settings, turns mods off.
