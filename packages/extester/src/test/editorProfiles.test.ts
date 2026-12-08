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
import { By, error, WebDriver, WebElement } from 'selenium-webdriver';
import {
	applicationStoragePath,
	BaseEditorProfile,
	BOB_PROFILE,
	closeStartupScreen,
	createDefaultRegistry,
	InstalledSource,
	loadEditorProfiles,
	parseEditorProfiles,
	ProductJson,
	resolveInstallation,
	seedApplicationStorage,
	StartupScreen,
	VSCODIUM_PROFILE,
} from '../editor';
import { loadSqlite } from '../editor/applicationStorage';

/** A Linux installation folder with product.json and the executable */
function fakeLinuxInstall(root: string, product: ProductJson): string {
	fs.outputJSONSync(path.join(root, 'resources', 'app', 'product.json'), product);
	fs.outputFileSync(path.join(root, product.applicationName ?? 'code'), '');
	return root;
}

/** The ItemTable rows of a user data dir's application storage */
function readApplicationStorage(userDataDir: string): Record<string, string> {
	const sqlite = loadSqlite();
	assert.ok(sqlite, 'node:sqlite is needed to read the storage back');
	const db = new sqlite.DatabaseSync(applicationStoragePath(userDataDir));
	try {
		const rows = db.prepare('SELECT key, value FROM ItemTable').all() as { key: string; value: string }[];
		return Object.fromEntries(rows.map((row) => [row.key, String(row.value)]));
	} finally {
		db.close();
	}
}

/** A WebDriver with one screen that its close control removes */
function fakeDriver(options: { shown: boolean; hasClose?: boolean; clickError?: Error }) {
	const state = { shown: options.shown, clicks: 0, scriptClicks: 0 };
	const control = {
		click: async () => {
			state.clicks++;
			if (options.clickError) {
				throw options.clickError;
			}
			state.shown = false;
		},
	} as unknown as WebElement;
	const driver = {
		findElements: async (by: By) => {
			const selector = (by as unknown as { value: string }).value;
			if (selector === SCREEN.close) {
				return state.shown && options.hasClose !== false ? [control] : [];
			}
			return state.shown ? [{}] : [];
		},
		executeScript: async () => {
			state.scriptClicks++;
			state.shown = false;
		},
		wait: async (condition: () => Promise<boolean>) => {
			for (let i = 0; i < 10; i++) {
				if (await condition()) {
					return;
				}
			}
			throw new Error('wait timed out');
		},
	} as unknown as WebDriver;
	return { driver, state };
}

const SCREEN: StartupScreen = { name: 'the welcome screen', selector: '.welcome', close: '.welcome .skip' };

describe('Editor profiles (#2747)', () => {
	let tmp: string;
	let log: typeof console.log;

	beforeEach(() => {
		tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'extest-profiles-'));
		log = console.log;
		console.log = () => undefined;
	});

	afterEach(() => {
		console.log = log;
		fs.removeSync(tmp);
	});

	describe('VSCodium', () => {
		it('strips the build number from its version', () => {
			assert.strictEqual(VSCODIUM_PROFILE.baseVersion({ version: '1.126.04524' }, undefined), '1.126.0');
			assert.strictEqual(VSCODIUM_PROFILE.baseVersion({ version: '1.143.17232' }, undefined), '1.143.1');
			assert.strictEqual(VSCODIUM_PROFILE.baseVersion({ version: '1.127.05000-insider' }, undefined), '1.127.0');
		});

		it('reads a plain VS Code version as usual', () => {
			assert.strictEqual(VSCODIUM_PROFILE.baseVersion({ version: '1.126.0' }, undefined), '1.126.0');
			assert.strictEqual(VSCODIUM_PROFILE.baseVersion({ vscodeVersion: '1.126.2', version: '1.126.24524' }, undefined), '1.126.2');
			assert.strictEqual(VSCODIUM_PROFILE.baseVersion({}, '1.126.0'), '1.126.0');
		});

		it('is detected by its application name', () => {
			const root = fakeLinuxInstall(path.join(tmp, 'codium'), { applicationName: 'codium', nameLong: 'VSCodium', version: '1.143.17232' });
			const { profile, installation } = resolveInstallation({ codePath: root }, undefined, 'linux');
			assert.strictEqual(profile, VSCODIUM_PROFILE);
			assert.strictEqual(installation.baseVersion, '1.143.1');
			assert.strictEqual(installation.editorVersion, '1.143.17232');
		});
	});

	describe('IBM Bob', () => {
		const BOB_PRODUCT: ProductJson = {
			nameShort: 'IBM Bob',
			nameLong: 'IBM Bob',
			applicationName: 'bobide',
			quality: 'stable',
			version: '1.126.0+bob2.3.0',
			extensionsGallery: { serviceUrl: 'https://open-vsx.org/vscode/gallery' },
		};

		it('is detected by its application name', () => {
			const root = fakeLinuxInstall(path.join(tmp, 'bobide'), BOB_PRODUCT);
			const { profile, installation } = resolveInstallation({ codePath: root }, undefined, 'linux');
			assert.strictEqual(profile, BOB_PROFILE);
			assert.strictEqual(installation.baseVersion, '1.126.0');
			assert.strictEqual(installation.editorVersion, '1.126.0+bob2.3.0');
			assert.strictEqual(installation.gallery, 'Open VSX');
		});

		it('is found in its macOS install location', () => {
			assert.deepStrictEqual(BOB_PROFILE.installLocations('darwin'), ['/Applications/IBM Bob.app', '~/Applications/IBM Bob.app']);
		});

		it('keeps its chat out of the secondary side bar', () => {
			assert.strictEqual(BOB_PROFILE.settings('1.126.0')['bob-code.enableMoveToAuxiliaryBar'], false);
		});

		it('marks its welcome screen as seen before launch', async () => {
			if (!loadSqlite()) {
				return;
			}
			await BOB_PROFILE.beforeLaunch?.({ userDataDir: tmp, baseVersion: '1.126.0' });
			assert.deepStrictEqual(readApplicationStorage(tmp), { 'bob-ide.onboarding.completed': 'true' });
		});

		it('closes its welcome screen through the Skip link class, not its translated text', async () => {
			const { driver, state } = fakeDriver({ shown: true });
			const original = (driver as unknown as { findElements: (by: By) => Promise<unknown[]> }).findElements;
			const selectors: string[] = [];
			(driver as unknown as { findElements: (by: By) => Promise<unknown[]> }).findElements = async (by: By) => {
				const selector = (by as unknown as { value: string }).value;
				selectors.push(selector);
				// answer Bob's selectors as the fake's generic ones
				const mapped = selector === '.ibm--onboarding-container .ibm--link-button' ? SCREEN.close : SCREEN.selector;
				return await original(By.css(mapped));
			};
			await BOB_PROFILE.afterWorkbenchReady?.({ driver, baseVersion: '1.126.0' });
			assert.strictEqual(state.clicks, 1);
			assert.ok(selectors.includes('.ibm--onboarding-container .ibm--link-button'));
		});
	});

	describe('application storage', () => {
		it('adds rows to a new or existing database', function () {
			if (!loadSqlite()) {
				this.skip();
			}
			assert.ok(seedApplicationStorage(tmp, { first: 'true' }));
			assert.ok(seedApplicationStorage(tmp, { second: '{"a":1}', first: 'false' }));
			assert.deepStrictEqual(readApplicationStorage(tmp), { first: 'false', second: '{"a":1}' });
		});

		it('writes nothing without node:sqlite', () => {
			assert.strictEqual(seedApplicationStorage(tmp, { first: 'true' }, null), false);
			assert.ok(!fs.existsSync(applicationStoragePath(tmp)));
		});

		it('is left alone by a profile that seeds nothing', async () => {
			await new BaseEditorProfile({ id: 'plain', displayName: 'Plain', applicationNames: [] }).beforeLaunch({ userDataDir: tmp, baseVersion: '1.149.0' });
			assert.ok(!fs.existsSync(applicationStoragePath(tmp)));
		});
	});

	describe('startup screens', () => {
		it('does nothing when the screen does not show', async () => {
			const { driver, state } = fakeDriver({ shown: false });
			assert.strictEqual(await closeStartupScreen(driver, SCREEN), false);
			assert.strictEqual(state.clicks, 0);
		});

		it('clicks the close control and waits until the screen is gone', async () => {
			const { driver, state } = fakeDriver({ shown: true });
			assert.strictEqual(await closeStartupScreen(driver, SCREEN), true);
			assert.deepStrictEqual(state, { shown: false, clicks: 1, scriptClicks: 0 });
		});

		it('clicks through an element over the control', async () => {
			const { driver, state } = fakeDriver({ shown: true, clickError: new error.ElementClickInterceptedError('intercepted') });
			assert.strictEqual(await closeStartupScreen(driver, SCREEN), true);
			assert.strictEqual(state.scriptClicks, 1);
		});

		it('names a screen it cannot close', async () => {
			const { driver } = fakeDriver({ shown: true, hasClose: false });
			await assert.rejects(closeStartupScreen(driver, SCREEN), /the welcome screen shows, but its close control \(\.welcome \.skip\) was not found/);
		});
	});

	describe('user profiles', () => {
		const MINE = {
			id: 'mine',
			displayName: 'My Editor',
			applicationNames: ['mine'],
			installLocations: { linux: ['/opt/mine'] },
			settings: { 'mine.telemetry': false },
			launchArgs: ['--disable-mine'],
			applicationStorage: { 'mine.welcome.seen': 'true' },
			startupScreens: [{ name: 'the tour', selector: '.tour', close: '.tour .skip' }],
		};

		it('reads one profile or a list of them', () => {
			const [profile] = parseEditorProfiles(MINE, 'mine.json');
			assert.strictEqual(profile.id, 'mine');
			assert.strictEqual(profile.displayName, 'My Editor');
			assert.ok(profile.matches({ applicationName: 'mine' }));
			assert.deepStrictEqual(profile.settings('1.149.0'), { 'mine.telemetry': false });
			assert.deepStrictEqual(profile.launchArgs('1.149.0'), ['--disable-mine']);
			assert.deepStrictEqual(profile.installLocations('linux'), ['/opt/mine']);
			assert.deepStrictEqual(
				parseEditorProfiles([{ id: 'a' }, { id: 'b' }], 'list.json').map((p) => p.displayName),
				['a', 'b'],
			);
		});

		it('never gives a user profile a download', () => {
			const [profile] = parseEditorProfiles({ id: 'mine', distribution: { versions: [] } }, 'mine.json');
			assert.strictEqual(profile.distribution, undefined);
		});

		it('names every problem', () => {
			assert.throws(
				() => parseEditorProfiles([{ id: 'bad id', applicationNames: 'x' }, 'nope', { id: 'ok', installLocations: { beos: [] } }], 'bad.json'),
				(err: Error) => {
					assert.match(err.message, /^Invalid editor profile file bad\.json:/);
					assert.match(err.message, /profile 1: `id` must be/);
					assert.match(err.message, /profile 1: `applicationNames` must be a list of strings/);
					assert.match(err.message, /profile 2 must be an object/);
					assert.match(err.message, /profile 3: `installLocations` must map darwin, linux or win32/);
					return true;
				},
			);
		});

		it('explains a file that is not JSON', () => {
			const file = path.join(tmp, 'broken.json');
			fs.writeFileSync(file, '{ id: ');
			assert.throws(() => loadEditorProfiles(file), /Cannot read editor profile file .*broken\.json/);
		});

		it('adds the profiles of --editor_profile for detection and --editor', () => {
			const file = path.join(tmp, 'profiles.json');
			fs.writeJSONSync(file, { ...MINE, installLocations: { linux: [path.join(tmp, 'opt', 'mine')] } });
			const root = fakeLinuxInstall(path.join(tmp, 'opt', 'mine'), { applicationName: 'mine', version: '1.126.0' });
			assert.strictEqual(resolveInstallation({ codePath: root, profileFile: file }, undefined, 'linux').profile.id, 'mine');
			assert.strictEqual(resolveInstallation({ editor: 'mine', profileFile: file }, undefined, 'linux').installation.root, fs.realpathSync(root));
			assert.strictEqual(createDefaultRegistry().find('mine'), undefined, 'the default registry stays as it was');
		});

		it('refuses a user profile with a built-in id', () => {
			const file = path.join(tmp, 'profiles.json');
			fs.writeJSONSync(file, { id: 'bob' });
			const root = fakeLinuxInstall(path.join(tmp, 'code'), { applicationName: 'code', version: '1.149.0' });
			assert.throws(
				() => resolveInstallation({ codePath: root, profileFile: file }, undefined, 'linux'),
				/Editor profile 'bob' in .* is already defined/,
			);
		});

		it('passes the profile file on to the rest of the run', () => {
			const file = path.join(tmp, 'profiles.json');
			fs.writeJSONSync(file, MINE);
			const root = fakeLinuxInstall(path.join(tmp, 'mine'), { applicationName: 'mine', version: '1.126.0' });
			const source = InstalledSource.resolve({ codePath: root, profileFile: path.relative(process.cwd(), file) }, { platform: 'linux' });
			assert.strictEqual(source.runEnvironment().EXTESTER_EDITOR_PROFILE, file);
			assert.strictEqual(source.runEnvironment().EXTESTER_EDITOR, 'mine');
		});
	});
});
