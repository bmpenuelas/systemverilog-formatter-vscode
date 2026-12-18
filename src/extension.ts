import * as vscode from "vscode";
import { readFile } from "fs/promises";
import { dirname, join, resolve } from "path";
import { release } from "os";
import { minimalEdits, selectionLines } from "./edits";
import {
  automaticBuild, expandFlagFiles, findOnPath, FormatterOptions, formatText, LineRange, macBuild,
  parseArguments, prepareBundledExecutable, relativeExecutable, ReleaseInfo, resolveBundledBuild,
} from "./formatter";
import { gitChangedLines } from "./git";
import { ProcessError, runProcess } from "./process";

const commandPrefix = "systemverilog-formatter-vscode.";
const languageIds = ["verilog", "systemverilog"];
const isFilesystemDocument = (document: vscode.TextDocument) =>
  !document.isUntitled && ["file", "vscode-remote"].includes(document.uri.scheme);

function projectFolder(document?: vscode.TextDocument): vscode.WorkspaceFolder | undefined {
  if (document && !document.isUntitled) { return vscode.workspace.getWorkspaceFolder(document.uri); }
  const folders = vscode.workspace.workspaceFolders;
  return folders?.length === 1 ? folders[0] : undefined;
}

export async function formatterOptions(extensionPath: string, document?: vscode.TextDocument): Promise<FormatterOptions> {
  const cfg = vscode.workspace.getConfiguration("systemverilogFormatter", document);
  const trusted = vscode.workspace.isTrusted;
  const folder = projectFolder(document);
  const documentDirectory = document && isFilesystemDocument(document)
    ? dirname(document.uri.fsPath) : undefined;
  const root = trusted ? folder?.uri.fsPath ?? documentDirectory ?? extensionPath : extensionPath;
  const cwd = trusted ? documentDirectory ?? root : extensionPath;
  const executableOverride = trusted ? cfg.get<string>("executablePath", "").trim() : "";
  const configuredBuild = cfg.get<string>("veribleBuild", "");
  // A bundled build selection is safe even in Restricted Mode (including
  // a user's legacy OS build). External PATH lookup still requires trust.
  const requestedBuild = trusted || configuredBuild !== "none" ? configuredBuild : "";
  const build = requestedBuild === "macOS" && process.platform === "darwin" ? macBuild(release(), process.arch) :
    requestedBuild || automaticBuild(process.platform, process.arch, release());
  let selected: Pick<FormatterOptions, "executable" | "source" | "versionHint">;
  if (executableOverride) {
    selected = { executable: relativeExecutable(executableOverride, root), source: "custom executable" };
  } else if (build === "none") {
    if (!trusted) { throw new Error("This platform requires an external Verible executable and a trusted workspace."); }
    selected = { executable: findOnPath("verible-verilog-format"), source: "PATH" };
  } else {
    const info = JSON.parse(await readFile(join(extensionPath, "verible_release_info.json"), "utf8")) as ReleaseInfo;
    selected = resolveBundledBuild(info, build, extensionPath);
    await prepareBundledExecutable(selected.executable);
  }
  const flagFile = trusted ? cfg.get<string>("flagFile", "").trim() : "";
  const file = flagFile ? resolve(root, flagFile) : undefined;
  const configuredArgs = trusted ? parseArguments(cfg.get<string | string[]>("commandLineArguments", "")) : [];
  const args = await expandFlagFiles(file ? [`--flagfile=${file}`, ...configuredArgs] : configuredArgs, cwd);
  const configuredTimeout = cfg.get<number>("timeoutMs", 10000);
  const timeoutMs = Number.isFinite(configuredTimeout) ? Math.min(120000, Math.max(100, configuredTimeout)) : 10000;
  return { ...selected, args, cwd, timeoutMs, flagFile: file, inputName: document?.fileName };
}

export function activate(context: vscode.ExtensionContext) {
  const output = vscode.window.createOutputChannel("SystemVerilog Formatter");
  context.subscriptions.push(output);

  function report(error: unknown) {
    if (error instanceof ProcessError && error.kind === "cancelled") { return; }
    const message = error instanceof Error ? error.message : String(error);
    output.appendLine(`[${new Date().toISOString()}] ${message}`);
    // Keep details available without opening the panel on every format-on-save.
    void vscode.window.showErrorMessage(`SystemVerilog Formatter: ${message.split(/\r?\n/u)[0]}`, "Show Output")
      .then(choice => { if (choice === "Show Output") { output.show(true); } });
  }

  async function edits(
    document: vscode.TextDocument, token: vscode.CancellationToken, ranges?: readonly LineRange[],
    onlyChanged = false
  ): Promise<vscode.TextEdit[]> {
    const version = document.version;
    const before = document.getText();
    try {
      const options = await formatterOptions(context.extensionPath, document);
      if (onlyChanged) {
        if (!vscode.workspace.isTrusted) { throw new Error("Format changed lines requires a trusted workspace."); }
        if (!isFilesystemDocument(document)) {
          throw new Error("Save the document in a Git repository before formatting changed lines.");
        }
        ranges = await gitChangedLines(document.uri.fsPath, before, options.timeoutMs, token);
      }
      if (document.version !== version || token.isCancellationRequested) { return []; }
      const formatted = await formatText(before, options, ranges, token);
      if (document.version !== version || token.isCancellationRequested) { return []; }
      if (formatted.warnings.trim()) { output.appendLine(formatted.warnings.trim()); }
      return minimalEdits(before, formatted.text).map(edit => vscode.TextEdit.replace(
        new vscode.Range(document.positionAt(edit.start), document.positionAt(edit.end)), edit.text
      ));
    } catch (error) {
      if (!token.isCancellationRequested) { report(error); }
      return [];
    }
  }

  context.subscriptions.push(
    vscode.languages.registerDocumentFormattingEditProvider(languageIds, {
      provideDocumentFormattingEdits: (document, _options, token) => edits(document, token),
    }),
    vscode.languages.registerDocumentRangeFormattingEditProvider(languageIds, {
      provideDocumentRangeFormattingEdits: (document, range, _options, token) =>
        edits(document, token, [selectionLines(range.start.line, range.end.line, range.end.character)]),
    })
  );

  function registerFormatCommand(name: string, selection = false, onlyChanged = false) {
    context.subscriptions.push(vscode.commands.registerCommand(commandPrefix + name, async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !languageIds.includes(editor.document.languageId)) { return; }
      const ranges = selection ? editor.selections.filter(value => !value.isEmpty).map(value =>
        selectionLines(value.start.line, value.end.line, value.end.character)) : undefined;
      const version = editor.document.version;
      await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification, title: "Formatting SystemVerilog", cancellable: true,
      }, async (_progress, token) => {
        const changes = await edits(editor.document, token, ranges, onlyChanged);
        if (!changes.length || token.isCancellationRequested || editor.document.version !== version) { return; }
        await editor.edit(builder => changes.forEach(change => builder.replace(change.range, change.newText)));
      });
    }));
  }

  registerFormatCommand("formatDocument");
  registerFormatCommand("formatSelection", true);
  registerFormatCommand("formatChangedLines", false, true);

  context.subscriptions.push(vscode.commands.registerCommand(commandPrefix + "showFormatterInfo", async () => {
    try {
      const options = await formatterOptions(context.extensionPath, vscode.window.activeTextEditor?.document);
      output.appendLine(`\nFormatter information\nBuild: ${options.source}\nExecutable: ${options.executable}\nWorking directory: ${options.cwd}\nFlag file: ${options.flagFile ?? "(none)"}\nArguments: ${JSON.stringify(options.args)}\nTimeout: ${options.timeoutMs} ms\nWorkspace trusted: ${vscode.workspace.isTrusted}`);
      const version = await runProcess(options.executable, ["--version"], { cwd: options.cwd, timeoutMs: options.timeoutMs });
      if (version.code !== 0) { throw new Error(`Could not query Verible version: ${version.stderr.trim()}`); }
      output.appendLine(version.stdout.trim() || version.stderr.trim() || options.versionHint || "(unknown version)");
      output.show(true);
    } catch (error) { report(error); }
  }));
}

export function deactivate() {}
