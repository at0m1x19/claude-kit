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

test("code that only looks like a comment is not flagged", async () => {
  expect(commentViolations("a.css", "", "*,\n*::before,\n*::after {\n  box-sizing: border-box;\n}")).toEqual([]);
  expect(commentViolations("a.py", "", 'TEMPLATE = """\n# Title\n## Section\n"""')).toEqual([]);
  expect(commentViolations("a.py", "", "lock = Lock()  # used to serialize writes")).toEqual([]);
  expect(commentViolations("a.ts", "", "// Token is no longer valid after 5 minutes, so refresh first\nrefresh()")).toEqual([]);
  expect(commentViolations("a.py", "", "# Copyright 2025 Acme\n# Licensed under MIT\nimport os")).toEqual([]);
});

test("editing an existing doc block is fine, history phrased differently is not", async () => {
  const doc = "/**\n * Loads the config.\n * @param path where it is\n * @returns the config\n */";
  expect(commentViolations("a.ts", doc, doc.replace("where it is", "the file to read"))).toEqual([]);
  expect(commentViolations("a.py", "", "# Was a list before, switched to a set for speed\ns = set()").length).toBe(1);
  expect(commentViolations("a.ts", "", "// Moved here from utils.ts\nfoo()").length).toBe(1);
});

test("fable review: code that only looks like comments", async () => {
  expect(commentViolations("a.mjs", "", 'const p = ["release/*"];\nconst x = 1;\nconst y = 2;')).toEqual([]);
  expect(commentViolations("a.ts", "", "const total = price\n  * quantity\n  * (1 + tax);")).toEqual([]);
  expect(commentViolations("a.ts", "", "const md = `\n* item one\n* item two\n`;")).toEqual([]);
  expect(commentViolations("a.sh", "", "cat <<EOF > README.md\n# Title\n## Section\nEOF")).toEqual([]);
  expect(commentViolations("a.yml", "", "steps:\n  - run: |\n      # build\n      # test\n      make")).toEqual([]);
  expect(commentViolations("a.yml", "", "# key: value\n# other: 2\nreal: 1")).toEqual([]);
  expect(commentViolations("Dockerfile", "", "# syntax=docker/dockerfile:1\n# build stage\nFROM node")).toEqual([]);
});
