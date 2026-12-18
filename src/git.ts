import { basename, dirname, isAbsolute } from "path";
import { changedLines } from "./edits";
import { findOnPath, LineRange } from "./formatter";
import { Cancellation, runProcess } from "./process";

/** Compute changes without staging, modifying the working tree, or invoking a shell. */
export async function gitChangedLines(filename: string, text: string, timeoutMs: number, cancellation?: Cancellation): Promise<LineRange[]> {
  const git = findOnPath("git");
  const cwd = dirname(filename);
  const run = (args: string[]) => runProcess(git, args, { cwd, timeoutMs, cancellation });
  // Ask Git for the repo-relative directory of its own cwd. Comparing Git's
  // canonical --show-toplevel with the editor's spelling of an absolute path
  // fails on macOS symlinked temp folders and Windows short paths/junctions.
  const location = await run(["rev-parse", "--is-inside-work-tree", "--show-prefix"]);
  const inside = /^true\r?\n/u;
  if (location.code !== 0 || !inside.test(location.stdout)) {
    throw new Error(`Format changed lines requires a file inside a Git repository.${location.stderr.trim() ? `\nGit: ${location.stderr.trim()}` : ""}`);
  }
  // Remove only Git's line terminators, not spaces in user filenames.
  const prefix = location.stdout.replace(inside, "").replace(/\r?\n$/u, "");
  const path = prefix + basename(filename);
  if (!path || isAbsolute(path) || path.split("/").includes("..")) {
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
