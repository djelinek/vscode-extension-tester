---
title: Testing in an Installed Editor
sidebar:
  badge:
    text: New
    variant: tip
---

ExTester downloads VS Code for each test run by default. You can point it at an editor that is already installed instead: a VS Code you have, or an editor built on VS Code such as VSCodium or IBM Bob. ExTester then uses that editor and downloads only ChromeDriver.

## Pick the editor

Use one of these options. They work with every command that sets up or runs tests: `get-vscode`, `get-chromedriver`, `install-vsix`, `install-from-marketplace`, `setup-tests`, `run-tests`, `setup-and-run` and `resolve`.

- `--code_path <path>`: where the editor is installed. On macOS this is the `.app` bundle. On Linux and Windows it is the folder with the executable. A path inside the installation also works, such as the executable or the `bin/<name>` launcher that `/usr/bin/<name>` links to.
- `--editor <id>`: find the editor in its default install location. The ids are `vscode`, `vscodium` and `bob` (see [Editors](#editors)), plus those of [your own profiles](#your-own-editor-profile).

```shell
# the VS Code in /Applications, /usr/share/code or %LOCALAPPDATA%\Programs\Microsoft VS Code
npx extest setup-and-run './out/ui-test/*.test.js' --editor vscode

# IBM Bob in /Applications/IBM Bob.app or ~/Applications/IBM Bob.app
npx extest setup-and-run './out/ui-test/*.test.js' --editor bob

# any installation
npx extest setup-and-run './out/ui-test/*.test.js' --code_path ./VSCodium-linux-x64
```

You can also use the `codePath` and `editor` fields in the `setup` and `run` sections of [extester.config.json](/vscode-extension-tester/guides/test-setup/#config-file-reference), or the `EXTESTER_CODE_PATH` and `EXTESTER_EDITOR` environment variables. The CLI wins over the config, and the config wins over the environment. Path and editor go together: the first of these that names either one decides both, so `--editor vscode` searches the default locations even when the config or the environment sets a path.

Set both in one place to describe the installation at a path with a given profile, for example `--code_path ./my-build --editor vscode`. Every command reads both config sections, its own first, so `setup-tests` and `run-tests` always agree on the editor.

To see which editor a run would use, run `extest resolve`. It shows the editor under `editor`:

```json
{
  "vscodeVersion": "1.149.0",
  "codeFolder": "/Applications/Visual Studio Code.app",
  "editor": {
    "profileId": "vscode",
    "displayName": "Visual Studio Code",
    "executablePath": "/Applications/Visual Studio Code.app/Contents/MacOS/Code",
    "editorVersion": "1.149.0",
    "baseVersion": "1.149.0",
    "quality": "stable",
    "gallery": "Visual Studio Marketplace"
  }
}
```

The real output also includes the editor's `root` and `cliPath`.

## What changes

- **Only ChromeDriver is downloaded.** ExTester reads the Chromium version from the editor's binary and downloads the ChromeDriver that matches it.
- **The installed version is the version that is tested.** ExTester picks locators and default settings for the VS Code version the editor is built on, which it reads from the editor's `product.json` and `package.json`. `--code_version` is ignored, and you get a warning when it names another version. See [Set the VS Code version](#set-the-vs-code-version) for editors that don't record it.
- **Your own setup is left alone.** Settings live in the storage folder as usual. Extensions go to `<storage>/extensions` unless you set `--extensions_dir`, so a test run installs nothing into the editor you work in.
- **Extensions installed by ID come from the editor's gallery.** `install-from-marketplace` and `--install_dependencies` use the gallery named in the editor's `product.json`, which is [Open VSX](https://open-vsx.org) for VSCodium and IBM Bob. An extension that is only on the Visual Studio Marketplace has to be installed from a `.vsix` there.

ExTester supports the [three latest VS Code releases](/vscode-extension-tester/getting-started/supported-versions/), and it warns you when an editor is built on an older one. Most page objects still work there, because locators go back to old releases, but parts of the workbench that changed since then may not match.

An editor that ExTester has no profile for also works with `--code_path`, as long as it keeps VS Code's layout (`resources/app/product.json` and `out/cli.js`). Give it [a profile of your own](#your-own-editor-profile) when it needs settings or has a first-run screen.

## Editors

ExTester knows these editors by their `product.json` and finds them in their default install locations with `--editor`. On macOS, `~/Applications` is searched as well as `/Applications`.

| Editor   | `--editor` | Default locations                                                                                        | Notes                                                                                                                                                                                                                                                                              |
| -------- | ---------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VS Code  | `vscode`   | `/Applications/Visual Studio Code.app`, `/usr/share/code`, `%LOCALAPPDATA%\Programs\Microsoft VS Code` | Tests a VS Code you already have instead of a downloaded one.                                                                                                                                                                                                                      |
| VSCodium | `vscodium` | `/Applications/VSCodium.app`, `/usr/share/codium`, `%LOCALAPPDATA%\Programs\VSCodium` | ExTester downloads it when it is not installed, see [Downloaded editors](#downloaded-editors). Its build number is dropped from the version, so `1.143.17232` is VS Code 1.143.1. ExTester's own CI runs test groups in it. |
| IBM Bob  | `bob`      | `/Applications/IBM Bob.app`, `/usr/share/bobide`, `%LOCALAPPDATA%\Programs\IBM Bob`                    | Download from [bob.ibm.com](https://bob.ibm.com). Releases 2.0 to 2.3 are built on VS Code 1.126.0, below the oldest version ExTester supports. ExTester marks Bob's welcome screen as seen and keeps Bob's chat out of the secondary side bar, so tests start on a plain workbench. |

### First-run screens

Each run starts with a fresh user data dir, so an editor shows its first-run screens every time. IBM Bob's "Welcome to Bob" screen covers the whole workbench and no setting turns it off. ExTester marks it as seen in the editor's storage before launch, which needs Node.js 22.13 or newer (`node:sqlite`). On an older Node.js, ExTester prints a warning and clicks "Skip for now" once the workbench is ready, which opens Bob's chat.

## Downloaded editors

`--editor vscodium` downloads VSCodium into the storage folder when it is not installed in its default locations, as ExTester downloads VS Code. `--code_path` never downloads.

- `-c`/`--code_version` names the VS Code version VSCodium is built on, as for VS Code: `-c 1.143.1` gets the newest VSCodium build on VS Code 1.143.1, and `latest`, `min` and `max` work as usual. `-t insider` gets VSCodium Insiders.
- The archive comes from [VSCodium's GitHub releases](https://github.com/VSCodium/vscodium/releases) and is checked against the SHA-256 VSCodium publishes.
- The list of versions comes from the GitHub API, which allows 60 requests an hour without a token. Set `GITHUB_TOKEN` (or `GH_TOKEN`) to raise the limit, for example in GitHub Actions with `GITHUB_TOKEN: ${{ github.token }}`.
- Extensions go to `<storage>/extensions`, as for an installed editor.

IBM Bob can't be downloaded: install it from [bob.ibm.com](https://bob.ibm.com) first.

## Your own editor profile

A profile tells ExTester how to recognize an editor, where it is installed, and what it needs to start ready for tests. Write profiles for editors ExTester has no profile for into a JSON file, and pass it with `--editor_profile <file>`, the `editorProfile` config field or the `EXTESTER_EDITOR_PROFILE` environment variable. The file holds one profile or a list of them:

```json
{
  "id": "my-editor",
  "displayName": "My Editor",
  "applicationNames": ["my-editor"],
  "installLocations": {
    "darwin": ["/Applications/My Editor.app"],
    "linux": ["/usr/share/my-editor"],
    "win32": ["%LOCALAPPDATA%\\Programs\\My Editor"]
  },
  "settings": { "myEditor.showTips": false },
  "launchArgs": ["--disable-my-feature"],
  "applicationStorage": { "my-editor.welcome.seen": "true" },
  "startupScreens": [{ "name": "the welcome tour", "selector": ".welcome-tour", "close": ".welcome-tour .skip" }]
}
```

Only `id` is required:

- `id`: the name for `--editor`. It can't be the id of a built-in profile.
- `displayName`: the name in logs. It defaults to `id`.
- `applicationNames`: the `applicationName` values in `product.json` that identify the editor, so `--code_path` picks the profile on its own.
- `installLocations`: where `--editor` looks, per platform (`darwin`, `linux`, `win32`). `~` and `%VAR%` are expanded.
- `settings`: settings on top of ExTester's defaults. Your own settings still win.
- `launchArgs`: command line arguments added to every launch.
- `applicationStorage`: entries written to the editor's application storage (`User/globalStorage/state.vscdb`) before each launch, as strings (`"true"` for a boolean). Use it to mark a first-run screen as seen when no setting turns it off. It needs Node.js 22.13 or newer.
- `startupScreens`: screens to close once the workbench is ready, if they show. `selector` is the CSS selector of the screen and `close` the CSS selector of the control that closes it. Prefer classes over text, which may be translated.

The profile file is read on its own: `--editor_profile` adds profiles, and `--code_path` or `--editor` still pick the editor.

## Set the VS Code version

ExTester takes the VS Code version an editor is built on from `vscodeVersion` in its `product.json`, then from `version` there, then from its `package.json`. Some editors built on VS Code record only their own version, or none at all. Tell ExTester the VS Code version with `--code_base_version`:

```shell
npx extest setup-and-run './out/ui-test/*.test.js' --code_path /opt/my-editor --code_base_version 1.126.0
```

It must be a release version such as `1.126.0`, and it wins over what the editor says. In [extester.config.json](/vscode-extension-tester/guides/test-setup/#config-file-reference) the field is `codeBaseVersion`, and the environment variable is `EXTESTER_CODE_BASE_VERSION`.

The version belongs to the editor it describes. `--code_base_version` applies to the editor wherever it is named: on the CLI, in the config or in the environment. A `codeBaseVersion` in the config applies to the editor of its section, or to one named only by the environment, and is dropped when the CLI names another editor. In an `extends` chain, a file that names another editor (`codePath` or `editor`) drops the base file's `codeBaseVersion` too. `EXTESTER_CODE_BASE_VERSION` applies only to an editor named by `EXTESTER_CODE_PATH` or `EXTESTER_EDITOR`. A base version with no installed editor named at all is ignored with a warning.

The base version picks the locators and default settings ExTester uses. ChromeDriver is matched to the Chromium in the editor's binary when ExTester can read it. Otherwise it is matched to the Chromium of the VS Code release the base version names, so a wrong base version can then pick the wrong ChromeDriver.
