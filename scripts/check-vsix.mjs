import assert from "node:assert/strict";
import { readFile, mkdtemp, writeFile, rm } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { release, tmpdir } from "node:os";
import JSZip from "jszip";
import { automaticBuild, prepareBundledExecutable, resolveBundledBuild } from "../out/formatter.js";
import { runProcess } from "../out/process.js";
import { archiveBuilds, sha256, verifiedArchiveMembers } from "./verible-archives.mjs";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const vsixPath = process.argv[2] ?? join(root, ".vsix", `${pkg.name}-${pkg.version}.vsix`);
const zip = await JSZip.loadAsync(await readFile(vsixPath));
const read = (file) => {
  const entry = zip.file(`extension/${file}`);
  assert.ok(entry, `Missing ${file} in packaged extension`);
  return entry.async("nodebuffer");
};
const manifest = JSON.parse((await read("package.json")).toString());
const info = JSON.parse((await read("verible_release_info.json")).toString());
const archiveInfo = JSON.parse((await read("verible_archive_info.json")).toString());
const lock = JSON.parse(await readFile(join(root, "vendor.lock.json"), "utf8"));
assert.deepEqual(manifest.contributes.configuration.properties["systemverilogFormatter.veribleBuild"].enum,
  pkg.contributes.configuration.properties["systemverilogFormatter.veribleBuild"].enum);
assert.deepEqual(info, JSON.parse(await readFile(join(root, "verible_release_info.json"), "utf8")));
await read(manifest.main.replace(/^\.\//u, ""));
await read("node_modules/diff/libcjs/index.js");

const pinnedBuilds = manifest.contributes.configuration.properties["systemverilogFormatter.veribleBuild"].enum
  .filter(build => build && build !== "none");
const binaries = new Set(Object.values(info.release_binaries));
assert.equal(binaries.size, new Set(pinnedBuilds.map(build => info.build_aliases?.[build] ?? build)).size,
  "Every canonical bundled build must have one executable");
for (const build of pinnedBuilds) {
  const resolved = resolveBundledBuild(info, build, root);
  assert.ok(binaries.has(relative(root, resolved.executable).replaceAll("\\", "/")));
}

const expectedVendorFiles = new Set(binaries);
async function assertPackagedHash(path, hash) {
  assert.ok(hash, `Missing integrity pin: ${path}`);
  const packaged = await read(path);
  assert.equal(sha256(packaged), hash, `Packaged file differs from official pinned bytes: ${path}`);
  assert.equal(sha256(await readFile(join(root, path))), hash, `Local file differs from pinned bytes: ${path}`);
  return packaged;
}

for (const path of binaries) {
  if (!path.startsWith("verible_release/")) continue;
  const [, build, ...rest] = path.split("/");
  const entry = lock.files[`verible_release/${build}`];
  const packaged = await assertPackagedHash(path, entry.extracted[rest.join("/")]);
  // Verify official Mach-O architecture for each selected macOS release.
  if (build.startsWith("macOS")) {
    assert.equal(packaged.readUInt32BE(0), 0xcffaedfe, `Invalid Mach-O: ${path}`);
    const cpu = build === "macOS-intel.tar.gz" ? 0x01000007 : 0x0100000c;
    assert.equal(packaged.readUInt32LE(4), cpu, `Unexpected macOS architecture: ${path}`);
  }
  for (const [member, hash] of Object.entries(entry.extracted)) {
    if (!/(?:^|\/)(?:LICENSE|NOTICE|license\.md)$/u.test(member)) continue;
    const notice = `verible_release/${build}/${member}`;
    expectedVendorFiles.add(notice);
    await assertPackagedHash(notice, hash);
  }
}

for (const build of archiveBuilds(archiveInfo)) {
  assert.ok(binaries.has(build.binary), `Archived build not included in release metadata: ${build.build}`);
  const members = verifiedArchiveMembers(root, build, lock);
  await assertPackagedHash(build.binary, sha256(members.binary));
  expectedVendorFiles.add(build.license);
  await assertPackagedHash(build.license, sha256(members.license));
}

for (const path of ["licenses/verible/LICENSE", "licenses/verible/LICENSE-2020"]) {
  await assertPackagedHash(path, lock.files[path].sha256);
}

const vendorFiles = Object.values(zip.files).filter(file => !file.dir).map(file => file.name.replace(/^extension\//u, ""))
  .filter(path => /^(?:verible_release|archived)\//u.test(path));
assert.deepEqual(vendorFiles.sort(), [...expectedVendorFiles].sort(), "The VSIX must contain only pinned formatters and their notices");
assert.ok(!Object.values(zip.files).some(file => !file.dir && file.name.startsWith("extension/media/")),
  "Demo media must stay in the repository, not the VSIX");
assert.ok(!Object.values(zip.files).some(file => !file.dir && /^extension\/out\/[^/]+\//u.test(file.name)),
  "Only the compiled extension runtime should be packaged from out/");
const readme = (await read("readme.md")).toString();
assert.match(readme, /https:\/\/[^\s)]+\/media\/demo_0\.gif/u, "Packaged README should reference the hosted GIF");
const bytes = (await readFile(vsixPath)).length;
console.log(`Verified ${binaries.size} official formatters and their license files; VSIX size: ${(bytes / 1e6).toFixed(2)} MB`);

const bundled = resolveBundledBuild(info, automaticBuild(process.platform, process.arch, release()), root);
const temporary = await mkdtemp(join(tmpdir(), "svfmt-vsix-"));
try {
  const executable = join(temporary, basename(bundled.executable));
  const bytes = await read(relative(root, bundled.executable).replaceAll("\\", "/"));
  await writeFile(executable, bytes);
  await prepareBundledExecutable(executable);
  const result = await runProcess(executable, ["--nofailsafe_success", "-"], {
    cwd: temporary, timeoutMs: 10000, input: "module m;\nwire a=1;\nendmodule\n",
  });
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.includes("wire a = 1;"));
  console.log(`Packaged formatter executed successfully: ${bundled.versionHint}`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
