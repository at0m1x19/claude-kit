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
});

test("MCP: reads, local servers and listed own-data edits pass; every other write asks", async () => {
  for (const t of ["mcp__claude_ai_Google_Calendar__list_events", "mcp__claude_ai_Figma__get_screenshot", "mcp__claude_ai_Claude_Docs__export",
    "mcp__claude_ai_Gmail__authenticate", "mcp__cmux-cua__click", "mcp__claude-in-chrome__navigate", "mcp__claude_ai_Figma__use_figma",
    "mcp__claude_ai_Figma__send_code_to_figma", "mcp__claude_ai_Figma__send_code_connect_mappings", "mcp__claude_ai_Claude_Docs__batch",
    "mcp__claude_ai_Claude_Docs__update", "mcp__claude_ai_Claude_Docs__delete", "mcp__claude_ai_Google_Calendar__create_event",
    "mcp__claude_ai_Gmail__create_draft", "mcp__claude_ai_Gmail__create_reply_draft",
    "mcp__claude_ai_Quizlet__generate-flashcards"]) {
    expect(`${t} → ${mcpVerdict(t)}`).toBe(`${t} → allow`);
  }
  for (const t of ["mcp__claude_ai_Google_Calendar__respond_to_event", "mcp__claude_ai_Gmail__send_draft", "mcp__claude_ai_Gmail__send_message",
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

test("MCP own data: calendar guests, other calendars and notifications; Docs comments only", async () => {
  const cal = "mcp__claude_ai_Google_Calendar__";
  const v = (t: string, input?: object) => mcpVerdict(t, undefined, undefined, undefined, input);
  expect(v(`${cal}create_event`, { summary: "Focus", attendees: [], guestPermissions: { guestsCanModify: true }, notificationLevel: "ALL" })).toBe("allow");
  expect(v(`${cal}create_event`, { summary: "Sync", attendees: [{ email: "a@b.c" }] })).toBe("ask");
  expect(v(`${cal}create_event`, { summary: "Sync", attendeeEmails: ["a@b.c"] })).toBe("ask");
  expect(v(`${cal}update_event`, { eventId: "1", addedAttendeeEmails: ["a@b.c"], notificationLevel: "NONE" })).toBe("ask");
  expect(v(`${cal}update_event`, { eventId: "1", startTime: "2026-12-01T10:00:00" })).toBe("ask");
  expect(v(`${cal}update_event`, { eventId: "1", summary: "x", notificationLevel: "NONE" })).toBe("allow");
  expect(v(`${cal}delete_event`, { eventId: "1" })).toBe("ask");
  expect(v(`${cal}delete_event`, { eventId: "1", notificationLevel: "NONE" })).toBe("allow");
  expect(v(`${cal}delete_event`, { eventId: "1", sendUpdates: "none" })).toBe("ask");
  expect(v(`${cal}delete_event`, { eventId: "1", notificationLevel: "EXTERNAL_ONLY" })).toBe("ask");
  expect(v(`${cal}update_event`, { eventId: "1", startTime: "x", notificationLevel: "ALL", guestPermissions: { notificationLevel: "NONE" } })).toBe("ask");
  let deep: object = { summary: "x" };
  for (let i = 0; i < 70; i += 1) deep = { a: deep };
  expect(v(`${cal}create_event`, deep)).toBe("ask");
  expect(v(`${cal}create_event`, { summary: "Focus", calendarId: "primary" })).toBe("allow");
  expect(v(`${cal}create_event`, { summary: "Focus", calendarId: "team@corp.com" })).toBe("ask");
  expect(v(`${cal}update_event`, { eventId: "1", calendarId: "boss@corp.com", notificationLevel: "NONE" })).toBe("ask");
  expect(v(`${cal}delete_event`)).toBe("ask");
  expect(v("mcp__claude_ai_Claude_Docs__create", { object: "utterance", payload: "hi" })).toBe("ask");
  expect(v("mcp__claude_ai_Claude_Docs__batch", { batch: [{ op: "create", object: "utterance" }] })).toBe("ask");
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
  const missing = judge({ tool: `${cal}delete_event`, input: { eventId: "1" } }, { config });
  expect(missing.deny).toContain("notificationLevel is not set");
  expect(judge({ tool: `${cal}update_event`, input: { eventId: "1", summary: "x" } }, { config }).deny).toContain("NONE");
  expect(judge({ tool: `${cal}delete_event`, input: { eventId: "1", notificationLevel: "ALL" } }, { config }).needs[0].reason)
    .toContain("notificationLevel is NONE");
  expect(judge({ tool: `${cal}delete_event`, input: { eventId: "1", notificationLevel: "NONE" } }, { config }).needs.length).toBe(0);
  expect(judge({ tool: `${cal}create_event`, input: { summary: "x" } }, { config }).needs.length).toBe(0);
  expect(judge({ tool: `${cal}respond_to_event`, input: {} }, { config }).needs[0].reason).not.toContain("notificationLevel");
  expect(judge({ tool: "mcp__slack__prevent_event_update", input: {} }, { config }).needs[0].reason).not.toContain("notificationLevel");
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
