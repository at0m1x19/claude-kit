import { expect, test } from "claude-code/testing";

function setup(on, files: Record<string, string>, opts: { exists?: string[]; formatted?: string } = {}) {
  const ran: string[][] = [];
  const disk = { ...files };
  on("env.get", () => ({ value: "/home/me" }));
  on("fs.read", ($, e) => (e.path in disk ? { value: disk[e.path] } : { deny: "ENOENT" }));
  on("fs.exists", ($, e) => ({ value: (opts.exists ?? []).includes(e.path) || e.path in disk }));
  on("process.run", ($, e) => {
    ran.push(e.argv as string[]);
    if (opts.formatted !== undefined) disk[e.argv[e.argv.length - 1]] = opts.formatted;
    return { value: { exitCode: 0, stdout: "", stderr: "" } };
  });
  on("command.register", () => ({ value: undefined }));
  on("session.start", () => ({ cwd: "/repo" }));
  on("prompt.compose", () => ({ sections: [{ id: "intro", text: "hi", scope: "shared" }] }));
  on("tool.call", ($, e) => ({ result: { filePath: e.file_path } }));
  return ran;
}

test("an edit adding a comment block is refused before it runs", async ($, on) => {
  const ran = setup(on, {});
  const out = await $.tool.call({ tool: "Edit", file_path: "/repo/a.py", old_string: "x = 1", new_string: "# Set x.\n# It is one.\nx = 1" });
  expect(out.deny).toContain("comment block");
  expect(ran.length).toBe(0);
});

test("/comments off lets it through", async ($, on) => {
  setup(on, {});
  await $.session.start({ surface: "terminal", isInteractive: true, cwd: "/repo" });
  await $.command.run({ command: "comments", args: "off" });
  const out = await $.tool.call({ tool: "Edit", file_path: "/repo/a.py", old_string: "x = 1", new_string: "# Set x.\n# It is one.\nx = 1" });
  expect(out.deny).toBeUndefined();
});

test("a project with ruff config gets the file formatted and Claude is told", async ($, on) => {
  const ran = setup(on, { "/repo/pyproject.toml": "[tool.ruff]\nline-length = 100\n", "/repo/src/a.py": "x=1\n" },
    { exists: ["/repo/.venv/bin/ruff"], formatted: "x = 1\n" });
  const out = await $.tool.call({ tool: "Edit", file_path: "/repo/src/a.py", old_string: "x=0", new_string: "x=1" });
  expect(ran[0]).toEqual(["/repo/.venv/bin/ruff", "format", "--quiet", "/repo/src/a.py"]);
  expect(out.context?.[0]).toContain("ruff reformatted /repo/src/a.py");
});

test("no formatter config: nothing runs", async ($, on) => {
  const ran = setup(on, { "/repo/web/a.ts": "const a=1" });
  const out = await $.tool.call({ tool: "Edit", file_path: "/repo/web/a.ts", old_string: "const a=0", new_string: "const a=1" });
  expect(ran.length).toBe(0);
  expect(out.context).toBeUndefined();
});

test("the rule joins the system prompt", async ($, on) => {
  setup(on, {});
  const out = await $.prompt.compose({ model: "m", promptModel: "m", surfaces: [], tools: [], outputStyle: null, traits: [] });
  expect(out.sections.at(-1)?.id).toBe("auto-format:comments");
});
