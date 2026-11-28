import { expect, test } from "claude-code/testing";
import { commentViolations, formatterFor } from "../hooks/rules.mjs";

test("formatters by file type", async () => {
  expect(formatterFor("src/app.py")).toBe("ruff");
  expect(formatterFor("web/Login.tsx")).toBe("prettier");
  expect(formatterFor("README.md")).toBe("prettier");
  expect(formatterFor("main.go")).toBeNull();
});

test("code without new comments is fine", async () => {
  expect(commentViolations("a.py", "x = 1", "x = 2\ny = 3")).toEqual([]);
  expect(commentViolations("a.py", "", "# Retry: the API drops the first request after a deploy\nretry(call)")).toEqual([]);
  expect(commentViolations("a.ts", "", "const n = 1 // ms, the server rounds down\n")).toEqual([]);
  expect(commentViolations("a.py", "", "#!/usr/bin/env python3\nimport x  # noqa: F401\n# type: ignore\n")).toEqual([]);
  expect(commentViolations("a.md", "", "# Title\n# Another\nlong text")).toEqual([]);
  expect(commentViolations("a.py", "", "url = 'http://x#a  # not a comment'")).toEqual([]);
});

test("a multi-line comment block is refused", async () => {
  const p = commentViolations("a.py", "", "# This function loads the config.\n# It reads the file and parses it.\ndef load(): ...");
  expect(p.length).toBe(1);
  expect(p[0]).toContain("2-line comment block");
  expect(commentViolations("a.ts", "", "/**\n * Loads the config.\n */\nfunction load() {}")[0]).toContain("3-line comment block");
});

test("an untouched existing block is left alone", async () => {
  const old = "# one\n# two\nx = 1";
  expect(commentViolations("a.py", old, "# one\n# two\nx = 2")).toEqual([]);
});

test("historical, banner and long comments are refused", async () => {
  expect(commentViolations("a.py", "", "x = 1  # previously this used a list")[0]).toContain("historical");
  expect(commentViolations("a.ts", "", "// Fixed the bug where login failed\nlogin()")[0]).toContain("historical");
  expect(commentViolations("a.ts", "", "// ---------- helpers ----------\nfn()")[0]).toContain("banner");
  expect(commentViolations("ci.yml", "", `# ${"why ".repeat(30)}\nrun: x`)[0]).toContain("longer than");
});
