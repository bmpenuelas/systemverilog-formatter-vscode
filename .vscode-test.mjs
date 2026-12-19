import { defineConfig } from "@vscode/test-cli";
import { mkdtempSync } from "node:fs";

// macOS limits Unix socket paths to 103 bytes. VS Code puts its IPC socket
// inside user-data-dir, so use a short isolated profile outside the checkout.
const profileArgs = process.platform === "darwin"
  ? [`--user-data-dir=${mkdtempSync("/tmp/svfmt-dev-")}`]
  : [];

export default defineConfig({
  files: "out/test/suite/**/*.test.js",
  version: "stable",
  ...(process.env.VSCODE_TEST_EXECUTABLE ? { useInstallation: { fromPath: process.env.VSCODE_TEST_EXECUTABLE } } : {}),
  launchArgs: [...profileArgs, "--disable-extensions", "--skip-welcome", "--skip-release-notes"],
  mocha: { ui: "tdd", timeout: 20000 },
});
