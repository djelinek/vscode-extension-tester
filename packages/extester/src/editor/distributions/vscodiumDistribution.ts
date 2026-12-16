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

import * as path from 'node:path';
import { Download } from '../../util/download';
import { readInstallationLayout } from '../installation';
import { EditorDistribution, ReleaseQuality, RuntimeComponent, VersionRequest } from '../types';
import { downloadArchive, VSCodeDistribution } from './vscodeDistribution';

/** A VSCodium release as the GitHub releases API lists it */
interface GitHubRelease {
	tag_name: string;
	draft?: boolean;
	assets?: { name: string; digest?: string | null }[];
}

/** A platform's newest build, as the VSCodium/versions repository publishes it */
interface LatestBuild {
	url: string;
	/** The release tag */
	name: string;
	sha256hash?: string;
}

/**
 * The VS Code version of a VSCodium version: VSCodium appends a four-digit build number to VS
 * Code's patch number, so `1.143.17232` is VS Code 1.143.1 and `1.127.05000-insider` is 1.127.0.
 * Undefined for a version without a build number.
 */
export function vscodiumBaseVersion(version: string | undefined): string | undefined {
	const match = /^(\d+)\.(\d+)\.(\d+)(\d{4})(?:$|[-+])/.exec(version?.trim() ?? '');
	return match ? `${match[1]}.${match[2]}.${Number(match[3])}` : undefined;
}

/**
 * VSCodium's name for a platform in its archive names and in the VSCodium/versions repository:
 * `darwin-arm64`, `linux-x64`, `win32-x64`. Its zip archives are the Windows downloads that
 * need no installer.
 * @throws for a platform VSCodium publishes no archive for
 */
export function vscodiumPlatform(platform: NodeJS.Platform = process.platform, arch: string = process.arch): string {
	const supported: Partial<Record<NodeJS.Platform, string[]>> = {
		darwin: ['arm64', 'x64'],
		linux: ['x64', 'arm64', 'ppc64', 'riscv64', 'loong64'],
		win32: ['x64', 'arm64'],
	};
	if (!supported[platform]?.includes(arch)) {
		throw new Error(`VSCodium publishes no archive for ${platform} ${arch}`);
	}
	// Node calls 64-bit little-endian PowerPC ppc64, VSCodium ppc64le
	return `${platform}-${arch === 'ppc64' ? 'ppc64le' : arch}`;
}

/**
 * Downloads VSCodium from its GitHub releases (VSCodium/vscodium, insiders from
 * VSCodium/vscodium-insiders).
 *
 * Versions are the VS Code versions VSCodium is built on, as everywhere in ExTester: `-c 1.143.1`
 * downloads the newest VSCodium build on VS Code 1.143.1. The release list comes from the GitHub
 * API, which allows 60 requests an hour without a token; set GITHUB_TOKEN (or GH_TOKEN) for more.
 * `latest` comes from the VSCodium/versions repository, which names the newest build of each
 * platform without a rate limit.
 */
export class VSCodiumDistribution implements EditorDistribution {
	private readonly releases = new Map<ReleaseQuality, Promise<GitHubRelease[]>>();

	constructor(
		private readonly platform: NodeJS.Platform = process.platform,
		private readonly arch: string = process.arch,
		private readonly env: NodeJS.ProcessEnv = process.env,
	) {}

	/** VSCodium's name for this platform */
	get downloadPlatform(): string {
		return vscodiumPlatform(this.platform, this.arch);
	}

	private repository(quality: ReleaseQuality): string {
		return quality === ReleaseQuality.Insider ? 'VSCodium/vscodium-insiders' : 'VSCodium/vscodium';
	}

	/** The archive of a release for this platform */
	private archiveName(tag: string): string {
		const extension = this.platform === 'linux' ? 'tar.gz' : 'zip';
		return `VSCodium-${this.downloadPlatform}-${tag}.${extension}`;
	}

	/** The releases of a stream, newest first, fetched once */
	private async listReleases(quality: ReleaseQuality): Promise<GitHubRelease[]> {
		let releases = this.releases.get(quality);
		if (!releases) {
			const token = this.env.GITHUB_TOKEN || this.env.GH_TOKEN;
			const headers: Record<string, string> = { accept: 'application/vnd.github+json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
			releases = Download.getJSON<GitHubRelease[]>(`https://api.github.com/repos/${this.repository(quality)}/releases?per_page=100`, headers).then(
				(list) => list.filter((release) => !release.draft),
			);
			this.releases.set(quality, releases);
		}
		return await releases;
	}

	/** The newest release built on a VS Code version that has an archive for this platform */
	private async findRelease(version: VersionRequest): Promise<{ tag: string; sha256?: string }> {
		const archive = (release: GitHubRelease) => release.assets?.find((asset) => asset.name === this.archiveName(release.tag_name));
		const release = (await this.listReleases(version.quality)).find(
			(candidate) => vscodiumBaseVersion(candidate.tag_name) === version.resolved && archive(candidate),
		);
		if (!release) {
			throw new Error(`No VSCodium ${version.quality} release on VS Code ${version.resolved} has an archive for ${this.downloadPlatform}`);
		}
		return { tag: release.tag_name, sha256: archive(release)?.digest?.replace(/^sha256:/, '') };
	}

	/** The newest build of this platform, from the VSCodium/versions repository */
	private async latestBuild(quality: ReleaseQuality): Promise<LatestBuild> {
		const [os, arch] = [this.platform, this.downloadPlatform.substring(this.platform.length + 1)];
		const folder = [quality, os, arch, ...(os === 'win32' ? ['archive'] : [])].join('/');
		return await Download.getJSON<LatestBuild>(`https://raw.githubusercontent.com/VSCodium/versions/master/${folder}/latest.json`);
	}

	async versions(quality: ReleaseQuality): Promise<string[]> {
		const versions: string[] = [];
		for (const release of await this.listReleases(quality)) {
			const version = vscodiumBaseVersion(release.tag_name);
			if (version && !versions.includes(version)) {
				versions.push(version);
			}
		}
		return versions;
	}

	installFolder(storage: string, quality: ReleaseQuality): string {
		const insider = quality === ReleaseQuality.Insider;
		if (this.platform === 'darwin') {
			return path.join(storage, insider ? 'VSCodium - Insiders.app' : 'VSCodium.app');
		}
		return path.join(storage, `VSCodium-${this.downloadPlatform}${insider ? '-insider' : ''}`);
	}

	/**
	 * Download and unpack the newest build on the VS Code version, or, for `latest`, the newest
	 * build of this platform. The archive is checked against the SHA-256 VSCodium publishes.
	 */
	async download(version: VersionRequest, storage: string, noCache: boolean): Promise<void> {
		const { tag, sha256, url } = await this.locate(version);
		await downloadArchive({
			label: 'VSCodium',
			url,
			archive: path.join(storage, this.archiveName(tag)),
			installFolder: this.installFolder(storage, version.quality),
			platform: this.platform,
			noCache,
			sha256,
		});
	}

	/** Where the build of a version is */
	private async locate(version: VersionRequest): Promise<{ tag: string; url: string; sha256?: string }> {
		if (version.requested === 'latest') {
			const latest = await this.latestBuild(version.quality);
			if (vscodiumBaseVersion(latest.name) === version.resolved) {
				return { tag: latest.name, url: latest.url, sha256: latest.sha256hash };
			}
		}
		const { tag, sha256 } = await this.findRelease(version);
		return { tag, sha256, url: `https://github.com/${this.repository(version.quality)}/releases/download/${tag}/${this.archiveName(tag)}` };
	}

	/** The VS Code version of the VSCodium in the install folder, from its product.json */
	installedVersion(root: string, platform: NodeJS.Platform): string | undefined {
		return vscodiumBaseVersion(readInstallationLayout(root, platform)?.product.version);
	}

	/** VSCodium bundles the runtime of the VS Code release it is built on */
	async componentVersion(component: RuntimeComponent, version: VersionRequest, storage: string): Promise<string | undefined> {
		const base = { requested: version.resolved, resolved: version.resolved, quality: ReleaseQuality.Stable };
		return await new VSCodeDistribution(this.platform, this.arch).componentVersion(component, base, storage);
	}
}
