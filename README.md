# SystemVerilog and Verilog Formatter for VS Code

Format SystemVerilog and Verilog in VS Code with [Verible](https://github.com/chipsalliance/verible). It works offline and includes native formatter binaries, so no separate installation is required on supported platforms.

![](media/demo_0.gif)

## Installation

Install **SystemVerilog and Verilog Formatter** from the [Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=bmpenuelas.systemverilog-formatter-vscode) or [Open VSX](https://open-vsx.org/extension/bmpenuelas/systemverilog-formatter-vscode). You can also build the extension from source and install its VSIX.

## Bundled Verible builds

| Build setting | Platform | Version | Upstream release |
| --- | --- | --- | --- |
| `win64` | Windows x64 | `v0.0-4318-g18044dc8` | [2026-12-10](https://github.com/chipsalliance/verible/releases/tag/v0.0-4318-g18044dc8) |
| `linux-static-x86_64` | Linux x86_64 | `v0.0-4318-g18044dc8` | 2026-12-10 |
| `linux-static-arm64` | Linux ARM64 | `v0.0-4318-g18044dc8` | 2026-12-10 |
| `macOS` | macOS Apple Silicon 26.5+ | `v0.0-4318-g18044dc8` | 2026-12-10 |
| `macOS-legacy` | macOS Apple Silicon 14.5–26.4 | `v0.0-3969-g6a70680a` | [2025-04-22](https://github.com/chipsalliance/verible/releases/tag/v0.0-3969-g6a70680a) |
| `macOS-intel` | macOS Intel x86_64 13.1+ | `v0.0-3862-g936dfb1d` | [2024-12-02](https://github.com/chipsalliance/verible/releases/tag/v0.0-3862-g936dfb1d) |
| `CentOS-6-archived` | CentOS 6.10 x86_64 | `v0.0-520-g650c6cc` | [2020-08-06](https://github.com/chipsalliance/verible/releases/tag/v0.0-520-g650c6cc) |
| `CentOS-8-archived` | CentOS 8.2 x86_64 | `v0.0-520-g650c6cc` | 2020-08-06 |
| `Ubuntu-14-archived` | Ubuntu 14.04 x86_64 | `v0.0-520-g650c6cc` | 2020-08-06 |
| `Ubuntu-19-archived` | Ubuntu 19.10 x86_64 | `v0.0-520-g650c6cc` | 2020-08-06 |

The default empty `systemverilogFormatter.veribleBuild` value selects the native build automatically, including the compatible macOS version and architecture. The original four archived Linux builds remain selectable; they have limited support and may not recognize newer SystemVerilog constructs or flags.

Existing users can keep their settings and keyboard shortcuts. Historical distribution names (such as `Ubuntu-19.10-eoan-x86_64`) remain accepted as aliases for the corresponding archived build.

Set `veribleBuild` to an entry above to select it explicitly. On macOS, the existing `macOS` value also selects the compatible build for the extension host, including Intel Macs. The Intel build is the verified official upstream Intel release from December 2024. For other platforms or older macOS versions, supply a compatible Verible executable yourself:

```json
{
  "systemverilogFormatter.veribleBuild": "none"
}
```

This searches for `verible-verilog-format` on PATH. An explicit `executablePath` takes precedence over `veribleBuild`:

```json
{
  "systemverilogFormatter.executablePath": "tools/verible/bin/verible-verilog-format"
}
```

Paths can be absolute or relative to the document's workspace folder (or the file directory when no folder is open). In a remote workspace, ensure the executable is available to the remote extension host.

## Formatting

The extension supports VS Code's built-in **Format Document**, **Format Selection**, and format-on-save. Select this extension as your default formatter for both language modes:

```json
{
  "[systemverilog]": {
    "editor.defaultFormatter": "bmpenuelas.systemverilog-formatter-vscode",
    "editor.formatOnSave": true
  },
  "[verilog]": {
    "editor.defaultFormatter": "bmpenuelas.systemverilog-formatter-vscode"
  }
}
```

The existing command-palette commands are also available:

- **SystemVerilog Formatter - Format this file**
- **SystemVerilog Formatter - Format selection** (supports multiple selections)
- **SystemVerilog Formatter - Format changed lines** — formats added/modified lines in the current buffer relative to Git HEAD, including unsaved edits. Deleted-only changes are skipped; new files are treated as entirely new. The command does not stage or write files. Verible can skip an alignment block when formatting just part of it.
- **SystemVerilog Formatter - Show formatter info** — shows the resolved executable, version, effective style arguments, project flag file, working directory and timeout in the Output panel.

Formatting uses the current buffer rather than the file on disk. It preserves the document's line endings and leaves the document unchanged on errors or cancellation.

## Configuration

Verible's style can be customized with [formatter arguments](https://chipsalliance.github.io/verible/verilog_format.html). The original argument string is still supported; you can also supply an array of individual arguments to avoid quoting issues:

```json
{
  "systemverilogFormatter.commandLineArguments": [
    "--column_limit=80",
    "--indentation_spaces=4"
  ],
  "systemverilogFormatter.timeoutMs": 10000
}
```

Or share a project style file. Create `.verible-format.flags` at the root of your workspace:

```text
--column_limit=100
--indentation_spaces=2
--named_port_alignment=align
```

Then set:

```json
{
  "systemverilogFormatter.flagFile": ".verible-format.flags"
}
```

A flag file uses one style flag per line, optionally with `#` comment lines, and can be shared with the Verible CLI using `--flagfile`. Explicit `commandLineArguments` are applied afterward. The extension manages input, output, error checking, and line selection, so process-control flags such as `--inplace` and `--lines` are not accepted as style flags. No shell substitution or expansion is performed.

The original space-separated argument string (for example `"--column_limit 80 --indentation_spaces 4"`) still works. If an executable was previously located only by a custom shell, set its explicit `executablePath` instead. Newer Verible releases can produce different whitespace from earlier versions even when settings are unchanged.

In Restricted Mode, only bundled formatters with default style settings run. A user-selected bundled legacy version is still allowed. Custom executables, PATH lookup, flag files, additional arguments, and Git formatting require Workspace Trust.

## Development

Use Node.js 24 and `tar` on PATH for development and packaging. From a clean checkout:

```sh
npm ci
npm run verible:install
npm run development:extension:build
npm run development:extension:check:lint
npm run development:extension:check:test
npm run development:extension:check:test:compatibility
npm run production:extension:package
npm run production:extension:package:check
npm run production:extension:package:check:installed
```

The main test suite includes unit/native binary checks and VS Code integration tests. The separate compatibility smoke test uses VS Code 1.65.2, matching the existing minimum supported API version. The package check inspects and smoke-tests the produced VSIX; the installed check installs the actual VSIX in an isolated VS Code profile and exercises its formatting and configuration.

To update Verible, change the pinned release in `reusable-dev-scripts.config.mjs`, run `npm run verible:update`, and review the vendor lockfile, release metadata and test results. Confirm platform architecture and minimum OS compatibility before replacing a bundle. The four archived Linux downloads are pinned too; the installer extracts only their formatter and license files without unpacking obsolete symlink aliases.

The universal VSIX contains only the unchanged official formatter binaries, their license notices and the extension's runtime files. The other Verible tools and demo media are not shipped; the demo remains available in this repository.

## License

This extension is released under the **MIT** license. Verible is licensed under **Apache-2.0**; its binaries are obtained from the [CHIPS Alliance releases](https://github.com/chipsalliance/verible/releases). The upstream [current license and notices](licenses/verible/LICENSE) and [2020 license](licenses/verible/LICENSE-2020) are shipped with the extension, alongside the notices from the four historical Linux archives.
