import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

// The original 2020 releases contain symlinks for obsolete tool aliases.
// Keep their official compressed archives pinned, and extract only the exact
// regular formatter and license members, never materializing those links.
export function archiveBuilds(info) {
  return Object.entries(info.archive_binaries).map(([build, binary]) => {
    const match = /^archived\/([A-Za-z0-9][\w.-]*)\/verible-(v0\.0-\d+-g[0-9a-f]+)\/bin\/verible-verilog-format$/u.exec(binary);
    if (!match) {
      throw new Error(`Invalid legacy Verible path: ${binary}`);
    }
    const [, distro, tag] = match;
    const directory = `archived/${distro}`;
    const license = `${directory}/verible-${tag}/share/verible/license.md`;
    return {
      build, binary, license, directory,
      download: `archived/downloads/${distro}.tar.gz`,
      github: { repo: "chipsalliance/verible", tag, asset: `verible-${tag}-${distro}.tar.gz` },
    };
  });
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifiedArchiveMembers(root, build, lock) {
  const file = join(root, build.download);
  const entry = lock.files[build.download];
  if (!entry || sha256(readFileSync(file)) !== entry.sha256) {
    throw new Error(`Archived Verible download is missing or differs from its lock: ${build.download}`);
  }
  // GNU tar interprets a drive-letter colon as a remote archive (host:path).
  // A relative filename with the archive directory as cwd works with GNU and BSD tar.
  const readMember = (path) => execFileSync("tar", ["-xOf", basename(file), path.slice(build.directory.length + 1)], {
    cwd: dirname(file), maxBuffer: 16 * 1024 * 1024, windowsHide: true,
  });
  return { binary: readMember(build.binary), license: readMember(build.license) };
}
