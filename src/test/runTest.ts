import { resolve } from "path";
import { runTests } from "@vscode/test-electron";

// Keep testing the advertised API floor independently from the current Mocha
// runner, whose own Node version requirement is newer than VS Code 1.65.
async function main() {
  const extensionDevelopmentPath = resolve(__dirname, "../..");
  await runTests({
    version: "1.65.2",
    extensionDevelopmentPath,
    extensionTestsPath: resolve(__dirname, "compatibility"),
    launchArgs: [
      "--disable-extensions", "--skip-welcome", "--skip-release-notes",
      `--user-data-dir=${resolve(extensionDevelopmentPath, ".vscode-test/compatibility-user-data")}`,
      `--extensions-dir=${resolve(extensionDevelopmentPath, ".vscode-test/compatibility-extensions")}`,
    ],
  });
}
void main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
