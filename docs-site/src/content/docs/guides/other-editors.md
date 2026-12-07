---
title: Testing in Other Editors
sidebar:
  badge:
    text: New
    variant: tip
---

ExTester downloads Microsoft's VS Code by default. Extensions are also published to editors built on VS Code, such as VSCodium and IBM Bob, and you can run the same tests in them. Point ExTester at an installed editor and it uses that instead of downloading VS Code.

## Pick the editor

Use one of these, on any command that sets up or runs tests (`get-vscode`, `get-chromedriver`, `install-vsix`, `install-from-marketplace`, `setup-tests`, `run-tests`, `setup-and-run`, `resolve`):

- `--code_path <path>`: the editor's installation. On macOS this is the `.app` bundle. On Linux and Windows it is the folder with the executable. A path inside the installation also works, such as the executable or the `bin/<name>` launcher that `/usr/bin/<name>` links to.
- `--editor <id>`: look for the editor in its default install location. Known editors are `vscode`, `vscodium`, `bob` and `bob-insiders`.

```shell
# IBM Bob on macOS, found in /Applications or ~/Applications
npx extest setup-and-run './out/ui-test/*.test.js' --editor bob

# VSCodium unpacked from a release archive
npx extest setup-and-run './out/ui-test/*.test.js' --code_path ./VSCodium-linux-x64
```

The environment variables `CODE_PATH` and `CODE_EDITOR`, and the `codePath` and `editor` fields of the `setup` and `run` sections of [extester.config.json](/vscode-extension-tester/guides/test-setup/#config-file-reference), do the same. The CLI option wins over the config, and the config wins over the environment variable.

`extest resolve` shows which editor a run would use, under `editor`:

```json
{
  "vscodeVersion": "1.126.0",
  "codeFolder": "/Applications/IBM Bob.app",
  "editor": {
    "id": "bob",
    "name": "IBM Bob",
    "version": "1.126.0",
    "baseVersion": "1.126.0",
    "executablePath": "/Applications/IBM Bob.app/Contents/MacOS/IBM Bob",
    "extensionGallery": "Open VSX"
  }
}
```

## What changes

- **Nothing is downloaded but ChromeDriver.** ExTester reads the Chromium version from the editor's binary and downloads the matching ChromeDriver.
- **Locators follow the VS Code version the editor is built on.** ExTester reads it from the editor's `product.json`: `vscodeVersion` where the editor numbers its own releases, otherwise `version` (VSCodium's build number is dropped, so `1.126.04524` is `1.126.0`). Set it yourself with `--code_base_version`, `codeBaseVersion` or `CODE_BASE_VERSION` when an editor does not record it. `--code_version` is ignored, because the installed editor is what it is.
- **Your own editor is not touched.** Settings live in the storage folder as usual, and extensions go to `<storage>/extensions` unless you set `--extensions_dir`, so a test run does not install anything into the editor you work in.
- **Extensions by ID come from the editor's gallery.** `install-from-marketplace` and `--install_dependencies` use the gallery in the editor's `product.json`, which is [Open VSX](https://open-vsx.org) for VSCodium and IBM Bob. An extension that is only on the Visual Studio Marketplace has to be installed from a `.vsix` there.

ExTester supports the [three latest VS Code releases](/vscode-extension-tester/getting-started/supported-versions/). It warns when an editor is built on an older VS Code. Most page objects still work there, because locators go back to old releases, but parts of the workbench that changed since may not match.

## Editors

| Editor              | `--editor`             | Default locations                                                                                             | Notes                                                                                                                                       |
| ------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| VS Code             | `vscode`               | `/Applications/Visual Studio Code.app`, `/usr/share/code`, `%LOCALAPPDATA%\Programs\Microsoft VS Code`         | Tests a VS Code you already have instead of a downloaded one.                                                                               |
| VSCodium            | `vscodium`             | `/Applications/VSCodium.app`, `/usr/share/codium`, `%LOCALAPPDATA%\Programs\VSCodium`                          | Download from [VSCodium releases](https://github.com/VSCodium/vscodium/releases). ExTester's own CI runs test groups in it.                |
| IBM Bob             | `bob`, `bob-insiders`  | `/Applications/IBM Bob.app`, `/usr/share/bobide`, `%LOCALAPPDATA%\Programs\IBM Bob`                            | Download from [bob.ibm.com](https://bob.ibm.com/download), which needs an IBMid. Releases 2.0 to 2.3 are built on VS Code 1.126.0.        |
| Any other           | —                      | —                                                                                                             | Use `--code_path`. Works for any editor that keeps VS Code's layout (`resources/app/product.json` and `out/cli.js`).                         |

`~/Applications` is searched on macOS too.
