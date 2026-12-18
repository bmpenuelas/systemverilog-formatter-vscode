import * as assert from "assert";
import * as vscode from "vscode";

export async function formattingSmoke(): Promise<void> {
  const extension = vscode.extensions.getExtension("bmpenuelas.systemverilog-formatter-vscode");
  assert.ok(extension);
  await extension.activate();
  const document = await vscode.workspace.openTextDocument({
    language: "systemverilog", content: "module m;\nwire a=1;\nendmodule\n",
  });
  const result = await vscode.commands.executeCommand<vscode.TextEdit[]>(
    "vscode.executeFormatDocumentProvider", document.uri, { insertSpaces: true, tabSize: 2 },
  );
  assert.ok(result?.length, "The native document formatter must return edits");
  const workspaceEdit = new vscode.WorkspaceEdit();
  workspaceEdit.set(document.uri, result);
  assert.ok(await vscode.workspace.applyEdit(workspaceEdit));
  assert.ok(document.getText().includes("wire a = 1;"));
  const repeated = await vscode.commands.executeCommand<vscode.TextEdit[]>(
    "vscode.executeFormatDocumentProvider", document.uri, { insertSpaces: true, tabSize: 2 },
  );
  assert.strictEqual(repeated?.length ?? 0, 0, "Formatting must be idempotent");
}

export async function run(): Promise<void> {
  await formattingSmoke();
  console.log("Formatter compatibility smoke test passed.");
}
