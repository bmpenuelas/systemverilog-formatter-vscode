// Rewrites verible_release_info.json and the build choices in package.json from what `rds vendor update`
// unpacked into verible_release/. The downloads themselves, and their SHA-256 pins, are rds's job (vendor.lock.json).
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const lock = JSON.parse(readFileSync(join(root, "vendor.lock.json"), "utf8"));
const archived = JSON.parse(readFileSync(join(root, "verible_archive_info.json"), "utf8"));

function findBinary(directory) {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) {
      const found = findBinary(path);
      if (found) return found;
    } else if (/^verible-verilog-format(\.exe)?$/u.test(name)) return path;
  }
  return undefined;
}

const subdirs = [];
const binaries = {};
let tag;
for (const [path, entry] of Object.entries(lock.files)) {
  const build = path.replace(/^verible_release\//u, "");
  const asset = decodeURIComponent(entry.url.split("/").pop());
  tag ??= decodeURIComponent(entry.url.split("/").at(-2));
  const binary = existsSync(join(root, path)) ? findBinary(join(root, path)) : undefined;
  if (!binary) throw new Error(`No verible-verilog-format found in ${path}; run npm run verible:install first.`);
  subdirs.push(build);
  binaries[asset] = binary.slice(root.length).replaceAll("\\", "/").replace(/^\//u, "");
}

const info = {
  tag,
  release_subdirs: ["none", ...subdirs, ...archived.archive_subdirs],
  release_binaries: { ...binaries, ...archived.archive_binaries },
};
writeFileSync(join(root, "verible_release_info.json"), JSON.stringify(info, null, 4));

const packagePath = join(root, "package.json");
const raw = readFileSync(packagePath, "utf8");
const eol = raw.includes("\r\n") ? "\r\n" : "\n";
const pkg = JSON.parse(raw);
pkg.contributes.configuration.properties["systemverilogFormatter.veribleBuild"].enum = info.release_subdirs.map(
  (name) => name.replace(/\.tar\.gz$|\.zip$/u, ""),
);
writeFileSync(packagePath, JSON.stringify(pkg, null, 2).replaceAll("\n", eol) + eol);
console.log(`Verible ${tag}: ${subdirs.length} builds, ${archived.archive_subdirs.length} archived.`);
