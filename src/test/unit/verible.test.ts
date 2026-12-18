import * as assert from "assert";
import { readFileSync } from "fs";
import { join, resolve } from "path";
import { release } from "os";
import { automaticBuild, FormatterOptions, formatText, ReleaseInfo, resolveBundledBuild } from "../../formatter";
import { runProcess } from "../../process";

const root = resolve(__dirname, "../../..");
const info = JSON.parse(readFileSync(join(root, "verible_release_info.json"), "utf8")) as ReleaseInfo;
const bundled = resolveBundledBuild(info, automaticBuild(process.platform, process.arch, release()), root);
const options: FormatterOptions = { ...bundled, cwd: root, args: [], timeoutMs: 10000 };
const fixture = (name: string) => readFileSync(join(root, "src", "test", "fixtures", name), "utf8").replace(/\r\n/gu, "\n");

suite("Bundled Verible", () => {
  test("historical build names still resolve to their original archived binary", () => {
    const aliases = {
      "CentOS-6.10-Final-x86_64": "CentOS-6-archived",
      "CentOS-8.2.2004-Core-x86_64": "CentOS-8-archived",
      "Ubuntu-14.04-trusty-x86_64": "Ubuntu-14-archived",
      "Ubuntu-19.10-eoan-x86_64": "Ubuntu-19-archived",
    };
    for (const [alias, canonical] of Object.entries(aliases)) {
      const selected = resolveBundledBuild(info, alias, root);
      assert.strictEqual(selected.executable, resolveBundledBuild(info, canonical, root).executable);
      assert.strictEqual(selected.source, canonical);
    }
  });

  test("reports the pinned version for this platform", async () => {
    const result = await runProcess(options.executable, ["--version"], { cwd: root, timeoutMs: 5000 });
    assert.strictEqual(result.code, 0, result.stderr);
    assert.ok(result.stdout.includes(bundled.versionHint ?? info.tag));
  });

  for (const name of ["formatting.sv", "types.svh"]) {
    test(`formats ${name} with LF and is idempotent`, async () => {
      const original = fixture(name);
      const first = await formatText(original, options);
      assert.notStrictEqual(first.text, original);
      assert.strictEqual((await formatText(first.text, options)).text, first.text);
      if (name.endsWith(".sv")) {
        assert.ok(first.text.includes("wire  deliberately_unformatted ;"));
        assert.ok(first.text.includes("`define WIDTH 8"));
      }
    });
  }

  test("preserves CRLF, including repeated formatting and format-off directives", async () => {
    const original = fixture("formatting.sv").replace(/\n/gu, "\r\n");
    const first = await formatText(original, options);
    assert.ok(first.text.includes("\r\n"));
    assert.ok(!/(?:^|[^\r])\n|\r\r\n/u.test(first.text));
    assert.strictEqual((await formatText(first.text, options)).text, first.text);
  });

  test("format ranges only change selected lines", async () => {
    const source = "module m;\n  initial a=1;\n  initial b=2;\nendmodule\n";
    const result = await formatText(source, options, [[2, 2]]);
    assert.ok(result.text.includes("initial a = 1;"));
    assert.ok(result.text.includes("initial b=2;"));
    assert.strictEqual((await formatText(source, options, [])).text, source);
  });

  test("syntax errors reject instead of replacing the buffer", async () => {
    await assert.rejects(formatText("module ; endmodule\n", options), /Verible formatting failed/u);
  });

  test("style flags override defaults", async () => {
    const source = "module m;\ninitial a=1;\nendmodule\n";
    const result = await formatText(source, { ...options, args: ["--indentation_spaces=4"] });
    assert.ok(result.text.includes("\n    initial a = 1;"));
  });
});
