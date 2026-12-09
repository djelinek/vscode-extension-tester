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

import * as childProcess from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'fs-extra';
import * as path from 'node:path';
import { Download } from '../../util/download';
import { Unpack } from '../../util/unpack';
import { EditorDistribution, ReleaseQuality, RuntimeComponent, VersionRequest } from '../types';

/** One component entry in VS Code's cgmanifest.json */
type ManifestRegistration = { version?: string; component?: { git?: { name?: string } } };

/**
 * VS Code's name for a Linux architecture in its download URLs and archive
 * folders. Node calls 32-bit ARM 'arm', VS Code publishes it as 'armhf'
 * (linux-arm is a 404); every other architecture keeps Node's name.
 */
export function vscodeLinuxArch(arch: string = process.arch): string {
	return arch === 'arm' ? 'armhf' : arch;
}

/** VS Code's name for a platform in its download URLs and archive folders */
export function vscodeDownloadPlatform(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
	if (platform === 'linux') {
		return `linux-${vscodeLinuxArch(arch)}`;
	}
	if (platform === 'win32') {
		if (arch !== 'arm64' && arch !== 'x64') {
			throw new Error(`Unknown Platform: ${arch}`);
		}
		return `win32-${arch}-archive`;
	}
	if (platform === 'darwin') {
		return 'darwin-universal';
	}
	return platform;
}

function manifestRegistrations(manifest: unknown): ManifestRegistration[] {
	const registrations = (manifest as { registrations?: ManifestRegistration[] } | undefined)?.registrations;
	return Array.isArray(registrations) ? registrations : [];
}

/**
 * Pull the version of a named component (e.g. electron) out of VS Code's
 * cgmanifest.json. Returns undefined when it is not registered.
 */
export function parseComponentVersionFromManifest(manifest: unknown, name: string): string | undefined {
	return manifestRegistrations(manifest).find((reg) => reg?.component?.git?.name === name)?.version;
}

/**
 * Pull the bundled Chromium version out of VS Code's cgmanifest.json.
 * The chromium registration is matched by name — its position in the
 * registrations array is not guaranteed — keeping the historical
 * first-entry behavior as a fallback.
 */
export function parseChromiumVersionFromManifest(manifest: unknown): string | undefined {
	return parseComponentVersionFromManifest(manifest, 'chromium') ?? manifestRegistrations(manifest)[0]?.version;
}

/**
 * Check that a downloaded VS Code archive is a readable, complete archive.
 * Returns true when the archive passes the check or when no suitable
 * verification tool is available on the current platform.
 */
function verifyArchiveIntegrity(archive: string): boolean {
	if (process.platform === 'win32') {
		// No archive test tool is guaranteed to exist on Windows — skip verification
		return true;
	}
	try {
		if (archive.endsWith('.tar.gz')) {
			childProcess.execSync(`tar -tzf "${archive}"`, { stdio: 'ignore', timeout: 120_000 });
		} else {
			childProcess.execSync(`unzip -t -qq "${archive}"`, { stdio: 'ignore', timeout: 120_000 });
		}
		return true;
	} catch {
		return false;
	}
}

/**
 * Remove the macOS quarantine attribute that newer macOS versions (Sequoia / Tahoe) may put on
 * an app unpacked from a downloaded zip, which would keep the hardened-runtime app bundle from
 * launching through ChromeDriver.
 */
function removeQuarantine(folder: string): void {
	try {
		childProcess.execSync(`xattr -r -d com.apple.quarantine "${folder}"`, { stdio: 'ignore', timeout: 30_000 });
	} catch {
		// xattr -d exits non-zero when the attribute is absent. Verify that
		// quarantine is actually gone; only fail if it persists.
		try {
			const attrs = childProcess.execSync(`xattr "${folder}"`, { timeout: 10_000 }).toString();
			if (attrs.includes('com.apple.quarantine')) {
				throw new Error(`Failed to remove quarantine attribute from ${folder}`);
			}
		} catch (verifyErr) {
			if (verifyErr instanceof Error && verifyErr.message.includes('Failed to remove quarantine')) {
				throw verifyErr;
			}
			// xattr listing itself failed — attribute is likely absent
		}
	}
}

/** What {@link downloadArchive} downloads, and where it goes */
export interface ArchiveDownload {
	/** Name for logs, e.g. `VS Code` */
	label: string;
	url: string;
	/** Where the archive is cached */
	archive: string;
	/** The folder the archive's single top folder (or its whole content) is moved to */
	installFolder: string;
	platform: NodeJS.Platform;
	/** Download even when the archive is cached, and remove it after unpacking */
	noCache: boolean;
	/** The archive's SHA-256, when the publisher tells it: a mismatch fails the download */
	sha256?: string;
}

/** The SHA-256 of a file, hex */
function sha256Of(file: string): string {
	return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * Download an editor archive (or take the cached one), check it, and unpack it into its install
 * folder, replacing what was there.
 */
export async function downloadArchive(download: ArchiveDownload): Promise<void> {
	const { label, url, archive, installFolder, noCache } = download;
	const storage = path.dirname(archive);
	const fileName = path.basename(archive);
	fs.mkdirpSync(storage);

	if (!noCache && fs.existsSync(archive)) {
		console.log(`${label} archive ${fileName} already exists in storage folder, skipping download`);
	} else {
		console.log(`Downloading ${label} from: ${url}`);
		await Download.getFile(url, archive, true);
		console.log(`Downloaded ${label} into ${archive}`);
	}

	// A corrupted archive (truncated download, stale cache entry) produces a broken
	// install that fails much later in confusing ways ("installation appears
	// to be corrupt", extension host not starting). Verify the archive up front and
	// re-download once before unpacking.
	const valid = () => verifyArchiveIntegrity(archive) && (!download.sha256 || sha256Of(archive) === download.sha256.toLowerCase());
	if (!valid()) {
		console.warn(`${label} archive ${fileName} is corrupted, re-downloading...`);
		await fs.remove(archive);
		await Download.getFile(url, archive, true);
		if (!valid()) {
			throw new Error(`Downloaded ${label} archive is corrupted: ${archive}`);
		}
	}

	const tempPrefix = path.join(storage, 'vscode-temp-');
	console.log(`Unpacking ${label} into ${storage}`);
	const target = await fs.mkdtemp(tempPrefix);

	try {
		await Unpack.unpack(archive, target);
		let rootDir = target;
		const files = await fs.readdir(target);
		if (files.length === 1) {
			rootDir = path.join(target, files[0]);
		}
		await fs.move(rootDir, installFolder, { overwrite: true });
		if (download.platform === 'darwin') {
			removeQuarantine(installFolder);
		}
		console.log('Success!');
		if (noCache) {
			await fs.remove(archive);
			console.log('Removed downloaded archive as --no_cache is active');
		}
	} finally {
		await fs.remove(target);
	}
}

/** Downloads Microsoft's VS Code from its update service */
export class VSCodeDistribution implements EditorDistribution {
	constructor(
		private readonly platform: NodeJS.Platform = process.platform,
		private readonly arch: string = process.arch,
	) {}

	/** VS Code's name for this platform in download URLs and archive folders */
	get downloadPlatform(): string {
		return vscodeDownloadPlatform(this.platform, this.arch);
	}

	async versions(quality: ReleaseQuality): Promise<string[]> {
		return await Download.getJSON<string[]>(`https://update.code.visualstudio.com/api/releases/${quality}`);
	}

	installFolder(storage: string, quality: ReleaseQuality): string {
		const mac = this.platform === 'darwin';
		if (quality === ReleaseQuality.Stable) {
			return path.join(storage, mac ? 'Visual Studio Code.app' : `VSCode-${this.downloadPlatform}`);
		}
		return path.join(storage, mac ? 'Visual Studio Code - Insiders.app' : `VSCode-${this.downloadPlatform}-insider`);
	}

	/**
	 * Download and unpack a version. The update service is asked for `requested` (`latest` or a
	 * version number); the cached archive is named after `resolved`.
	 */
	async download(version: VersionRequest, storage: string, noCache: boolean): Promise<void> {
		const { quality } = version;
		const url = ['https://update.code.visualstudio.com', version.requested, this.downloadPlatform, quality].join('/');
		const fileExtension = this.downloadPlatform.includes('linux') ? 'tar.gz' : 'zip';
		const versionPart = quality === ReleaseQuality.Stable ? `-${quality}` : '';
		const fileName = noCache ? `${quality}.${fileExtension}` : `${version.resolved}${versionPart}.${fileExtension}`;
		await downloadArchive({
			label: 'VS Code',
			url,
			archive: path.join(storage, fileName),
			installFolder: this.installFolder(storage, quality),
			platform: this.platform,
			noCache,
		});
	}

	/** Read a component version from cgmanifest.json of the version's release branch */
	async componentVersion(component: RuntimeComponent, version: VersionRequest, storage: string): Promise<string | undefined> {
		const manifest = await this.downloadCgManifest(version, storage);
		return component === 'chromium' ? parseChromiumVersionFromManifest(manifest) : parseComponentVersionFromManifest(manifest, component);
	}

	/**
	 * Download VS Code's cgmanifest.json, which registers the bundled Chromium
	 * and Electron versions, for the release branch of a given version. The latest insider
	 * build comes from main.
	 */
	private async downloadCgManifest(version: VersionRequest, storage: string): Promise<unknown> {
		const literalVersion = version.resolved;
		let revision = literalVersion;
		if (literalVersion.endsWith('-insider')) {
			if (version.requested === 'latest') {
				revision = 'main';
			} else {
				revision = literalVersion.substring(0, literalVersion.indexOf('-insider'));
				revision = `release/${revision.substring(0, revision.lastIndexOf('.'))}`;
			}
		} else {
			revision = `release/${revision.substring(0, revision.lastIndexOf('.'))}`;
		}

		const manifestPath = path.join(storage, 'manifest.json');
		await Download.getFile(`https://raw.githubusercontent.com/Microsoft/vscode/${revision}/cgmanifest.json`, manifestPath);
		return JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
	}
}
