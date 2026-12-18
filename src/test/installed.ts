import * as assert from "assert";
import { execFileSync } from "child_process";
import { chmod, copyFile, mkdir, readFile, writeFile } from "fs/promises";
import { release } from "os";
import { basename, delimiter, join, relative, sep } from "path";
import * as vscode from "vscode";
import { automaticBuild, findOnPath, ReleaseInfo, resolveBundledBuild } from "../formatter";

const extensionId = "bmpenuelas.systemverilog-formatter-vscode";
const commandPrefix = "systemverilog-formatter-vscode.";
const basic = "module m;\ninitial a=1;\nendmodule\n";

export async function run(): Promise<void> {
  const installed = vscode.extensions.getExtension(extensionId);
  assert.ok(installed, "The packaged formatter must be installed");
  assert.strictEqual(installed.packageJSON.version, process.env.SVFMT_INSTALLED_VERSION);
  const isolated = process.env.SVFMT_INSTALLED_DIR;
  assert.ok(isolated);
  const installedPath = relative(isolated, installed.extensionPath);
  assert.ok(installedPath && installedPath !== ".." && !installedPath.startsWith(`..${sep}`),
    `Formatter is not running from the installed VSIX: ${installed.extensionPath}`);
  await installed.activate();
  assert.ok(vscode.workspace.isTrusted, "Config smoke tests need a trusted test workspace");
  const workspace = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspace);
  const root = workspace.uri.fsPath;
  let count = 0;
  const config = vscode.workspace.getConfiguration("systemverilogFormatter", workspace.uri);
  const editorConfig = vscode.workspace.getConfiguration("editor", workspace.uri);
  const target = vscode.ConfigurationTarget.Workspace;

  async function settings(values: Record<string, unknown> = {}) {
    for (const key of ["veribleBuild", "commandLineArguments", "flagFile", "executablePath", "timeoutMs"]) {
      await config.update(key, values[key], target);
    }
    await editorConfig.update("defaultFormatter", extensionId, target);
    await editorConfig.update("formatOnSave", false, target);
  }

  async function sample(name: string, text: string) {
    const file = join(root, name);
    await writeFile(file, text, "utf8");
    const document = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    const editor = await vscode.window.showTextDocument(document);
    return { document, editor };
  }

  async function test(name: string, action: () => Promise<void>) {
    await settings();
    await action();
    count++;
    console.log(`PASS: ${name}`);
  }

  async function formatFile(name: string, input: string): Promise<vscode.TextDocument> {
    const { document } = await sample(name, input);
    await vscode.commands.executeCommand("editor.action.formatDocument");
    assert.ok(await document.save());
    return document;
  }

  await test("default native formatting of an RTL counter is idempotent", async () => {
    const original = [
      "`define WIDTH 8",
      "module counter(input logic clk,output logic [`WIDTH-1:0] count);",
      "always_ff @(posedge clk)begin",
      "count<=count+1;",
      "end",
      "endmodule",
      "",
    ].join("\n");
    const document = await formatFile("counter.sv", original);
    const formatted = document.getText();
    assert.notStrictEqual(formatted, original);
    assert.match(formatted, /count\s*<=\s*count\s*\+\s*1;/u);
    assert.ok(formatted.includes("`define WIDTH 8"));
    await vscode.commands.executeCommand("editor.action.formatDocument");
    assert.strictEqual(document.getText(), formatted);
  });

  await test("old quoted argument string and explicit native build", async () => {
    await settings({
      veribleBuild: automaticBuild(process.platform, process.arch, release()),
      commandLineArguments: "--column_limit 60 --indentation_spaces 4",
    });
    const document = await formatFile("legacy-config.sv", basic);
    assert.match(document.getText(), /\n    initial a = 1;/u);
  });

  await test("project flag file and array argument override", async () => {
    await writeFile(join(root, "shared style.flags"), "# shared style\n--indentation_spaces=4\n--column_limit=100\n");
    await settings({
      flagFile: "shared style.flags",
      commandLineArguments: ["--indentation_spaces=6", "--column_limit=80"],
    });
    const document = await formatFile("array-config.sv", basic);
    assert.match(document.getText(), /\n      initial a = 1;/u);
  });

  await test("legacy --flagfile string with quoted spaces", async () => {
    await settings({ commandLineArguments: '--flagfile "shared style.flags"' });
    const document = await formatFile("quoted-flags.sv", basic);
    assert.match(document.getText(), /\n    initial a = 1;/u);
  });

  const info = JSON.parse(await readFile(join(installed.extensionPath, "verible_release_info.json"), "utf8")) as ReleaseInfo;
  const bundled = resolveBundledBuild(info, automaticBuild(process.platform, process.arch, release()), installed.extensionPath);
  const customDir = join(root, "custom formatter");
  await mkdir(customDir, { recursive: true });
  const custom = join(customDir, basename(bundled.executable));
  await copyFile(bundled.executable, custom);
  if (process.platform !== "win32") { await chmod(custom, 0o755); }

  await test("explicit relative executable path overrides legacy build selection", async () => {
    await settings({
      veribleBuild: "Ubuntu-19.10-eoan-x86_64",
      executablePath: relative(root, custom),
      commandLineArguments: "--indentation_spaces=4",
    });
    const document = await formatFile("custom-executable.sv", basic);
    assert.match(document.getText(), /\n    initial a = 1;/u);
  });

  await test("previous none/PATH setting", async () => {
    const original = process.env.PATH;
    process.env.PATH = customDir + delimiter + (original ?? "");
    try {
      await settings({ veribleBuild: "none", commandLineArguments: "--indentation_spaces=3" });
      const document = await formatFile("path-config.sv", basic);
      assert.match(document.getText(), /\n   initial a = 1;/u);
    } finally {
      if (original === undefined) { delete process.env.PATH; }
      else { process.env.PATH = original; }
    }
  });

  await test("native selection formats only the selected lines", async () => {
    const { document, editor } = await sample("selection.v", "module m;\n  initial a=1;\n  initial b=2;\nendmodule\n");
    editor.selection = new vscode.Selection(1, 0, 2, 0);
    await vscode.commands.executeCommand("editor.action.formatSelection");
    assert.ok(document.getText().includes("initial a = 1;"));
    assert.ok(document.getText().includes("initial b=2;"));
    assert.ok(await document.save());
  });

  await test("format changed Git lines uses the unsaved buffer and does not stage", async () => {
    const git = findOnPath("git");
    const gitRoot = execFileSync(git, ["rev-parse", "--show-toplevel"], { cwd: root, encoding: "utf8" }).trim();
    console.log(`Git fixture root: ${gitRoot}; executable: ${git}`);
    const uri = vscode.Uri.file(join(root, "changed.sv"));
    const document = await vscode.workspace.openTextDocument(uri);
    const editor = await vscode.window.showTextDocument(document);
    assert.ok(await editor.edit(edit => edit.replace(document.lineAt(1).range, "  initial a=7;")));
    await vscode.commands.executeCommand(commandPrefix + "formatChangedLines");
    assert.ok(document.getText().includes("initial a = 7;"), document.getText());
    assert.ok(document.getText().includes("initial b=2;"));
    assert.ok(document.isDirty);
    assert.ok((await readFile(uri.fsPath, "utf8")).includes("initial a=1;"));
    assert.strictEqual(execFileSync("git", ["status", "--porcelain", "--", "changed.sv"], { cwd: root, encoding: "utf8" }), "");
    assert.ok(await document.save());
  });

  await test("format-on-save respects configured style", async () => {
    await settings({ commandLineArguments: "--indentation_spaces=4" });
    await editorConfig.update("formatOnSave", true, target);
    const { document, editor } = await sample("on-save.sv", basic);
    assert.ok(await editor.edit(edit => edit.replace(document.lineAt(1).range, "initial a=3;")));
    assert.ok(await document.save());
    assert.match(await readFile(document.uri.fsPath, "utf8"), /\n    initial a = 3;/u);
    await editorConfig.update("formatOnSave", false, target);
  });

  await test("syntax errors leave source unchanged", async () => {
    const original = "module ; endmodule\n";
    const { document } = await sample("invalid.sv", original);
    await vscode.commands.executeCommand("editor.action.formatDocument");
    assert.strictEqual(document.getText(), original);
  });

  await test("formatter info and previous command IDs are available", async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const id of ["formatDocument", "formatSelection", "formatChangedLines", "showFormatterInfo"]) {
      assert.ok(commands.includes(commandPrefix + id));
    }
    await vscode.commands.executeCommand(commandPrefix + "showFormatterInfo");
  });

  await settings();
  console.log(`${count} installed VSIX scenarios passed.`);
}
