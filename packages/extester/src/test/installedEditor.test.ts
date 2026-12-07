/**
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License", destination); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *      https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import assert from 'assert';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import {
	detectEditorProfile,
	describeInstalledEditor,
	expandLocation,
	findInstallLocation,
	getEditorProfile,
	getExtensionGallery,
	installedEditorOptionsFromEnv,
	parseBaseVersion,
	resolveInstalledEditor,
	type EditorProfile,
	type ProductJson,
} from '../util/installedEditor';
import { CodeUtil, ReleaseQuality } from '../util/codeUtil';
import { ExTester } from '../extester';
import { editorOptions } from '../cli';

const BOB_PRODUCT: ProductJson = {
	nameShort: 'IBM Bob',
	nameLong: 'IBM Bob',
	applicationName: 'bobide',
	dataFolderName: '.bobide',
	urlProtocol: 'ibm-bob',
	quality: 'stable',
	version: '1.126.0',
	extensionsGallery: { serviceUrl: 'https://open-vsx.org/vscode/gallery' },
};

/** Lay out an installation the way the editor's installer does, without real binaries */
function fakeLinuxInstall(root: string, product: ProductJson): void {
	fs.outputJSONSync(path.join(root, 'resources', 'app', 'product.json'), product);
	fs.outputFileSync(path.join(root, 'resources', 'app', 'out', 'cli.js'), '');
	fs.outputFileSync(path.join(root, product.applicationName!), '');
	// the launcher script that /usr/bin/<applicationName> links to
	fs.outputFileSync(path.join(root, 'bin', product.applicationName!), '');
}

function fakeMacInstall(app: string, product: ProductJson, executable: string): void {
	fs.outputJSONSync(path.join(app, 'Contents', 'Resources', 'app', 'product.json'), product);
	fs.outputFileSync(path.join(app, 'Contents', 'Resources', 'app', 'out', 'cli.js'), '');
	fs.outputFileSync(path.join(app, 'Contents', 'MacOS', executable), '');
	fs.outputFileSync(path.join(app, 'Contents', 'Info.plist'), `<plist><dict><key>CFBundleExecutable</key>\n\t<string>${executable}</string></dict></plist>`);
}

function fakeWindowsInstall(root: string, product: ProductJson): void {
	// VS Code 1.10x+ keeps the app in a folder named after the commit
	const app = path.join(root, '0123abcd', 'resources', 'app');
	fs.outputJSONSync(path.join(app, 'product.json'), product);
	fs.outputFileSync(path.join(app, 'out', 'cli.js'), '');
	fs.outputFileSync(path.join(root, `${product.nameShort}.exe`), '');
}

describe('Installed editors', () => {
	let tmp: string;

	beforeEach(() => {
		tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'extester-editor-'));
	});

	afterEach(() => {
		fs.removeSync(tmp);
	});

	describe('parseBaseVersion', () => {
		it('reads the VS Code version from editor version strings', () => {
			assert.strictEqual(parseBaseVersion('1.126.0'), '1.126.0');
			assert.strictEqual(parseBaseVersion('1.126.0+bob2.3.0'), '1.126.0');
			assert.strictEqual(parseBaseVersion('1.149.0-insider'), '1.149.0');
			assert.strictEqual(parseBaseVersion(' 1.99.3 '), '1.99.3');
		});

		it('gives nothing for versions that are not VS Code versions', () => {
			assert.strictEqual(parseBaseVersion(undefined), undefined);
			assert.strictEqual(parseBaseVersion('2.3'), undefined);
			assert.strictEqual(parseBaseVersion('latest'), undefined);
		});
	});

	describe('profiles', () => {
		it('recognizes IBM Bob and its Insiders build by product.json', () => {
			assert.strictEqual(detectEditorProfile(BOB_PRODUCT).id, 'bob');
			assert.strictEqual(detectEditorProfile({ ...BOB_PRODUCT, applicationName: 'bobide-insiders', nameShort: 'IBM Bob - Insiders' }).id, 'bob-insiders');
		});

		it('recognizes VS Code and VSCodium', () => {
			assert.strictEqual(detectEditorProfile({ applicationName: 'code' }).id, 'vscode');
			assert.strictEqual(detectEditorProfile({ applicationName: 'code-insiders' }).id, 'vscode');
			assert.strictEqual(detectEditorProfile({ applicationName: 'codium' }).id, 'vscodium');
		});

		it('falls back to a generic profile named after the editor', () => {
			const profile = detectEditorProfile({ applicationName: 'someeditor', nameLong: 'Some Editor' });
			assert.strictEqual(profile.id, 'generic');
			assert.strictEqual(profile.displayName, 'Some Editor');
		});

		it('looks profiles up by id and lists the known ones for an unknown id', () => {
			assert.strictEqual(getEditorProfile('Bob').id, 'bob');
			assert.throws(() => getEditorProfile('notepad'), /Unknown editor 'notepad', known editors: vscode, vscodium, bob-insiders, bob/);
		});
	});

	describe('getExtensionGallery', () => {
		it('names the gallery from product.json', () => {
			assert.strictEqual(getExtensionGallery(BOB_PRODUCT), 'Open VSX');
			assert.strictEqual(
				getExtensionGallery({ extensionsGallery: { serviceUrl: 'https://marketplace.visualstudio.com/_apis/public/gallery' } }),
				'Visual Studio Marketplace',
			);
			assert.strictEqual(getExtensionGallery({ extensionsGallery: { serviceUrl: 'https://gallery.example.com' } }), 'custom');
			assert.strictEqual(getExtensionGallery({}), 'none');
		});
	});

	describe('install locations', () => {
		it('expands ~ and %VAR%, and skips locations with an unset variable', () => {
			assert.strictEqual(expandLocation('~/Applications/IBM Bob.app', {}, '/home/me'), path.normalize('/home/me/Applications/IBM Bob.app'));
			assert.strictEqual(expandLocation('%LOCALAPPDATA%/Programs/IBM Bob', { LOCALAPPDATA: '/appdata' }), path.normalize('/appdata/Programs/IBM Bob'));
			assert.strictEqual(expandLocation('%LOCALAPPDATA%/Programs/IBM Bob', {}), undefined);
		});

		it('finds the first default location that exists', () => {
			const second = path.join(tmp, 'second');
			fs.mkdirpSync(second);
			const profile: EditorProfile = { ...getEditorProfile('bob'), installLocations: { linux: [path.join(tmp, 'first'), second] } };
			assert.strictEqual(findInstallLocation(profile, 'linux'), second);
			assert.strictEqual(findInstallLocation(profile, 'win32'), undefined);
		});
	});

	describe('resolveInstalledEditor', () => {
		it('resolves a Linux installation from its folder', () => {
			const root = path.join(tmp, 'bobide');
			fakeLinuxInstall(root, BOB_PRODUCT);
			const editor = resolveInstalledEditor({ codePath: root }, 'linux');
			assert.strictEqual(editor.root, fs.realpathSync(root));
			assert.strictEqual(editor.executablePath, path.join(fs.realpathSync(root), 'bobide'));
			assert.strictEqual(editor.cliPath, path.join(fs.realpathSync(root), 'resources', 'app', 'out', 'cli.js'));
			assert.strictEqual(editor.baseVersion, '1.126.0');
			assert.strictEqual(editor.profile.id, 'bob');
			assert.strictEqual(editor.quality, 'stable');
			assert.strictEqual(editor.gallery, 'Open VSX');
		});

		it('resolves a Linux installation from a link to its launcher script', function () {
			if (process.platform === 'win32') {
				this.skip();
			}
			const root = path.join(tmp, 'share', 'bobide');
			fakeLinuxInstall(root, BOB_PRODUCT);
			const link = path.join(tmp, 'bin-bobide');
			fs.symlinkSync(path.join(root, 'bin', 'bobide'), link);
			const editor = resolveInstalledEditor({ codePath: link }, 'linux');
			assert.strictEqual(editor.root, fs.realpathSync(root));
			assert.strictEqual(editor.executablePath, path.join(fs.realpathSync(root), 'bobide'));
		});

		it('resolves a macOS app bundle from the bundle or its executable', () => {
			const app = path.join(tmp, 'IBM Bob.app');
			fakeMacInstall(app, BOB_PRODUCT, 'IBM Bob');
			const fromBundle = resolveInstalledEditor({ codePath: app }, 'darwin');
			const executable = path.join(fs.realpathSync(app), 'Contents', 'MacOS', 'IBM Bob');
			assert.strictEqual(fromBundle.root, fs.realpathSync(app));
			assert.strictEqual(fromBundle.executablePath, executable);
			assert.strictEqual(fromBundle.cliPath, path.join(fs.realpathSync(app), 'Contents', 'Resources', 'app', 'out', 'cli.js'));
			assert.strictEqual(resolveInstalledEditor({ codePath: executable }, 'darwin').root, fs.realpathSync(app));
		});

		it('resolves a macOS bundle whose executable is still called Electron', () => {
			const app = path.join(tmp, 'VSCodium.app');
			fakeMacInstall(app, { applicationName: 'codium', nameShort: 'VSCodium', version: '1.99.3' }, 'Electron');
			const editor = resolveInstalledEditor({ codePath: app }, 'darwin');
			assert.strictEqual(path.basename(editor.executablePath), 'Electron');
			assert.strictEqual(editor.profile.id, 'vscodium');
		});

		it('resolves a Windows installation with the app in a commit folder', () => {
			const root = path.join(tmp, 'IBM Bob');
			fakeWindowsInstall(root, BOB_PRODUCT);
			const editor = resolveInstalledEditor({ codePath: root }, 'win32');
			assert.strictEqual(editor.executablePath, path.join(fs.realpathSync(root), 'IBM Bob.exe'));
			assert.strictEqual(editor.cliPath, path.join(fs.realpathSync(root), '0123abcd', 'resources', 'app', 'out', 'cli.js'));
		});

		it('prefers vscodeVersion from product.json for editors with their own version numbers', () => {
			const root = path.join(tmp, 'cursor');
			fakeLinuxInstall(root, { applicationName: 'cursor', nameLong: 'Cursor', version: '2.1.0', vscodeVersion: '1.105.1' });
			const editor = resolveInstalledEditor({ codePath: root }, 'linux');
			assert.strictEqual(editor.baseVersion, '1.105.1');
			assert.strictEqual(editor.profile.id, 'generic');
			assert.strictEqual(describeInstalledEditor(editor), `Cursor 2.1.0 (built on VS Code 1.105.1) at ${fs.realpathSync(root)}, extensions from none`);
		});

		it('drops the build number VSCodium appends to the patch number', () => {
			const root = path.join(tmp, 'codium');
			fakeLinuxInstall(root, { applicationName: 'codium', nameLong: 'VSCodium', version: '1.126.04524' });
			assert.strictEqual(resolveInstalledEditor({ codePath: root }, 'linux').baseVersion, '1.126.0');
			fakeLinuxInstall(root, { applicationName: 'codium', nameLong: 'VSCodium', version: '1.143.17232' });
			assert.strictEqual(resolveInstalledEditor({ codePath: root }, 'linux').baseVersion, '1.143.1');
			fakeLinuxInstall(root, { applicationName: 'codium', nameLong: 'VSCodium', version: '1.98.2' });
			assert.strictEqual(resolveInstalledEditor({ codePath: root }, 'linux').baseVersion, '1.98.2');
		});

		it('takes the base version from the option over product.json', () => {
			const root = path.join(tmp, 'bobide');
			fakeLinuxInstall(root, BOB_PRODUCT);
			assert.strictEqual(resolveInstalledEditor({ codePath: root, baseVersion: '1.127.0' }, 'linux').baseVersion, '1.127.0');
			assert.throws(() => resolveInstalledEditor({ codePath: root, baseVersion: 'new' }, 'linux'), /--code_base_version new is not a VS Code version/);
		});

		it('asks for the base version when product.json does not tell', () => {
			const root = path.join(tmp, 'odd');
			fakeLinuxInstall(root, { applicationName: 'odd', nameLong: 'Odd Editor', version: '7' });
			assert.throws(
				() => resolveInstalledEditor({ codePath: root }, 'linux'),
				/Cannot tell which VS Code version Odd Editor is built on, set it with --code_base_version/,
			);
		});

		it('marks an insider build', () => {
			const root = path.join(tmp, 'bobide-insiders');
			fakeLinuxInstall(root, { ...BOB_PRODUCT, applicationName: 'bobide-insiders', nameShort: 'IBM Bob - Insiders', quality: 'insider' });
			const editor = resolveInstalledEditor({ codePath: root }, 'linux');
			assert.strictEqual(editor.quality, 'insider');
			assert.strictEqual(editor.profile.id, 'bob-insiders');
		});

		it('explains what is wrong with a path that is not an editor', () => {
			assert.throws(() => resolveInstalledEditor({ codePath: path.join(tmp, 'missing') }, 'linux'), /does not exist/);
			assert.throws(() => resolveInstalledEditor({ codePath: tmp }, 'linux'), /No product.json found/);
			const noCli = path.join(tmp, 'nocli');
			fs.outputJSONSync(path.join(noCli, 'resources', 'app', 'product.json'), BOB_PRODUCT);
			assert.throws(() => resolveInstalledEditor({ codePath: noCli }, 'linux'), /extensions cannot be installed/);
		});

		it('tells where it looked when --editor finds no installation', () => {
			assert.throws(
				() => resolveInstalledEditor({ editor: 'bob' }, 'aix'),
				/IBM Bob is not installed in its default locations \(none known on this platform\)/,
			);
		});

		it('needs a path or an editor', () => {
			assert.throws(() => resolveInstalledEditor({}, 'linux'), /Set --code_path or --editor/);
		});
	});

	describe('options', () => {
		it('falls back to the environment variables', () => {
			assert.deepStrictEqual(
				installedEditorOptionsFromEnv({ editor: 'bob' }, { CODE_PATH: '/opt/bob', CODE_EDITOR: 'vscodium', CODE_BASE_VERSION: '' }),
				{
					codePath: '/opt/bob',
					editor: 'bob',
					baseVersion: undefined,
				},
			);
		});

		it('takes CLI options over the config sections, in order', () => {
			assert.deepStrictEqual(
				editorOptions({ editor: 'vscodium' }, { codePath: '/setup', editor: 'bob' }, { codePath: '/run', codeBaseVersion: '1.126.0' }),
				{
					codePath: '/setup',
					editor: 'vscodium',
					baseVersion: '1.126.0',
				},
			);
		});
	});

	describe('CodeUtil with an installed editor', () => {
		const savedEnv = { ...process.env };
		let root: string;

		beforeEach(() => {
			root = path.join(tmp, 'install');
			fakeLinuxInstall(root, BOB_PRODUCT);
			delete process.env.EXTENSIONS_FOLDER;
			delete process.env.CODE_PATH;
			delete process.env.CODE_EDITOR;
			delete process.env.CODE_BASE_VERSION;
		});

		afterEach(() => {
			process.env = { ...savedEnv };
		});

		it('uses the installation, its base version, and a private extensions folder', async function () {
			if (process.platform !== 'linux') {
				this.skip();
			}
			const storage = path.join(tmp, 'storage');
			const code = new CodeUtil(storage, ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			assert.strictEqual(code.getCodeFolder(), fs.realpathSync(root));
			assert.strictEqual(code.getInstalledEditor()?.profile.id, 'bob');
			// no network: the installed editor stands for its base version whatever is asked for
			assert.strictEqual(await code.resolveVersion('latest'), '1.126.0');
			assert.strictEqual(await code.resolveVersion('1.149.0'), '1.126.0');
			assert.strictEqual((code as unknown as { extensionsFolder: string }).extensionsFolder, path.join(storage, 'extensions'));
			// nothing is downloaded
			await code.downloadVSCode('latest');
			assert.ok(!fs.existsSync(path.join(storage, 'VSCode-linux-x64')));
		});

		it('keeps an extensions folder that was asked for', function () {
			if (process.platform !== 'linux') {
				this.skip();
			}
			const code = new CodeUtil(path.join(tmp, 'storage'), ReleaseQuality.Stable, path.join(tmp, 'exts'), undefined, { codePath: root });
			assert.strictEqual((code as unknown as { extensionsFolder: string }).extensionsFolder, path.join(tmp, 'exts'));
		});

		it('is found through CODE_PATH, as VSBrowser does', function () {
			if (process.platform !== 'linux') {
				this.skip();
			}
			process.env.CODE_PATH = root;
			const code = new CodeUtil(path.join(tmp, 'storage'));
			assert.strictEqual(code.getCodeFolder(), fs.realpathSync(root));
		});

		it('is reported by resolveSetup', async function () {
			if (process.platform !== 'linux') {
				this.skip();
			}
			const extest = new ExTester(path.join(tmp, 'storage'), ReleaseQuality.Stable, undefined, undefined, { codePath: root });
			const resolved = await extest.resolveSetup();
			assert.strictEqual(resolved.vscodeVersion, '1.126.0');
			assert.strictEqual(resolved.codeFolder, fs.realpathSync(root));
			assert.deepStrictEqual(resolved.editor, {
				id: 'bob',
				name: 'IBM Bob',
				version: '1.126.0',
				baseVersion: '1.126.0',
				executablePath: path.join(fs.realpathSync(root), 'bobide'),
				extensionGallery: 'Open VSX',
			});
		});
	});
});
