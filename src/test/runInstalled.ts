import { execFileSync } from "child_process";
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from "fs/promises";
import { dirname, join, resolve } from "path";
import { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath, runTests } from "@vscode/test-electron";

/** Install the exact release artifact into a disposable VS Code profile.
 * The development extension is only an empty test harness, never our formatter. */
async function main() {
  const root = resolve(__dirname, "../..");
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as { version: string; name: string };
  const vsix = resolve(process.argv[2] ?? join(root, ".vsix", `${pkg.name}-${pkg.version}.vsix`));
  const base = join(root, ".vscode-test");
  await mkdir(base, { recursive: true });
  const session = await mkdtemp(join(base, "installed-smoke-"));
  const harness = join(session, "harness");
  const extensions = join(session, "extensions");
  // Keep the macOS IPC socket path below the 103-byte limit even in long CI checkouts.
  const userData = process.platform === "darwin" ? await mkdtemp("/tmp/svfmt-inst-") : join(session, "user-data");
  const workspace = join(session, "example workspace");
  const gitConfig = join(session, "gitconfig");
  for (const dir of [harness, extensions, userData, workspace]) { await mkdir(dir, { recursive: true }); }
  await writeFile(join(harness, "package.json"), JSON.stringify({
    name: "formatter-installed-smoke", publisher: "local-test", version: "0.0.0",
    engines: { vscode: "^1.65.0" }, main: "./index.js", activationEvents: [],
  }));
  await writeFile(join(harness, "index.js"), "exports.activate = () => {};\n");
  await writeFile(gitConfig, "");
  // Keep the test runner inside the harness development extension, so that
  // VS Code resolves its API to the test extension, not to the source checkout.
  await mkdir(join(harness, "out", "test"), { recursive: true });
  for (const file of ["test/installed.js", "formatter.js", "process.js"]) {
    await copyFile(join(root, "out", file), join(harness, "out", file));
  }
  await writeFile(join(workspace, "changed.sv"), "module m;\n  initial a=1;\n  initial b=2;\nendmodule\n");
  const git = (args: string[]) => execFileSync("git", args, { cwd: workspace, windowsHide: true });
  git(["init", "-q"]);
  git(["add", "--", "changed.sv"]);
  git(["-c", "user.name=Formatter Test", "-c", "user.email=formatter@example.invalid", "-c", "commit.gpgsign=false",
    "commit", "-qm", "test fixture"]);

  const vscodeExecutablePath = process.env.VSCODE_TEST_EXECUTABLE || await downloadAndUnzipVSCode("stable");
  const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(vscodeExecutablePath, { reuseMachineInstall: true });
  const profileArgs = [`--extensions-dir=${extensions}`, `--user-data-dir=${userData}`];
  let cliExecutable = cli;
  const env = { ...process.env };
  // Windows code.cmd is a shell script. Invoke the same Electron Node entry
  // directly to preserve paths with spaces and avoid shell interpretation.
  if (process.platform === "win32") {
    const wrapper = await readFile(cli, "utf8");
    const match = /"%~dp0\.\.\\([^"\r\n]*resources\\app\\out\\cli\.js)"/iu.exec(wrapper);
    if (!match) { throw new Error(`Could not determine VS Code's CLI entry point from ${cli}`); }
    cliExecutable = vscodeExecutablePath;
    cliArgs.unshift(resolve(dirname(vscodeExecutablePath), match[1]));
    env.ELECTRON_RUN_AS_NODE = "1";
    delete env.VSCODE_DEV;
  }
  const cliOptions = { encoding: "utf8" as const, windowsHide: true, env };
  console.log(execFileSync(cliExecutable, [...cliArgs, ...profileArgs, "--install-extension", vsix, "--force"], cliOptions));
  const installed = execFileSync(cliExecutable, [...cliArgs, ...profileArgs, "--list-extensions", "--show-versions"], cliOptions);
  if (!installed.includes(`bmpenuelas.${pkg.name}@${pkg.version}`)) {
    throw new Error(`The expected VSIX was not installed: ${installed}`);
  }
  console.log(`Testing installed release ${pkg.version} in ${workspace}`);
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: harness,
    extensionTestsPath: join(harness, "out", "test", "installed.js"),
    extensionTestsEnv: {
      SVFMT_INSTALLED_VERSION: pkg.version,
      SVFMT_INSTALLED_DIR: extensions,
      // Only local fixture Git operations are needed. Avoid inheriting user
      // Git configuration or incomplete GIT_CONFIG_COUNT tuples from a launcher.
      GIT_CONFIG_COUNT: "0",
      GIT_CONFIG_GLOBAL: gitConfig,
      GIT_CONFIG_NOSYSTEM: "1",
    },
    launchArgs: [workspace, ...profileArgs, "--skip-welcome", "--skip-release-notes"],
  });
  console.log(`Installed VSIX smoke tests passed. Example workspace: ${workspace}`);
}

void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
