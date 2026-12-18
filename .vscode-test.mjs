import { defineConfig } from "@vscode/test-cli";

export default defineConfig({
  files: "out/test/suite/**/*.test.js",
  version: "stable",
  ...(process.env.VSCODE_TEST_EXECUTABLE ? { useInstallation: { fromPath: process.env.VSCODE_TEST_EXECUTABLE } } : {}),
  launchArgs: ["--disable-extensions", "--skip-welcome", "--skip-release-notes"],
  mocha: { ui: "tdd", timeout: 20000 },
});
