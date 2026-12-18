import { dirname, isAbsolute, relative, sep } from "path";
import { changedLines } from "./edits";
import { findOnPath, LineRange } from "./formatter";
import { Cancellation, runProcess } from "./process";

/** Compute changes without staging, modifying the working tree, or invoking a shell. */
export async function gitChangedLines(filename: string, text: string, timeoutMs: number, cancellation?: Cancellation): Promise<LineRange[]> {
  const git = findOnPath("git");
  const cwd = dirname(filename);
  const run = (args: string[]) => runProcess(git, args, { cwd, timeoutMs, cancellation });
  const root = await run(["rev-parse", "--show-toplevel"]);
  if (root.code !== 0) {
    throw new Error(`Format changed lines requires a file inside a Git repository.${root.stderr.trim() ? `\nGit: ${root.stderr.trim()}` : ""}`);
  }
  const path = relative(root.stdout.trim(), filename).split(sep).join("/");
  if (!path || path === ".." || path.startsWith("../") || isAbsolute(path)) {
    throw new Error("The file is outside the Git repository.");
  }
  const head = await run(["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (head.code === 1) { return changedLines("", text); }
  if (head.code !== 0) { throw new Error(`Could not read Git HEAD: ${head.stderr.trim()}`); }
  const commit = head.stdout.trim();
  const entry = await run(["--literal-pathspecs", "ls-tree", "--full-tree", "-z", commit, "--", path]);
  if (entry.code !== 0) { throw new Error(`Could not locate file in Git HEAD: ${entry.stderr.trim()}`); }
  if (!entry.stdout) { return changedLines("", text); }
  const base = await run(["show", `${commit}:${path}`]);
  if (base.code !== 0) { throw new Error(`Could not read file from Git HEAD: ${base.stderr.trim()}`); }
  return changedLines(base.stdout, text);
}
