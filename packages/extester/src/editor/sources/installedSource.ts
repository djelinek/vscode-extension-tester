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
import { expandLocation, findInstallationLayout, getExtensionGallery, InstallationLayout } from '../installation';
import { BaseEditorProfile } from '../profiles/baseProfile';
import { createDefaultRegistry, EditorRegistry } from '../registry';
import { EDITOR_PROFILE_ENV, loadEditorProfiles } from '../userProfiles';
import { EditorInstallation, EditorProfile, EditorSource, ProductJson, ReleaseQuality, RuntimeComponent } from '../types';

/** Environment variable with the path of an installed editor, the default of `--code_path` */
export const CODE_PATH_ENV = 'EXTESTER_CODE_PATH';
/** Environment variable with an editor profile id, the default of `--editor` */
export const CODE_EDITOR_ENV = 'EXTESTER_EDITOR';
/** Environment variable with the VS Code version an installed editor is built on, the default of `--code_base_version` */
export const CODE_BASE_VERSION_ENV = 'EXTESTER_CODE_BASE_VERSION';

/** Which installed editor to test in */
export interface InstalledEditorOptions {
	/** Path of the installation: a macOS `.app` bundle, an install folder, or its executable */
	codePath?: string;
	/** Profile id; finds the editor in the profile's default install locations when `codePath` is not set */
	editor?: string;
	/**
	 * The VS Code version (`x.y.z`) the editor is built on. Wins over what its product.json and
	 * package.json say, for editors that record no VS Code version or only their own.
	 */
	baseVersion?: string;
	/** JSON file of user editor profiles, added to the built-in ones */
	profileFile?: string;
}

/**
 * The installed editor of the first layer that names one: path and editor are one pair, so a
 * layer that sets either replaces both of a later one. A base version applies to that editor when
 * it comes from the same layer or one before it (e.g. `--code_base_version` with an editor from
 * the config); a later layer's base version describes another editor and is dropped. Pass the layers in order of precedence
 * (CLI, then config sections); the environment variables come last. Empty values count as not
 * set.
 */
export function installedEditorOptions(...layers: (InstalledEditorOptions | undefined)[]): InstalledEditorOptions {
	return selectEditorLayer([...layers, fromEnvironment(process.env)]);
}

/** The options the environment variables set */
export function fromEnvironment(env: NodeJS.ProcessEnv): InstalledEditorOptions {
	return {
		codePath: env[CODE_PATH_ENV],
		editor: env[CODE_EDITOR_ENV],
		baseVersion: env[CODE_BASE_VERSION_ENV],
		profileFile: env[EDITOR_PROFILE_ENV],
	};
}

/**
 * The first layer that sets a path or an editor, with empty values dropped, and the first base
 * version up to that layer. With no editor named, the first base version is kept, so that a
 * later selection (CodeUtil adds the environment) applies it. The profile file is taken on its
 * own from the first layer that sets one: it adds profiles, and names no editor.
 */
export function selectEditorLayer(layers: (InstalledEditorOptions | undefined)[]): InstalledEditorOptions {
	const profileFile = layers.map((layer) => layer?.profileFile).find((file) => !!file) || undefined;
	let baseVersion: string | undefined;
	for (const layer of layers) {
		baseVersion = baseVersion || layer?.baseVersion || undefined;
		const codePath = layer?.codePath || undefined;
		const editor = layer?.editor || undefined;
		if (codePath || editor) {
			return { codePath, editor, baseVersion, profileFile };
		}
	}
	return { codePath: undefined, editor: undefined, baseVersion, profileFile };
}

/** A registry with the profiles of a registry and the user profiles of the options */
export function withUserProfiles(registry: EditorRegistry, options: InstalledEditorOptions): EditorRegistry {
	if (!options.profileFile) {
		return registry;
	}
	const file = path.resolve(options.profileFile);
	const extended = new EditorRegistry(registry.list());
	for (const profile of loadEditorProfiles(file)) {
		if (extended.find(profile.id)) {
			throw new Error(`Editor profile '${profile.id}' in ${file} is already defined: pick another id`);
		}
		extended.register(profile);
	}
	return extended;
}

/**
 * A base version given by the user, checked
 * @throws when it is not a VS Code release version
 */
export function parseBaseVersionOption(version: unknown): string | undefined {
	if (version === undefined || version === null || version === '') {
		return undefined;
	}
	const trimmed = typeof version === 'string' ? version.trim() : undefined;
	if (trimmed === '') {
		return undefined;
	}
	if (!trimmed || !/^\d+\.\d+\.\d+$/.test(trimmed)) {
		throw new Error(`Invalid VS Code base version ${JSON.stringify(version)}: expected a release version string such as "1.126.0"`);
	}
	return trimmed;
}

/** True when the options ask for an installed editor instead of a download */
export function wantsInstalledEditor(options: InstalledEditorOptions): boolean {
	return !!(options.codePath || options.editor);
}

/** A profile for an editor no registered profile recognizes: everything comes from its product.json */
export function createGenericProfile(product: ProductJson): EditorProfile {
	return new BaseEditorProfile({
		id: 'generic',
		displayName: product.nameLong ?? product.nameShort ?? 'Editor built on VS Code',
		applicationNames: product.applicationName ? [product.applicationName] : [],
	});
}

/** The layout of an installation in one of the profile's default install locations, undefined when there is none */
export function locateInstallation(
	profile: EditorProfile,
	platform: NodeJS.Platform = process.platform,
	env: NodeJS.ProcessEnv = process.env,
): InstallationLayout | undefined {
	for (const location of profile.installLocations(platform)) {
		const expanded = expandLocation(location, env);
		const layout = expanded ? findInstallationLayout(expanded, platform) : undefined;
		if (layout) {
			return layout;
		}
	}
	return undefined;
}

/** The layout of an installation in one of the profile's default install locations */
function findInProfileLocations(profile: EditorProfile, platform: NodeJS.Platform, env: NodeJS.ProcessEnv): InstallationLayout {
	const layout = locateInstallation(profile, platform, env);
	if (layout) {
		return layout;
	}
	const locations = profile.installLocations(platform);
	const tried = locations.length > 0 ? ` (${locations.join(', ')})` : '';
	throw new Error(`${profile.displayName} was not found in its default install locations${tried}. Set --code_path to where it is installed.`);
}

/**
 * Find an installed editor and describe it.
 * @throws with a message the user can act on when the editor cannot be found or used
 */
export function resolveInstallation(
	options: InstalledEditorOptions,
	registry: EditorRegistry = createDefaultRegistry(),
	platform: NodeJS.Platform = process.platform,
	env: NodeJS.ProcessEnv = process.env,
): { installation: EditorInstallation; profile: EditorProfile } {
	const profiles = withUserProfiles(registry, options);
	const named = options.editor ? profiles.get(options.editor) : undefined;
	let layout: InstallationLayout | undefined;
	if (options.codePath) {
		const codePath = path.resolve(options.codePath);
		layout = findInstallationLayout(codePath, platform);
		if (!layout) {
			throw new Error(
				`No VS Code installation found at ${codePath}: expected a macOS .app bundle, an install folder with resources/app/product.json, or its executable`,
			);
		}
	} else if (named) {
		layout = findInProfileLocations(named, platform, env);
	} else {
		throw new Error('Set --code_path or --editor to test in an installed editor');
	}

	const product = layout.product;
	const profile = named ?? profiles.detect(product) ?? createGenericProfile(product);
	const displayName = product.nameLong ?? profile.displayName;
	if (!layout.executablePath) {
		throw new Error(`No executable of ${displayName} found in ${layout.root}`);
	}
	const baseVersion = parseBaseVersionOption(options.baseVersion) ?? profile.baseVersion(product, layout.packageVersion);
	if (!baseVersion) {
		throw new Error(
			`Cannot tell which VS Code version ${displayName} at ${layout.root} is built on: its product.json and package.json name none. Set it with --code_base_version, codeBaseVersion in the config, or EXTESTER_CODE_BASE_VERSION.`,
		);
	}
	return {
		profile,
		installation: {
			profileId: profile.id,
			displayName,
			root: layout.root,
			executablePath: layout.executablePath,
			cliPath: layout.cliPath,
			product,
			editorVersion: product.version ?? layout.packageVersion ?? baseVersion,
			baseVersion,
			quality: product.quality === ReleaseQuality.Insider ? ReleaseQuality.Insider : ReleaseQuality.Stable,
			gallery: getExtensionGallery(product),
		},
	};
}

/**
 * An editor the user installed. ExTester never downloads or changes it: tests run in it as it
 * is, with ExTester's own user data dir and, unless set otherwise, its own extensions folder.
 */
export class InstalledSource implements EditorSource {
	readonly root: string;
	readonly quality: ReleaseQuality;
	private warnedIgnoredVersion = false;
	/** Absolute path of the user profile file the editor was resolved with */
	private profileFile?: string;

	/**
	 * @param storage folder for manifests downloaded to look up runtime versions; without one
	 * they come only from the binary
	 */
	constructor(
		readonly installation: EditorInstallation,
		readonly profile: EditorProfile,
		private readonly storage?: string,
	) {
		this.root = installation.root;
		this.quality = installation.quality;
	}

	/** Find an installed editor by options */
	static resolve(
		options: InstalledEditorOptions,
		context: { storage?: string; registry?: EditorRegistry; platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; profileFile?: string } = {},
	): InstalledSource {
		const { installation, profile } = resolveInstallation(options, context.registry, context.platform, context.env);
		const source = new InstalledSource(installation, profile, context.storage);
		// the file the profiles came from, also when the registry was extended with it already
		const profileFile = options.profileFile ?? context.profileFile;
		source.profileFile = profileFile ? path.resolve(profileFile) : undefined;
		return source;
	}

	executablePath(): string {
		return this.installation.executablePath;
	}

	cliPath(): string {
		return this.installation.cliPath;
	}

	async versions(): Promise<string[]> {
		return [this.installation.baseVersion];
	}

	/** The installed editor is what it is, online or not: a requested version cannot change it, and gets a warning */
	async resolveVersion(requested: string): Promise<string> {
		const { baseVersion } = this.installation;
		if (requested !== 'latest' && requested !== baseVersion && !this.warnedIgnoredVersion) {
			this.warnedIgnoredVersion = true;
			console.warn('\x1b[33m%s\x1b[0m', `WARNING: VS Code version ${requested} is ignored: tests run in ${this.describe()}`);
		}
		return baseVersion;
	}

	async prepare(requested: string): Promise<void> {
		await this.resolveVersion(requested);
		console.log(`Using installed ${this.describe()}, skipping download`);
	}

	/** The base version: editors built on VS Code may print their own version for `-v` */
	currentVersion(): string {
		return this.installation.baseVersion;
	}

	/** No manifest to read: the version comes from the binary, which is always there */
	/**
	 * The version from the manifest of the VS Code release the editor is built on, when the
	 * profile can download that release; the binary is asked first, so this is the fallback for
	 * a binary that cannot run as Node
	 */
	async componentVersion(component: RuntimeComponent): Promise<string | undefined> {
		const { baseVersion, quality } = this.installation;
		if (!this.storage || !this.profile.distribution?.componentVersion) {
			return undefined;
		}
		const version = quality === ReleaseQuality.Insider ? `${baseVersion}-insider` : baseVersion;
		return await this.profile.distribution.componentVersion(component, { requested: version, resolved: version, quality }, this.storage);
	}

	/** Keep extensions a test run installs out of the editor the user works in */
	defaultExtensionsDir(storage: string): string {
		return path.join(storage, 'extensions');
	}

	runEnvironment(): Record<string, string> {
		return {
			[CODE_PATH_ENV]: this.installation.root,
			[CODE_EDITOR_ENV]: this.profile.id === 'generic' ? '' : this.profile.id,
			[CODE_BASE_VERSION_ENV]: this.installation.baseVersion,
			[EDITOR_PROFILE_ENV]: this.profileFile ?? '',
		};
	}

	installedEditor(): EditorInstallation {
		return this.installation;
	}

	describe(): string {
		const { displayName, editorVersion, baseVersion, root } = this.installation;
		const version = editorVersion === baseVersion ? editorVersion : `${editorVersion} (VS Code ${baseVersion})`;
		return `${displayName} ${version} at ${root}`;
	}
}
