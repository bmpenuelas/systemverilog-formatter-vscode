import { mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { archiveBuilds, verifiedArchiveMembers } from "./verible-archives.mjs";

const root = resolve(import.meta.dirname, "..");
const info = JSON.parse(readFileSync(join(root, "verible_archive_info.json"), "utf8"));
const lock = JSON.parse(readFileSync(join(root, "vendor.lock.json"), "utf8"));

for (const build of archiveBuilds(info)) {
  const members = verifiedArchiveMembers(root, build, lock);
  for (const [kind, relative] of [["binary", build.binary], ["license", build.license]]) {
    const destination = join(root, relative);
    if (!members[kind].length) {
      throw new Error(`Empty member in official archive: ${relative}`);
    }
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, members[kind]);
    if (kind === "binary" && process.platform !== "win32") chmodSync(destination, 0o755);
  }
  console.log(`Verified and installed ${build.build}`);
}
