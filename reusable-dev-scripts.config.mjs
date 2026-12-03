// Packaging, publishing and the pinned Verible binaries come from reusable-dev-scripts (rds).
// Compiling (vscode:prepublish) and linting stay in this project's own scripts.
// Publishing reads VSCE_PAT (Visual Studio Marketplace) and OVSX_PAT (Open VSX) from the environment.
import { defineConfig } from "reusable-dev-scripts";

// The Verible release the extension ships. Change the tag (or remove it to follow the latest release),
// then run `npm run verible:update` and review the diff of vendor.lock.json and verible_release_info.json.
const tag = "v0.0-3969-g6a70680a";
const builds = ["linux-static-arm64.tar.gz", "linux-static-x86_64.tar.gz", "macOS.tar.gz", "win64.zip"];

export default defineConfig({
  version: 1,
  // Before every package, make sure the pinned binaries are present and unchanged.
  vscode: { output: ".vsix/{name}-{version}.vsix", prepare: [["rds", "vendor", "install"]] },
  vendor: {
    files: builds.map((build) => ({
      path: `verible_release/${build}`,
      github: { repo: "chipsalliance/verible", tag, asset: `verible-{tag}-${build}` },
      extract: { exclude: ["**/share/man/**"] },
    })),
  },
});
