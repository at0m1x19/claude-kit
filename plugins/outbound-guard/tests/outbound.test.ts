import { expect, test } from "claude-code/testing";
import { normalizeConfig } from "../hooks/rules.mjs";
import { mcpVerdict } from "../hooks/mcp.mjs";
import { isOutbound, judge, refusal } from "../hooks/outbound.mjs";

const config = normalizeConfig({});
const bash = (command: string) => ({ tool: "Bash", input: { command } });
const needs = (command: string, messages: string[] = []) => {
  const v = judge(bash(command), { config, messages, currentBranch: "feature/x" });
  return v.deny ? "deny" : v.needs.length > 0 ? "ask" : "allow";
};

test("local work never asks", async () => {
  for (const c of ["git commit -m 'Fix login'", "git reset --hard", "git branch -D old", "git clean -fdx", "git checkout -- .",
    "git stash drop", "git branch -f topic main", "git rebase -i main", "rm -rf build ~/tmp/x", "find . -name '*.pyc' -delete",
    "ENV=prod pytest tests/", "W=/Users/me/review2-prod-guard; git -C $W show HEAD", "cat .env", "aws s3 ls --profile prod"]) {
    expect(`${c} → ${needs(c)}`).toBe(`${c} → allow`);
    expect(`${c} → ${isOutbound(bash(c), { config })}`).toBe(`${c} → false`);
  }
});

test("anything that leaves the machine asks unless the user asked for it", async () => {
  for (const c of ["git push origin feature/x", "git -C repo push", "bash -c 'git push'", "gh pr create -t x -b y", "gh issue comment 3 -b hi",
    "glab mr create -t x", "orca linear comment ABC-1 --body ok", "curl -X POST https://hooks.slack.com/services/x -d @msg.json"]) {
    expect(`${c} → ${needs(c)}`).toBe(`${c} → ask`);
  }
  expect(needs("git push origin feature/x", ["запушь"])).toBe("allow");
  expect(needs("gh pr create -t x -b y", ["create a PR"])).toBe("allow");
  expect(needs("git push origin feature/x", ["не пушь пока"])).toBe("ask");
  expect(needs("gh issue create -t x", ["push"])).toBe("ask");
});

test("deploys, package publishes and prod cloud changes are not guarded", async () => {
  for (const c of ["npm publish", "docker push org/img:1", "aws s3 rm s3://b/k --profile acme-prod", "terraform apply",
    "kubectl delete pod x --context eks-prod", "./deploy.sh prod", "fly deploy", "vercel", "mvn deploy", "python -m twine upload dist/*",
    "psql -h prod-db -c 'drop table x'", "curl -X POST https://app.prod.example.com/api/x"]) {
    expect(`${c} → ${needs(c)}`).toBe(`${c} → allow`);
    expect(`${c} → ${isOutbound(bash(c), { config })}`).toBe(`${c} → false`);
  }
});

test("hard blocks: force-push to protected branches, mirror, root or home deletes", async () => {
  for (const c of ["git push --force origin main", "git push --mirror origin", "git push origin :main", "rm -rf ~", "find / -delete"]) {
    expect(`${c} → ${needs(c, ["push"])}`).toBe(`${c} → deny`);
  }
});

test("attribution and Cyrillic in what is recorded or sent are refused", async () => {
  expect(refusal("git commit -m 'Fix login\n\nCo-Authored-By: Claude <noreply@anthropic.com>'")).toContain("attribution");
  expect(refusal("git commit -m 'Починил логин'")).toContain("Cyrillic");
  expect(refusal("gh pr create -t 'Fix' -b 'Готово'")).toContain("Cyrillic");
  expect(refusal("git commit -m 'Fix login'")).toBe(null);
  expect(refusal("echo 'Готово'")).toBe(null);
});

test("a push warns about credentials and attribution in the unpushed commits", async () => {
  const token = `ghp_${"a".repeat(36)}`;
  const v = judge(bash("git push"), { config, messages: ["push"], currentBranch: "feature/x", pushed: { messages: "Fix", added: `+key = "${token}"` } });
  expect(v.needs.length).toBe(1);
  expect(v.needs[0].reason).toContain("GitHub token ghp_…aaaa");
  expect(v.needs[0].reason).not.toContain(token);
  expect(judge(bash("git push"), { config, messages: ["push"], pushed: { messages: "Fix login", added: "+const hi = \"Привет\"" } }).needs.length).toBe(0);
  expect(judge(bash("git push"), { config, messages: ["push"], pushed: { messages: "Починил логин", added: "" } }).needs[0].reason).toContain("Cyrillic");
  const attributed = { messages: "Fix login\n\nCo-Authored-By: Claude <noreply@anthropic.com>", added: "" };
  expect(judge(bash("git push"), { config, messages: ["push"], pushed: attributed }).needs[0].reason).toContain("AI attribution");
});

test("MCP: reads, local servers and listed own-data edits pass; every other write asks", async () => {
  for (const t of ["mcp__claude_ai_Google_Calendar__list_events", "mcp__claude_ai_Figma__get_screenshot", "mcp__claude_ai_Claude_Docs__export",
    "mcp__claude_ai_Gmail__authenticate", "mcp__cmux-cua__click", "mcp__claude-in-chrome__navigate", "mcp__claude_ai_Figma__use_figma",
    "mcp__claude_ai_Figma__send_code_to_figma", "mcp__claude_ai_Figma__send_code_connect_mappings", "mcp__claude_ai_Claude_Docs__batch",
    "mcp__claude_ai_Claude_Docs__update", "mcp__claude_ai_Claude_Docs__delete",
    "mcp__claude_ai_Gmail__create_draft", "mcp__claude_ai_Gmail__create_reply_draft",
    "mcp__claude_ai_Quizlet__generate-flashcards"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → allow`);
  }
  for (const t of ["mcp__claude_ai_Google_Calendar__create_event", "mcp__claude_ai_Google_Calendar__delete_event",
    "mcp__claude_ai_Google_Calendar__respond_to_event", "mcp__claude_ai_Gmail__send_draft", "mcp__claude_ai_Gmail__send_message",
    "mcp__claude_ai_Gmail__label_messages", "mcp__claude_ai_Google_Drive__share_file", "mcp__claude_ai_Google_Drive__send_file",
    "mcp__claude_ai_Google_Drive__create_permission", "mcp__claude_ai_Figma__post_comment", "mcp__slack__send_message", "mcp__jira__create_issue",
    "mcp__new_connector__save_note", "mcp__claude_ai_Google_Drive__create_file", "mcp__claude_ai_Figma__constructor",
    "mcp__claude_ai_Gmail__toString", "mcp__constructor__call"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → ask`);
  }
  expect(mcpVerdict("mcp__slack__send_message", true)).toBe("allow");
  expect(mcpVerdict("mcp__notes__save_note", undefined, ["notes"])).toBe("allow");
  expect(mcpVerdict("mcp__notes__save_note", undefined, undefined, ["mcp__notes__save_note"])).toBe("allow");
  expect(mcpVerdict("mcp__notes__delete_note", undefined, undefined, ["mcp__notes__*"])).toBe("allow");
  expect(mcpVerdict("mcp__notes__delete_note", undefined, undefined, ["mcp__notes__save_note"])).toBe("ask");
  for (const pattern of ["*", "mcp__*", "mcp__slack*", "mcp__slack__send*"]) {
    expect(`${pattern} → ${mcpVerdict("mcp__slack__send_message", undefined, undefined, [pattern])}`).toBe(`${pattern} → ask`);
  }
  expect(mcpVerdict("mcp__slack_prod__send_message", undefined, undefined, ["mcp__slack__*"])).toBe("ask");
});

test("MCP own data: Claude Docs asks only for comments and thread replies", async () => {
  const v = (t: string, input?: object) => mcpVerdict(t, undefined, undefined, undefined, input);
  let deep: object = { payload: "x" };
  for (let i = 0; i < 70; i += 1) deep = { a: deep };
  expect(v("mcp__claude_ai_Claude_Docs__update", deep)).toBe("ask");
  expect(v("mcp__claude_ai_Claude_Docs__create", { object: "utterance", payload: "hi" })).toBe("ask");
  expect(v("mcp__claude_ai_Claude_Docs__batch", { batch: [{ verb: "create", object: "utterance" }] })).toBe("ask");
  expect(v("mcp__claude_ai_Claude_Docs__update", { answering: "r1", payload: "x" })).toBe("ask");
  expect(v("mcp__claude_ai_Claude_Docs__update", { answering: 12, payload: "x" })).toBe("ask");
  expect(v("mcp__claude_ai_Claude_Docs__create", { object: "node", payload: {} })).toBe("allow");
  expect(v("mcp__claude_ai_Claude_Docs__batch", { container: { create: { doc: { blocks: { me: { type: "mention", user: "alice@x.y" } } } } } })).toBe("allow");
  expect(v("mcp__claude_ai_Claude_Docs__batch", { batch: [{ payload: { blocks: { tab: { type: "mention", ref: "file/afc001d0" } } } }] })).toBe("allow");
  expect(v("mcp__claude_ai_Claude_Docs__batch", { container: { create: { doc: { blocks: { d: { type: "date", value: "x" } } } } } })).toBe("allow");
  expect(v("mcp__claude_ai_Claude_Docs__batch", { container: { create: { doc: { blocks: { me: { type: "mention", user: "me" } } } } } })).toBe("allow");
  expect(v("mcp__claude_ai_Claude_Docs__update", { payload: { ops: [{ with: { from: { content: "Owner <mention user='u42' self='true'/>" } } }] } })).toBe("allow");
  let cell: object = { type: "paragraph", content: [{ type: "text", text: "Oct 6" }] };
  for (let i = 0; i < 6; i += 1) cell = { type: "cell", content: [cell] };
  const table = { ref: { object: "node", id: "n" }, payload: { ops: [{ op: "insert", source: { as: "blocks", from: { kind: "inline", content: [cell] } } }] } };
  expect(v("mcp__claude_ai_Claude_Docs__update", table)).toBe("allow");
  expect(v("mcp__claude_ai_Claude_Docs__batch", { batch: [table] })).toBe("allow");
  expect(v("mcp__claude_ai_Claude_Docs__delete", { ref: { object: "utterance", id: "u1" } })).toBe("allow");
});

test("MCP: read-led names with plural nouns stay reads", async () => {
  for (const t of ["mcp__github__list_changes", "mcp__linear__list_project_updates", "mcp__jira__get_recent_changes", "mcp__slack__get_shares"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → allow`);
  }
});

test("an approval in words covers only that action: push or a PR/issue post, nothing else", async () => {
  for (const c of ["gh repo delete o/r --yes", "gh secret set X", "gh pr merge 1 --admin", "gh release create v1",
    "curl -X POST https://hooks.slack.com/services/x -d {}", "glab mr merge 3", "git send-email a.patch",
    "gh repo deploy-key add k.pub", "glab ci run", "curl $SLACK_WEBHOOK -d '{}'", "curl -X POST https://acme.webhook.office.com/x -d {}"]) {
    expect(`${c} → ${needs(c, ["create a PR and push"])}`).toBe(`${c} → ask`);
  }
  expect(needs("gh pr create -t x -b y", ["create a PR and push"])).toBe("allow");
  expect(needs("gh issue comment 3 -b ok", ["post it"])).toBe("allow");
  expect(needs("git push origin feature/x", ["create a PR and push"])).toBe("allow");
  expect(needs("mvn test")).toBe("allow");
  expect(needs("docker compose up")).toBe("allow");
});

test("find with a name filter under home is allowed; without one it is blocked", async () => {
  expect(needs("find ~ -name '*.pyc' -delete")).toBe("allow");
  expect(needs("find ~ -delete")).toBe("deny");
});

test("MCP names: camelCase and prefixed reads pass, compound writes ask, each tool is its own approval", async () => {
  for (const t of ["mcp__atlassian__getJiraIssue", "mcp__atlassian__searchJiraIssuesUsingJql", "mcp__slack__slack_read_channel", "mcp__notion__notion-fetch"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → allow`);
  }
  for (const t of ["mcp__x__find_and_replace", "mcp__x__get_or_create_channel", "mcp__x__export_to_drive", "mcp__x__suggest_edits", "mcp__x__check_in"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → ask`);
  }
  const draft = judge({ tool: "mcp__mail__create_draft", input: {} }, { config }).needs[0].key;
  const send = judge({ tool: "mcp__mail__send_draft", input: {} }, { config }).needs[0].key;
  expect(draft).not.toBe(send);
});

test("sends through query strings, self-hosted trackers, tracker variables and more glab commands ask", async () => {
  for (const c of [`curl "https://slack.com/api/chat.postMessage?channel=C&text=hi"`, `curl "https://api.telegram.org/bot1/sendMessage?chat_id=1&text=hi"`,
    "curl https://slack.com/api/chat.update?ts=1", `curl -X POST "$JIRA_URL/rest/api/2/issue/A-1/comment" -d x`,
    "curl -X POST https://jira.acme.com/rest/api/2/issue/A-1/comment -d x", `curl -X POST "$GITHUB_API_URL/repos/o/r/issues" -d x`,
    "glab mr delete 5", "glab issue reopen 3", "glab mr rebase 3", "glab release upload v1 f", "glab incident note 1 -m x", "glab variable set X 1"]) {
    expect(`${c} → ${needs(c)}`).toBe(`${c} → ask`);
  }
  for (const c of [`curl "https://slack.com/api/conversations.history?channel=C"`, "curl https://acme.atlassian.net/rest/api/2/issue/A-1/comment",
    `curl "https://acme.atlassian.net/rest/api/2/search?jql=order+by+created"`, "curl -X POST localhost:3000/api -d x", "glab mr list"]) {
    expect(`${c} → ${needs(c)}`).toBe(`${c} → allow`);
    expect(`${c} → ${isOutbound(bash(c), { config })}`).toBe(`${c} → false`);
  }
});

test("a force-push through an inline alias is judged like git push", async () => {
  expect(needs("git -c alias.x=push x --force origin main", ["push"])).toBe("deny");
  expect(needs("git -c alias.x=push x --force origin feature/y", ["push"])).toBe("ask");
});

test("Cyrillic is refused in ticket CLI text, glab descriptions, merge subjects and form fields", async () => {
  for (const c of [`orca linear comment ABC-1 --body "Готово"`, `jira issue comment add A-1 "Готово"`, `glab mr create --description="Привет"`,
    `gh pr merge 1 --subject "Привет"`, `curl -X POST https://hooks.slack.com/x --data-urlencode "text=Привет"`]) {
    expect(`${c} → ${refusal(c) ? "refused" : "passed"}`).toBe(`${c} → refused`);
  }
  expect(refusal("orca linear comment ABC-1 --body ok")).toBe(null);
});

test("forge edits beyond create/comment always ask", async () => {
  for (const c of ["gh pr review 5 --approve", "gh pr edit 3 --base main", "gh issue create -R other/repo -t x"]) {
    expect(`${c} → ${needs(c, ["create a PR and push"])}`).toBe(`${c} → ask`);
  }
  const a = judge(bash(`gh api graphql -f query="mutation { resolveReviewThread(input:{}) { x } }"`), { config }).needs[0].key;
  const b = judge(bash(`gh api graphql -f query="mutation { mergePullRequest(input:{}) { x } }"`), { config }).needs[0].key;
  expect(a).not.toBe(b);
});

test("MCP: a read verb first stays a read even with a write-like noun", async () => {
  for (const t of ["mcp__github__get_commit", "mcp__github__list_commits", "mcp__github__get_pull_request_comments", "mcp__gitlab__get_merge_request",
    "mcp__gmail__list_drafts", "mcp__github__list_workflow_runs"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → allow`);
  }
  for (const t of ["mcp__github__resolve_review_thread", "mcp__sentry__resolve_issue", "mcp__x__fetch_then_send", "mcp__github__merge_pull_request"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → ask`);
  }
});
