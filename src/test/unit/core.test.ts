import * as assert from "assert";
import { mkdtemp, mkdir, writeFile, rm, symlink, unlink } from "fs/promises";
import { tmpdir } from "os";
import { dirname, join, resolve } from "path";
import { changedLines, minimalEdits, selectionLines } from "../../edits";
import { automaticBuild, expandFlagFiles, mergeLineRanges, parseArguments, styleArguments, macBuild } from "../../formatter";
import { Cancellation, ProcessError, runProcess } from "../../process";
import { gitChangedLines } from "../../git";

suite("Formatter core", () => {
  test("quoted settings preserve literal Windows paths and shell characters", () => {
    const text = '--column_limit 80 --flagfile "C:\\User Files\\style.flags" --indentation_spaces=4';
    assert.deepStrictEqual(parseArguments(text), ["--column_limit", "80", "--flagfile", "C:\\User Files\\style.flags", "--indentation_spaces=4"]);
    assert.deepStrictEqual(styleArguments(parseArguments(text)), ["--column_limit=80", "--flagfile=C:\\User Files\\style.flags", "--indentation_spaces=4"]);
    assert.deepStrictEqual(parseArguments(["--column_limit=80", "--flagfile=a b"]), ["--column_limit=80", "--flagfile=a b"]);
    assert.throws(() => parseArguments(' "--unfinished'), /Unterminated/u);
    for (const flag of ["--inplace", "--lines=2", "--helpfull", "--version", "--show_token_partition_tree", "--", "source.sv"]) {
      assert.throws(() => styleArguments([flag]));
    }
  });

  test("project flags precede overrides and reject recursive/output flags", async () => {
    const dir = await mkdtemp(join(tmpdir(), "svfmt-flags-"));
    try {
      const file = join(dir, "shared style.flags");
      await writeFile(file, "# team settings\n--column_limit=80\n--indentation_spaces=2\n");
      assert.deepStrictEqual(await expandFlagFiles([`--flagfile=${file}`, "--indentation_spaces=4"], dir),
        ["--column_limit=80", "--indentation_spaces=2", "--indentation_spaces=4"]);
      await writeFile(file, "--inplace\n");
      await assert.rejects(expandFlagFiles([`--flagfile=${file}`], dir), /controlled/u);
      await writeFile(file, `--flagfile=${file}\n`);
      await assert.rejects(expandFlagFiles([`--flagfile=${file}`], dir), /Recursive/u);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  test("auto selection preserves existing architectures and older macOS", () => {
    assert.strictEqual(automaticBuild("linux", "x64"), "linux-static-x86_64");
    assert.strictEqual(automaticBuild("linux", "arm64"), "linux-static-arm64");
    assert.strictEqual(automaticBuild("win32", "x64"), "win64");
    assert.strictEqual(macBuild("23.5.0", "arm64"), "macOS-legacy");
    assert.strictEqual(macBuild("25.4.0", "arm64"), "macOS-legacy");
    assert.strictEqual(macBuild("25.5.0", "arm64"), "macOS");
    assert.strictEqual(macBuild("23.5.0", "x64"), "macOS-intel");
    assert.strictEqual(automaticBuild("darwin", "x64", "25.5.0"), "macOS-intel");
    assert.strictEqual(automaticBuild("darwin", "arm64", "26.0.0"), "macOS");
    assert.strictEqual(automaticBuild("freebsd", "x64"), "none");
  });

  test("selection ends at the previous line when its endpoint is column zero", () => {
    assert.deepStrictEqual(selectionLines(2, 4, 0), [3, 4]);
    assert.deepStrictEqual(selectionLines(2, 4, 1), [3, 5]);
    assert.deepStrictEqual(mergeLineRanges([[5, 6], [1, 3], [3, 4], [9, 10]]), [[1, 6], [9, 10]]);
  });

  test("minimal edits preserve unchanged lines, CRLF and surrogate pairs", () => {
    const before = "module m;\r\n  a=1;\r\n// 😀\r\n  b=2;\r\nendmodule\r\n";
    const after = before.replace("a=1", "a = 1").replace("b=2", "b = 2").replace("😀", "😁");
    const edits = minimalEdits(before, after);
    assert.ok(edits.length > 1 || edits[0].start !== 0);
    assert.ok(edits.every(edit => edit.start > 0 && edit.end < before.length));
    let replaced = before;
    for (const edit of [...edits].reverse()) {
      replaced = replaced.slice(0, edit.start) + edit.text + replaced.slice(edit.end);
    }
    assert.strictEqual(replaced, after);
    assert.deepStrictEqual(minimalEdits(after, after), []);
    assert.deepStrictEqual(changedLines("a\r\nb\r\nc\r\n", "a\nb2\nc\nnew\n"), [[2, 2], [4, 4]]);
    assert.deepStrictEqual(changedLines("a\nb\nc\n", "a\nc\n"), []);
  });

  test("process uses literal arguments, handles launch failures and timeout", async () => {
    const args = ["-e", "process.stdout.write(process.argv[1])", "a & b; $(echo bad)"];
    const result = await runProcess(process.execPath, args, { cwd: process.cwd(), timeoutMs: 2000 });
    assert.strictEqual(result.stdout, args[2]);
    await assert.rejects(runProcess(join(tmpdir(), "not-a-verible-executable"), [], { cwd: process.cwd(), timeoutMs: 1000 }),
      (error: unknown) => error instanceof ProcessError && error.kind === "launch");
    await assert.rejects(runProcess(process.execPath, ["-e", "setInterval(()=>{}, 1000)"], { cwd: process.cwd(), timeoutMs: 100 }),
      (error: unknown) => error instanceof ProcessError && error.kind === "timeout");
  });

  test("cancellation stops a pending process", async () => {
    let listener: (() => void) | undefined;
    let cancelled = false;
    const cancellation: Cancellation = {
      get isCancellationRequested() { return cancelled; },
      onCancellationRequested(callback) { listener = callback; return { dispose() { listener = undefined; } }; },
    };
    const pending = runProcess(process.execPath, ["-e", "setInterval(()=>{}, 1000)"],
      { cwd: process.cwd(), timeoutMs: 5000, cancellation });
    setTimeout(() => { cancelled = true; listener?.(); }, 30);
    await assert.rejects(pending, (error: unknown) => error instanceof ProcessError && error.kind === "cancelled");
  });

  test("Git changed lines include unsaved edits and do not stage files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "svfmt-git-"));
    const file = join(dir, "nested files", "example file.sv");
    const run = async (args: string[]) => {
      const result = await runProcess("git", args, { cwd: dir, timeoutMs: 5000 });
      assert.strictEqual(result.code, 0, result.stderr);
      return result.stdout;
    };
    try {
      await run(["init", "-q"]);
      await mkdir(join(dir, "nested files"));
      await writeFile(file, "module m;\n  wire a;\nendmodule\n");
      assert.deepStrictEqual(await gitChangedLines(file, "new\n", 5000), [[1, 1]]);
      await run(["add", "--", "nested files/example file.sv"]);
      await run(["-c", "user.name=Formatter Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
        "commit", "-qm", "test fixture"]);
      assert.deepStrictEqual(await gitChangedLines(file, "module m;\n  wire b;\nendmodule\n", 5000), [[2, 2]]);
      assert.strictEqual(await run(["status", "--porcelain"]), "");
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  test("Git changed lines resolves a repository opened through a directory alias", async function () {
    const base = await mkdtemp(join(tmpdir(), "svfmt-git-alias-"));
    const repo = join(base, "physical repository");
    const alias = join(base, "linked repository");
    let linked = false;
    try {
      await mkdir(repo);
      try {
        await symlink(repo, alias, process.platform === "win32" ? "junction" : "dir");
        linked = true;
      } catch (error) {
        // Some Windows sandboxes disallow creation of reparse points. The
        // ordinary runner-temp-path regression still runs on those hosts.
        if (process.platform === "win32" && ["EPERM", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) {
          this.skip();
        }
        throw error;
      }
      const run = async (args: string[]) => {
        const result = await runProcess("git", args, { cwd: repo, timeoutMs: 5000 });
        assert.strictEqual(result.code, 0, result.stderr);
      };
      await run(["init", "-q"]);
      await mkdir(join(repo, "nested files"));
      await writeFile(join(repo, "nested files", "example.sv"), "module m;\n  wire a;\nendmodule\n");
      await run(["add", "--", "nested files/example.sv"]);
      await run(["-c", "user.name=Formatter Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
        "commit", "-qm", "test fixture"]);
      assert.deepStrictEqual(await gitChangedLines(join(alias, "nested files", "example.sv"),
        "module m;\n  wire b;\nendmodule\n", 5000), [[2, 2]]);
    } finally {
      if (linked) { await unlink(alias); }
      // Remove only the test-owned temporary directory, never the alias target.
      assert.strictEqual(dirname(resolve(base)), resolve(tmpdir()));
      await rm(base, { recursive: true, force: true });
    }
  });
});
