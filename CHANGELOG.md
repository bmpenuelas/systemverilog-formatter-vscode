# Changelog

## 3.5.0

- Updated the bundled Windows, Linux x64 and Linux ARM64 formatters to the December 2026 Verible release.
- Added the official Intel macOS build and retained an older Apple Silicon build for compatible macOS versions, along with all four legacy Linux builds.
- Reduced the universal VSIX to only the official formatter binaries, their license notices and the extension runtime. Demo media is hosted in the repository.
- Added native range formatting, Git changed-line formatting, and a formatter information command.
- Added project flag files, an explicit executable path and configurable formatting timeouts.
- Formatting now uses asynchronous, shell-free execution with cancellation and minimal document edits.
- Preserved existing build settings, historical distribution aliases, command IDs and the string argument format. Shell expansion and process-control arguments are no longer supported, and external executables and custom arguments require Workspace Trust.
- Updated the development toolchain and added formatter, VS Code integration, compatibility and packaged-extension tests.

The minimum supported VS Code version remains 1.65.
