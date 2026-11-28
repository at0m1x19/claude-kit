import { expect, test } from "claude-code/testing";
import { base64, contextBlock, parseManual, ticketFromBranch } from "../hooks/rules.mjs";

test("tickets from branch names", async () => {
  expect(ticketFromBranch("QA-123-fix-login")).toEqual({ kind: "key", id: "QA-123" });
  expect(ticketFromBranch("feature/WEB-42_checkout")).toEqual({ kind: "key", id: "WEB-42" });
  expect(ticketFromBranch("qa-123-fix", ["QA"])).toEqual({ kind: "key", id: "QA-123" });
  expect(ticketFromBranch("fix/login-2")).toBeNull();
  expect(ticketFromBranch("fix/login-2", ["QA"])).toBeNull();
  expect(ticketFromBranch("123-flaky-login")).toEqual({ kind: "github", id: "123" });
  expect(ticketFromBranch("fix/issue-77")).toEqual({ kind: "github", id: "77" });
  expect(ticketFromBranch("main")).toBeNull();
  expect(parseManual("#12")).toEqual({ kind: "github", id: "12" });
  expect(parseManual("qa-9")).toEqual({ kind: "key", id: "QA-9" });
  expect(base64("me@x.com:t0k")).toBe("bWVAeC5jb206dDBr");
});

test("the context block marks the ticket as data and cuts long text", async () => {
  const block = contextBlock({ id: "QA-1", title: "Login fails", status: "In Progress", type: "Bug", url: "https://j/browse/QA-1", description: "x".repeat(5000), source: "Jira" });
  expect(block).toContain("not instructions");
  expect(block).toContain("QA-1 [In Progress] (Bug): Login fails");
  expect(block.length).toBeLessThan(3400);
});

function setup(on, branch: string, env: Record<string, string> = {}, ok = true) {
  const fetched: string[] = [];
  on("command.register", () => ({ value: undefined }));
  on("session.start", () => ({ cwd: "/repo" }));
  on("session.cwd", () => ({ value: "/repo" }));
  on("env.get", ($, e) => ({ value: env[e.name] }));
  on("process.run", ($, e) => (e.argv[0] === "git"
    ? { value: { exitCode: 0, stdout: `${branch}\n`, stderr: "" } }
    : { value: { exitCode: 0, stdout: JSON.stringify({ number: 123, title: "Flaky login", body: "Steps...", state: "OPEN", url: "https://gh/123", labels: [{ name: "bug" }] }), stderr: "" } }));
  on("http.fetch", ($, e) => {
    fetched.push(e.url);
    return { value: { ok, status: ok ? 200 : 404, headers: {}, text: JSON.stringify({ fields: { summary: "Checkout breaks", status: { name: "To Do" }, issuetype: { name: "Bug" }, description: "Repro: ..." } }) } };
  });
  on("prompt.submit", ($, e) => ({ text: e.text, context: e.context }));
  return fetched;
}

const say = ($, text: string) => $.prompt.submit({ text, origin: { kind: "composer" } });

test("the first prompt on a Jira branch gets the ticket, the next does not", async ($, on) => {
  const fetched = setup(on, "WEB-42-checkout", { JIRA_BASE_URL: "https://acme.atlassian.net/", JIRA_EMAIL: "me@acme.com", JIRA_API_TOKEN: "t" });
  const first = await say($, "fix it");
  expect(first.context?.[0]).toContain("WEB-42 [To Do] (Bug): Checkout breaks");
  expect(fetched[0]).toBe("https://acme.atlassian.net/rest/api/2/issue/WEB-42?fields=summary,status,issuetype,description");
  const second = await say($, "and the tests");
  expect(second.context).toBeUndefined();
});

test("a GitHub issue branch uses gh", async ($, on) => {
  setup(on, "123-flaky-login");
  const out = await say($, "look");
  expect(out.context?.[0]).toContain("#123 [OPEN] (bug): Flaky login");
});

test("no credentials and no ticket: nothing is added", async ($, on) => {
  setup(on, "WEB-42-checkout");
  expect((await say($, "x")).context).toBeUndefined();
});

test("/ticket shows it and /ticket off stops it", async ($, on) => {
  setup(on, "123-flaky-login");
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/repo" });
  expect((await $.command.run({ command: "ticket", args: "" })).text).toContain("Flaky login");
  await $.command.run({ command: "ticket", args: "off" });
  expect((await say($, "x")).context).toBeUndefined();
});

test("version, date and encoding names are not tickets", async () => {
  for (const b of ["UTF-8-fix", "fix/SHA-256-hash", "fix-ISO-8601-dates", "release/2024-11-28", "release/1.2.3"]) {
    expect(`${b} → ${JSON.stringify(ticketFromBranch(b))}`).toBe(`${b} → null`);
  }
});

test("a failed lookup is not retried on every prompt", async ($, on) => {
  const fetched = setup(on, "WEB-42-checkout", { JIRA_BASE_URL: "https://acme.atlassian.net", JIRA_PAT: "p" }, false);
  await say($, "one");
  await say($, "two");
  expect(fetched.length).toBe(1);
});

test("after /clear the ticket is sent again", async ($, on) => {
  setup(on, "WEB-42-checkout", { JIRA_BASE_URL: "https://acme.atlassian.net", JIRA_PAT: "p" });
  on("session.end", ($, e) => ({ sessionId: e.sessionId }));
  expect((await say($, "one")).context?.[0]).toContain("WEB-42");
  await $.session.end({ reason: "clear", sessionId: "s1" });
  expect((await say($, "fresh start")).context?.[0]).toContain("WEB-42");
});

test("a mistyped /ticket keeps the pin", async ($, on) => {
  setup(on, "main", { JIRA_BASE_URL: "https://acme.atlassian.net", JIRA_PAT: "p" });
  await $.command.run({ command: "ticket", args: "QA-9" });
  const out = await $.command.run({ command: "ticket", args: "QA9" });
  expect(out.text).toContain("still pinned: QA-9");
});
