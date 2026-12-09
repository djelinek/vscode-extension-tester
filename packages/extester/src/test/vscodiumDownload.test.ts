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
import * as childProcess from 'child_process';
import * as crypto from 'crypto';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import {
	BaseEditorProfile,
	DownloadSource,
	EditorRegistry,
	InstalledSource,
	ReleaseQuality,
	VSCODE_PROFILE,
	VSCODIUM_PROFILE,
	VSCodiumDistribution,
	createEditorSource,
	vscodiumBaseVersion,
	vscodiumPlatform,
} from '../editor';
import { Download } from '../util/download';

const RELEASES = [
	{ tag_name: '1.143.17240', draft: true, assets: [] },
	{ tag_name: '1.143.17232', assets: [{ name: 'VSCodium-linux-x64-1.143.17232.tar.gz', digest: 'sha256:aaa' }] },
	{ tag_name: '1.143.17183', assets: [{ name: 'VSCodium-linux-x64-1.143.17183.tar.gz', digest: 'sha256:bbb' }] },
	{ tag_name: '1.140.06880', assets: [{ name: 'VSCodium-darwin-arm64-1.140.06880.zip' }] },
	{ tag_name: '1.126.04524', assets: [{ name: 'VSCodium-linux-x64-1.126.04524.tar.gz' }] },
];

/** Answers the GitHub API and the VSCodium/versions repository from fixtures, and records the requests */
function stubGetJSON(latest: object = { name: '1.143.17232', url: 'https://example.test/latest.tar.gz', sha256hash: 'ccc' }) {
	const requests: { uri: string; headers?: Record<string, string> }[] = [];
	Download.getJSON = (async (uri: string, headers?: Record<string, string>) => {
		requests.push({ uri, headers });
		return uri.includes('latest.json') ? latest : RELEASES;
	}) as typeof Download.getJSON;
	return requests;
}

describe('VSCodium download (#2747)', () => {
	const originalGetJSON = Download.getJSON;
	const originalGetFile = Download.getFile;
	let tmp: string;
	let log: typeof console.log;

	beforeEach(() => {
		tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'extest-vscodium-'));
		log = console.log;
		console.log = () => undefined;
	});

	afterEach(() => {
		console.log = log;
		Download.getJSON = originalGetJSON;
		Download.getFile = originalGetFile;
		fs.removeSync(tmp);
	});

	describe('versions', () => {
		it('reads the VS Code version out of a VSCodium version', () => {
			assert.strictEqual(vscodiumBaseVersion('1.143.17232'), '1.143.1');
			assert.strictEqual(vscodiumBaseVersion('1.126.04524'), '1.126.0');
			assert.strictEqual(vscodiumBaseVersion('1.143.17220-insider'), '1.143.1');
			assert.strictEqual(vscodiumBaseVersion('1.143.1'), undefined);
			assert.strictEqual(vscodiumBaseVersion(undefined), undefined);
		});

		it('names platforms as VSCodium does', () => {
			assert.strictEqual(vscodiumPlatform('darwin', 'arm64'), 'darwin-arm64');
			assert.strictEqual(vscodiumPlatform('linux', 'ppc64'), 'linux-ppc64le');
			assert.strictEqual(vscodiumPlatform('win32', 'x64'), 'win32-x64');
			assert.throws(() => vscodiumPlatform('linux', 'arm'), /VSCodium publishes no archive for linux arm/);
		});

		it('lists the VS Code versions of the releases, newest first, without drafts or duplicates', async () => {
			const requests = stubGetJSON();
			const distribution = new VSCodiumDistribution('linux', 'x64', {});
			assert.deepStrictEqual(await distribution.versions(ReleaseQuality.Stable), ['1.143.1', '1.140.0', '1.126.0']);
			await distribution.versions(ReleaseQuality.Stable);
			assert.strictEqual(requests.length, 1, 'the release list is fetched once');
			assert.strictEqual(requests[0].uri, 'https://api.github.com/repos/VSCodium/vscodium/releases?per_page=100');
			assert.strictEqual(requests[0].headers?.authorization, undefined);
		});

		it('lists insiders from their own repository, with a token when there is one', async () => {
			const requests = stubGetJSON();
			await new VSCodiumDistribution('linux', 'x64', { GH_TOKEN: 'secret' }).versions(ReleaseQuality.Insider);
			assert.strictEqual(requests[0].uri, 'https://api.github.com/repos/VSCodium/vscodium-insiders/releases?per_page=100');
			assert.strictEqual(requests[0].headers?.authorization, 'Bearer secret');
		});

		it('reads the installed version from product.json', () => {
			const root = path.join(tmp, 'VSCodium-linux-x64');
			fs.outputJSONSync(path.join(root, 'resources', 'app', 'product.json'), { applicationName: 'codium', version: '1.143.17232' });
			assert.strictEqual(new VSCodiumDistribution('linux', 'x64').installedVersion(root, 'linux'), '1.143.1');
			assert.strictEqual(new VSCodiumDistribution('linux', 'x64').installedVersion(path.join(tmp, 'none'), 'linux'), undefined);
		});

		it('installs each stream into its own folder', () => {
			assert.strictEqual(new VSCodiumDistribution('darwin', 'arm64').installFolder(tmp, ReleaseQuality.Stable), path.join(tmp, 'VSCodium.app'));
			assert.strictEqual(
				new VSCodiumDistribution('linux', 'x64').installFolder(tmp, ReleaseQuality.Insider),
				path.join(tmp, 'VSCodium-linux-x64-insider'),
			);
		});
	});

	describe('download', () => {
		/** A tar.gz laid out like VSCodium's: no wrapper folder, `codium` at the top */
		function makeArchive(version: string): { file: string; sha256: string } {
			const content = path.join(tmp, 'content');
			fs.outputJSONSync(path.join(content, 'resources', 'app', 'product.json'), { applicationName: 'codium', nameShort: 'VSCodium', version });
			fs.outputFileSync(path.join(content, 'resources', 'app', 'out', 'cli.js'), '');
			fs.outputFileSync(path.join(content, 'codium'), '');
			const file = path.join(tmp, 'fixture.tar.gz');
			childProcess.execFileSync('tar', ['-czf', file, '-C', content, '.']);
			fs.removeSync(content);
			return { file, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') };
		}

		/** Serves the fixture archive and records the URLs asked for */
		function stubGetFile(file: string): string[] {
			const urls: string[] = [];
			Download.getFile = (async (uri: string, destination: string) => {
				urls.push(uri);
				fs.copyFileSync(file, destination);
			}) as typeof Download.getFile;
			return urls;
		}

		/** A download source for VSCodium on Linux x64, whatever platform the tests run on */
		function linuxSource(storage: string): DownloadSource {
			const profile = new BaseEditorProfile({
				id: 'vscodium',
				displayName: 'VSCodium',
				applicationNames: ['codium'],
				distribution: new VSCodiumDistribution('linux', 'x64', {}),
			});
			return new DownloadSource(profile, storage, ReleaseQuality.Stable, { platform: 'linux', isolated: true });
		}

		/** The fixture releases, with the digest of an archive on one tag */
		function releasesWithDigest(tag: string, sha256: string) {
			return RELEASES.map((release) => ({
				...release,
				assets: release.assets.map((asset) => (release.tag_name === tag ? { ...asset, digest: `sha256:${sha256}` } : asset)),
			}));
		}

		before(function () {
			if (process.platform === 'win32') {
				this.skip();
			}
		});

		it('downloads the newest build on a pinned VS Code version, checked against its SHA-256', async () => {
			const { file, sha256 } = makeArchive('1.143.17232');
			const urls = stubGetFile(file);
			const releases = releasesWithDigest('1.143.17232', sha256);
			Download.getJSON = (async () => releases) as typeof Download.getJSON;
			const storage = path.join(tmp, 'storage');
			const source = linuxSource(storage);

			await source.prepare('1.143.1', false);
			assert.deepStrictEqual(urls, ['https://github.com/VSCodium/vscodium/releases/download/1.143.17232/VSCodium-linux-x64-1.143.17232.tar.gz']);
			assert.ok(fs.existsSync(path.join(storage, 'VSCodium-linux-x64-1.143.17232.tar.gz')), 'the archive is cached under its tag');
			assert.strictEqual(source.executablePath(), path.join(storage, 'VSCodium-linux-x64', 'codium'));
			assert.strictEqual(source.currentVersion(), '1.143.1');

			await source.prepare('1.143.1', false);
			assert.strictEqual(urls.length, 1, 'a current download is kept');
		});

		it('downloads latest from the URL the VSCodium/versions repository names', async () => {
			const { file, sha256 } = makeArchive('1.143.17232');
			const urls = stubGetFile(file);
			const requests = stubGetJSON({ name: '1.143.17232', url: 'https://example.test/VSCodium-latest.tar.gz', sha256hash: sha256 });
			await linuxSource(path.join(tmp, 'storage')).prepare('latest', false);
			assert.deepStrictEqual(urls, ['https://example.test/VSCodium-latest.tar.gz']);
			assert.ok(requests.some((request) => request.uri === 'https://raw.githubusercontent.com/VSCodium/versions/master/stable/linux/x64/latest.json'));
		});

		it('refuses an archive whose SHA-256 does not match, after one more try', async () => {
			const { file } = makeArchive('1.143.17232');
			const urls = stubGetFile(file);
			const releases = releasesWithDigest('1.143.17232', 'f'.repeat(64));
			Download.getJSON = (async () => releases) as typeof Download.getJSON;
			const warn = console.warn;
			console.warn = () => undefined;
			try {
				await assert.rejects(linuxSource(path.join(tmp, 'storage')).prepare('1.143.1', false), /Downloaded VSCodium archive is corrupted/);
			} finally {
				console.warn = warn;
			}
			assert.strictEqual(urls.length, 2);
		});

		it('names the platform no release has an archive for', async () => {
			stubGetJSON();
			await assert.rejects(
				linuxSource(path.join(tmp, 'storage')).prepare('1.140.0', false),
				/No VSCodium stable release on VS Code 1\.140\.0 has an archive for linux-x64/,
			);
		});
	});

	describe('choosing the source', () => {
		const downloadable = new BaseEditorProfile({
			id: 'dl',
			displayName: 'Downloadable',
			applicationNames: ['dl'],
			distribution: new VSCodiumDistribution('linux', 'x64', {}),
			installLocations: { linux: ['/nowhere/dl'] },
		});
		const installedOnly = new BaseEditorProfile({
			id: 'local',
			displayName: 'Local',
			applicationNames: ['local'],
			installLocations: { linux: ['/nowhere/local'] },
		});
		const registry = new EditorRegistry([VSCODE_PROFILE, downloadable, installedOnly]);
		const context = () => ({ storage: tmp, quality: ReleaseQuality.Stable, registry, platform: 'linux' as NodeJS.Platform, env: {} });

		it('downloads VS Code when no editor is named', () => {
			const source = createEditorSource({}, context());
			assert.ok(source instanceof DownloadSource);
			assert.strictEqual(source.profile, VSCODE_PROFILE);
			assert.deepStrictEqual(source.runEnvironment(), {});
			assert.strictEqual(source.defaultExtensionsDir(tmp), undefined);
		});

		it('downloads a named editor that is not installed, into its own extensions folder', () => {
			const source = createEditorSource({ editor: 'dl' }, context());
			assert.ok(source instanceof DownloadSource);
			assert.strictEqual(source.profile, downloadable);
			assert.deepStrictEqual(source.runEnvironment(), { EXTESTER_EDITOR: 'dl' });
			assert.strictEqual(source.defaultExtensionsDir(tmp), path.join(tmp, 'extensions'));
		});

		it('uses a named editor that is installed', () => {
			const root = path.join(tmp, 'opt', 'dl');
			fs.outputJSONSync(path.join(root, 'resources', 'app', 'product.json'), { applicationName: 'dl', version: '1.143.1' });
			fs.outputFileSync(path.join(root, 'dl'), '');
			const profile = new BaseEditorProfile({
				id: 'dl2',
				displayName: 'Downloadable',
				applicationNames: ['dl'],
				distribution: new VSCodiumDistribution('linux', 'x64', {}),
				installLocations: { linux: [root] },
			});
			const source = createEditorSource({ editor: 'dl2' }, { ...context(), registry: new EditorRegistry([profile]) });
			assert.ok(source instanceof InstalledSource);
		});

		it('still asks for the path of an editor that cannot be downloaded', () => {
			assert.throws(() => createEditorSource({ editor: 'local' }, context()), /Local was not found in its default install locations .* Set --code_path/);
		});

		it('ships VSCodium as downloadable', () => {
			assert.ok(VSCODIUM_PROFILE.distribution instanceof VSCodiumDistribution);
		});
	});
});
