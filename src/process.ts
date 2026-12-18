import { ChildProcessWithoutNullStreams, spawn } from "child_process";

export interface Cancellation {
  readonly isCancellationRequested: boolean;
  onCancellationRequested(listener: () => void): { dispose(): void };
}

export interface ProcessResult {
  stdout: string;
  stderr: string;
  code: number | null;
  signal: NodeJS.Signals | null;
}

export class ProcessError extends Error {
  constructor(readonly kind: "launch" | "timeout" | "cancelled" | "output" | "io", message: string) {
    super(message);
    this.name = "ProcessError";
  }
}

/** Run a native executable directly; never interpret arguments as shell syntax. */
export function runProcess(
  executable: string,
  args: readonly string[],
  options: { cwd: string; input?: string; timeoutMs: number; cancellation?: Cancellation }
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const { cwd, input, timeoutMs, cancellation } = options;
    if (cancellation?.isCancellationRequested) {
      reject(new ProcessError("cancelled", "Formatting cancelled."));
      return;
    }

    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn(executable, [...args], { cwd, shell: false, windowsHide: true });
    } catch (error) {
      reject(new ProcessError("launch", `Could not launch ${executable}: ${String(error)}`));
      return;
    }

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    let settled = false;
    let subscription: { dispose(): void } | undefined = undefined;
    const maxOutputBytes = 64 * 1024 * 1024;
    const timer = setTimeout(() => {
      fail(new ProcessError("timeout", `Process timed out after ${timeoutMs} ms.`));
    }, timeoutMs);

    function cleanup() {
      clearTimeout(timer);
      subscription?.dispose();
    }

    function fail(error: ProcessError) {
      if (settled) { return; }
      settled = true;
      cleanup();
      child.kill();
      reject(error);
    }

    function capture(target: Buffer[], chunk: Buffer) {
      if (settled) { return; }
      outputBytes += chunk.length;
      if (outputBytes > maxOutputBytes) {
        fail(new ProcessError("output", "Process output exceeded the 64 MiB limit."));
      } else {
        target.push(chunk);
      }
    }

    child.stdout.on("data", (chunk: Buffer) => capture(stdout, chunk));
    child.stderr.on("data", (chunk: Buffer) => capture(stderr, chunk));
    child.on("error", (error) => fail(new ProcessError("launch", `Could not launch ${executable}: ${error.message}`)));
    child.stdin.on("error", (error: NodeJS.ErrnoException) => {
      // A child rejecting input (e.g. an unknown flag) can close stdin early;
      // its exit code and stderr provide the useful diagnostic in that case.
      if (error.code !== "EPIPE" && error.code !== "ERR_STREAM_DESTROYED") {
        fail(new ProcessError("io", `Could not send input: ${error.message}`));
      }
    });
    child.on("close", (code, signal) => {
      if (settled) { return; }
      settled = true;
      cleanup();
      resolve({
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        code,
        signal,
      });
    });
    subscription = cancellation?.onCancellationRequested(() => {
      fail(new ProcessError("cancelled", "Formatting cancelled."));
    });
    if (settled) {
      subscription?.dispose();
    } else if (cancellation?.isCancellationRequested) {
      fail(new ProcessError("cancelled", "Formatting cancelled."));
    } else {
      child.stdin.end(input, "utf8");
    }
  });
}
