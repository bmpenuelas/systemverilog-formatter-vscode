// Packaging, publishing and the pinned Verible binaries come from reusable-dev-scripts (rds).
// Compiling (vscode:prepublish) and linting stay in this project's own scripts.
// Publishing reads VSCE_PAT (Visual Studio Marketplace) and OVSX_PAT (Open VSX) from the environment.
import { defineConfig } from "reusable-dev-scripts";
import { readFileSync } from "node:fs";
import { archiveBuilds } from "./scripts/verible-archives.mjs";

// The pinned Verible release the extension ships. Change the tag,
// then run `npm run verible:update` and review the diff of vendor.lock.json and verible_release_info.json.
const tag = "v0.0-4318-g18044dc8";
const builds = ["linux-static-arm64.tar.gz", "linux-static-x86_64.tar.gz", "macOS.tar.gz", "win64.zip"];
// The newest macOS binary requires macOS 26.5. Retain the former ARM64 build
// for macOS 14.5–26.4 so updating the release does not drop existing users.
const compatibleMacTag = "v0.0-3969-g6a70680a";
// Last verified official Intel Mac release (macOS 13.1 and later).
const intelMacTag = "v0.0-3862-g936dfb1d";
const archived = JSON.parse(readFileSync(new URL("./verible_archive_info.json", import.meta.url), "utf8"));

export default defineConfig({
  version: 1,
  // Before every package, make sure the pinned binaries are present and unchanged.
  vscode: {
    output: ".vsix/{name}-{version}.vsix",
    prepare: [["rds", "vendor", "install"], ["node", "scripts/install-verible-archives.mjs"]],
  },
  vendor: {
    files: [...builds.map((build) => ({
      path: `verible_release/${build}`,
      github: { repo: "chipsalliance/verible", tag, asset: `verible-{tag}-${build}` },
      extract: { exclude: ["**/share/man/**"] },
    })), {
      path: "verible_release/macOS-legacy.tar.gz",
      github: { repo: "chipsalliance/verible", tag: compatibleMacTag, asset: `verible-${compatibleMacTag}-macOS.tar.gz` },
      extract: { exclude: ["**/share/man/**"] },
    }, {
      path: "verible_release/macOS-intel.tar.gz",
      github: { repo: "chipsalliance/verible", tag: intelMacTag, asset: `verible-${intelMacTag}-macOS.tar.gz` },
      extract: { exclude: ["**/share/man/**"] },
    }, ...archiveBuilds(archived).map(({ download, github }) => ({ path: download, github })), {
      path: "licenses/verible/LICENSE",
      url: `https://raw.githubusercontent.com/chipsalliance/verible/${tag}/LICENSE`,
    }, {
      path: "licenses/verible/LICENSE-2020",
      url: "https://raw.githubusercontent.com/chipsalliance/verible/v0.0-520-g650c6cc/LICENSE",
    }],
  },
});
