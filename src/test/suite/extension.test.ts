import * as assert from "assert";
import * as vscode from "vscode";
import { formattingSmoke } from "../compatibility";

suite("VS Code formatting providers", () => {
  test("native document formatting is idempotent on an unsaved SystemVerilog buffer", formattingSmoke);

  test("native selection formatting leaves a following line unchanged", async () => {
    const document = await vscode.workspace.openTextDocument({
      language: "verilog", content: "module m;\n  initial a=1;\n  initial b=2;\nendmodule\n",
    });
    const selection = new vscode.Range(1, 0, 2, 0);
    const changes = await vscode.commands.executeCommand<vscode.TextEdit[]>(
      "vscode.executeFormatRangeProvider", document.uri, selection, { insertSpaces: true, tabSize: 2 },
    );
    assert.ok(changes?.length);
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.set(document.uri, changes);
    assert.ok(await vscode.workspace.applyEdit(workspaceEdit));
    assert.ok(document.getText().includes("initial a = 1;"));
    assert.ok(document.getText().includes("initial b=2;"));
  });

  test("new commands are registered", async () => {
    const commands = await vscode.commands.getCommands(true);
    for (const command of ["formatDocument", "formatSelection", "formatChangedLines", "showFormatterInfo"]) {
      assert.ok(commands.includes("systemverilog-formatter-vscode." + command));
    }
  });
});
