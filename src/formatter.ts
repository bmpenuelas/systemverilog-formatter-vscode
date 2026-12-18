import { isAbsolute, join, resolve } from "path";
import { accessSync, constants, existsSync, statSync } from "fs";
import { access, chmod, readFile, stat } from "fs/promises";
import { Cancellation, runProcess } from "./process";

export interface ReleaseInfo {
  tag: string;
  release_binaries: Record<string, string>;
  build_aliases?: Record<string, string>;
}

export interface FormatterOptions {
  executable: string;
  args: string[];
  cwd: string;
  timeoutMs: number;
  source: string;
  versionHint?: string;
  flagFile?: string;
  inputName?: string;
}

export type LineRange = readonly [start: number, end: number]; // 1-based inclusive

/** Select by extension-host architecture before choosing an Apple Silicon OS version.
 * Darwin 25.5 corresponds to macOS 26.5, the newest ARM64 binary's minimum OS. */
export function macBuild(kernelRelease: string, arch: string): string {
  if (arch === "x64") { return "macOS-intel"; }
  if (arch !== "arm64") { return "none"; }
  const [major, minor] = kernelRelease.split(".").map(Number);
  return major > 25 || (major === 25 && minor >= 5) ? "macOS" : "macOS-legacy";
}

export function automaticBuild(platform: NodeJS.Platform, arch: string, kernelRelease = ""): string {
  if (platform === "win32" && (arch === "x64" || arch === "arm64")) { return "win64"; }
  if (platform === "darwin") { return macBuild(kernelRelease, arch); }
  if (platform === "linux" && arch === "x64") { return "linux-static-x86_64"; }
  if (platform === "linux" && arch === "arm64") { return "linux-static-arm64"; }
  return "none";
}

export function resolveBundledBuild(info: ReleaseInfo, build: string, extensionPath: string) {
  const canonical = info.build_aliases && Object.prototype.hasOwnProperty.call(info.build_aliases, build)
    ? info.build_aliases[build] : build;
  const entry = Object.entries(info.release_binaries).find(([name]) =>
    name === canonical || name === `verible-${info.tag}-${canonical}.tar.gz` ||
    name === `verible-${info.tag}-${canonical}.zip`
  );
  if (!entry) {
    throw new Error(`Unknown Verible build "${build}". Select a bundled build or use PATH.`);
  }
  const executable = join(extensionPath, entry[1]);
  if (!existsSync(executable)) {
    throw new Error(`Bundled Verible build "${build}" is missing: ${executable}`);
  }
  return {
    executable,
    source: canonical,
    versionHint: entry[1].match(/v0\.0-\d+-g[0-9a-f]+/u)?.[0],
  };
}

/** Some VSIXs built on Windows lose POSIX executable mode bits. Restore only
 * the owner execute bit for a selected bundled file, never a custom path. */
export async function prepareBundledExecutable(executable: string): Promise<void> {
  if (process.platform !== "win32") {
    try { await access(executable, constants.X_OK); }
    catch {
      const { mode } = await stat(executable);
      await chmod(executable, mode | 0o100);
      await access(executable, constants.X_OK);
    }
  }
}

/** Resolve PATH to an actual executable, without a shell or executable lookup in cwd. */
export function findOnPath(name: string, environment = process.env.PATH ?? ""): string {
  const names = process.platform === "win32" && !name.toLowerCase().endsWith(".exe") ? [`${name}.exe`] : [name];
  for (const dir of environment.split(process.platform === "win32" ? ";" : ":")) {
    const clean = dir.replace(/^"|"$/gu, "");
    if (!isAbsolute(clean)) { continue; }
    for (const candidate of names) {
      const path = join(clean, candidate);
      try {
        accessSync(path, constants.X_OK);
        if (statSync(path).isFile()) { return path; }
      } catch {
        // Continue searching PATH if this directory lacks a usable executable.
      }
    }
  }
  throw new Error(`Could not find ${name} on PATH.${name === "verible-verilog-format" ? " Set systemverilogFormatter.executablePath or select a bundled build." : ""}`);
}

/** Preserve Windows path backslashes while supporting quoted values and escaped spaces. */
export function parseArguments(value: string | readonly string[]): string[] {
  if (typeof value !== "string") { return [...value]; }
  const result: string[] = [];
  let token = "";
  let started = false;
  let quote = "";
  for (let i = 0; i < value.length; i++) {
    const char = value[i];
    if (char === "\\" && i + 1 < value.length &&
        (quote ? value[i + 1] === quote : /[\s"']/u.test(value[i + 1]))) {
      token += value[++i];
      started = true;
    } else if (quote) {
      if (char === quote) { quote = ""; } else { token += char; }
    } else if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (/\s/u.test(char)) {
      if (started) { result.push(token); token = ""; started = false; }
    } else {
      token += char;
      started = true;
    }
  }
  if (quote) { throw new Error("Unterminated quote in Verible commandLineArguments."); }
  if (started) { result.push(token); }
  return result;
}

/** Only style options are accepted: input, output and range controls belong to the extension. */
export function styleArguments(tokens: readonly string[]): string[] {
  const args: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const match = /^--?([a-zA-Z][a-zA-Z0-9_]*)(?:=(.*))?$/us.exec(tokens[i]);
    if (!match) { throw new Error(`Expected a Verible flag, not "${tokens[i]}".`); }
    const [, name, assigned] = match;
    const bare = name.replace(/^no(?=inplace|failsafe_success|show_|print_)/u, "");
    if (/^(?:inplace|i|lines|failsafe_success|stdin_name|version|help.*|show_.*|print_.*|tryfromenv|fromenv|undefok)$/u.test(bare)) {
      throw new Error(`--${name} is controlled by the extension or is not a formatting style option.`);
    }
    const value = assigned ?? (i + 1 < tokens.length && !/^--?[a-zA-Z]/u.test(tokens[i + 1]) ? tokens[++i] : undefined);
    args.push(`--${name}${value === undefined ? "" : `=${value}`}`);
  }
  return args;
}

/**
 * Expand Abseil-style project flag files as style flags, preserving their relative
 * paths and blocking output/debug options even when supplied through a flag file.
 */
export async function expandFlagFiles(tokens: readonly string[], cwd: string, stack: readonly string[] = []): Promise<string[]> {
  const expanded: string[] = [];
  for (const arg of styleArguments(tokens)) {
    if (arg !== "--flagfile" && !arg.startsWith("--flagfile=")) { expanded.push(arg); continue; }
    if (!arg.startsWith("--flagfile=") || arg.length === "--flagfile=".length) {
      throw new Error("--flagfile requires a file path.");
    }
    for (const file of arg.slice("--flagfile=".length).split(",")) {
      const filePath = resolve(cwd, file);
      if (stack.includes(filePath) || stack.length >= 10) {
        throw new Error(`Recursive Verible flag file: ${filePath}`);
      }
      const contents = await readFile(filePath, "utf8");
      const lines = contents.replace(/^\uFEFF/u, "").split(/\r?\n/u)
        .map(line => line.trim()).filter(line => line && !line.startsWith("#"));
      // Standard flag files use one flag per line. Values following "=" are literal.
      const flags = lines.flatMap(line => /^--?\w+=/u.test(line) ? [line] : parseArguments(line));
      expanded.push(...await expandFlagFiles(flags, cwd, [...stack, filePath]));
    }
  }
  return expanded;
}

export function mergeLineRanges(ranges: readonly LineRange[]): LineRange[] {
  const result: [number, number][] = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (start < 1 || end < start || !Number.isInteger(start) || !Number.isInteger(end)) {
      throw new Error("Invalid formatting line range.");
    }
    const previous = result[result.length - 1];
    if (previous && start <= previous[1] + 1) { previous[1] = Math.max(previous[1], end); }
    else { result.push([start, end]); }
  }
  return result;
}

export async function formatText(
  text: string, options: FormatterOptions, ranges?: readonly LineRange[], cancellation?: Cancellation
): Promise<{ text: string; warnings: string }> {
  if (ranges?.length === 0 || !text) { return { text, warnings: "" }; }
  const args = [...options.args, "--nofailsafe_success"];
  if (options.inputName) { args.push(`--stdin_name=${options.inputName}`); }
  if (ranges) { args.push(`--lines=${mergeLineRanges(ranges).map(([start, end]) => `${start}-${end}`).join(",")}`); }
  // Verible versions differ in CRLF handling, especially around format-off
  // comments. Format logical LF lines and restore the editor's original EOL.
  const crlf = text.includes("\r\n") && !/(^|[^\r])\n/u.test(text);
  const input = text.replace(/\r\n/gu, "\n");
  const result = await runProcess(options.executable, [...args, "-"], {
    cwd: options.cwd, input, timeoutMs: options.timeoutMs, cancellation,
  });
  if (result.code !== 0) {
    throw new Error(`Verible formatting failed (${result.signal ?? `exit code ${result.code}`}): ${result.stderr.trim() || "no diagnostic output"}`);
  }
  if (text.trim() && !result.stdout.trim()) {
    throw new Error("Verible returned no formatted source. The document was not changed.");
  }
  const normalized = result.stdout.replace(/\r\n/gu, "\n");
  return { text: crlf ? normalized.replace(/\n/gu, "\r\n") : normalized, warnings: result.stderr };
}

export function relativeExecutable(path: string, cwd: string): string {
  // An explicit override is a path, not a command line.
  return isAbsolute(path) ? path : resolve(cwd, path);
}
