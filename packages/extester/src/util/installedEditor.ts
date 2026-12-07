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

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

/** Environment variable with the path of an installed editor to test in, like `--code_path` */
export const CODE_PATH_ENV = 'CODE_PATH';
/** Environment variable with the id of an editor profile to look up an installation for, like `--editor` */
export const CODE_EDITOR_ENV = 'CODE_EDITOR';
/** Environment variable with the VS Code version an installed editor is built on, like `--code_base_version` */
export const CODE_BASE_VERSION_ENV = 'CODE_BASE_VERSION';

/** The fields of an editor's `product.json` that ExTester reads */
export interface ProductJson {
	nameShort?: string;
	nameLong?: string;
	applicationName?: string;
	dataFolderName?: string;
	urlProtocol?: string;
	quality?: string;
	/** VS Code's own version number, or the editor's own one in editors that number releases themselves */
	version?: string;
	/** VS Code version an editor is built on, in editors that number releases themselves (e.g. Cursor) */
	vscodeVersion?: string;
	extensionsGallery?: { serviceUrl?: string };
}

/** Where extensions installed by ID come from */
export type ExtensionGallery = 'Visual Studio Marketplace' | 'Open VSX' | 'custom' | 'none';

/**
 * What ExTester knows about an editor built on VS Code. A profile is picked by
 * `--editor <id>` or recognized from the `product.json` of the binary given by `--code_path`.
 */
export interface EditorProfile {
	/** Value for `--editor` */
	id: string;
	/** Name shown in logs */
	displayName: string;
	/** Whether a `product.json` belongs to this editor */
	matches(product: ProductJson): boolean;
	/** Where the editor is installed by default, `~` and `%VAR%` expanded */
	installLocations: Partial<Record<NodeJS.Platform, string[]>>;
	/** Read the VS Code version the editor is built on from its `product.json`, for editors that encode it their own way */
	baseVersion?(product: ProductJson): string | undefined;
	/** Settings merged over ExTester's defaults (and under the user's own), e.g. to skip first-run screens */
	settings: Record<string, unknown>;
	/** How to get the editor when it is not installed. ExTester only downloads Microsoft's VS Code itself. */
	install: string;
}

const VSCODE: EditorProfile = {
	id: 'vscode',
	displayName: 'Visual Studio Code',
	matches: (product) => product.applicationName === 'code' || product.applicationName === 'code-insiders',
	installLocations: {
		darwin: ['/Applications/Visual Studio Code.app', '~/Applications/Visual Studio Code.app'],
		linux: ['/usr/share/code', '/snap/code/current/usr/share/code'],
		win32: ['%LOCALAPPDATA%/Programs/Microsoft VS Code', '%ProgramFiles%/Microsoft VS Code'],
	},
	settings: {},
	install: 'ExTester downloads it when neither --code_path nor --editor is given',
};

const VSCODIUM: EditorProfile = {
	id: 'vscodium',
	displayName: 'VSCodium',
	matches: (product) => product.applicationName === 'codium' || product.applicationName === 'codium-insiders',
	// VSCodium appends a four-digit build number to VS Code's patch number: 1.126.04524 is 1.126.0
	baseVersion: (product) => {
		const match = /^(\d+)\.(\d+)\.(\d+)(\d{4})$/.exec(product.version ?? '');
		return match ? `${match[1]}.${match[2]}.${Number(match[3])}` : undefined;
	},
	installLocations: {
		darwin: ['/Applications/VSCodium.app', '~/Applications/VSCodium.app'],
		linux: ['/usr/share/codium', '/opt/vscodium', '/snap/codium/current/usr/share/codium'],
		win32: ['%LOCALAPPDATA%/Programs/VSCodium', '%ProgramFiles%/VSCodium'],
	},
	settings: {},
	install: 'Download it from https://github.com/VSCodium/vscodium/releases',
};

/**
 * IBM Bob. Every release so far (2.0 to 2.3) is built on VS Code 1.126.0 and gets
 * its extensions from Open VSX. Running it needs an IBMid, so its AI features sign in
 * on first launch; the editor itself works without signing in.
 */
const BOB: EditorProfile = {
	id: 'bob',
	displayName: 'IBM Bob',
	matches: (product) => product.applicationName === 'bobide' || product.nameShort === 'IBM Bob',
	installLocations: {
		darwin: ['/Applications/IBM Bob.app', '~/Applications/IBM Bob.app'],
		linux: ['/usr/share/bobide'],
		win32: ['%LOCALAPPDATA%/Programs/IBM Bob'],
	},
	settings: {},
	install: 'Download it from https://bob.ibm.com/download (needs an IBMid)',
};

const BOB_INSIDERS: EditorProfile = {
	...BOB,
	id: 'bob-insiders',
	displayName: 'IBM Bob - Insiders',
	matches: (product) => product.applicationName === 'bobide-insiders' || product.nameShort === 'IBM Bob - Insiders',
	installLocations: {
		darwin: ['/Applications/IBM Bob - Insiders.app', '~/Applications/IBM Bob - Insiders.app'],
		linux: ['/usr/share/bobide-insiders'],
		win32: ['%LOCALAPPDATA%/Programs/IBM Bob - Insiders'],
	},
};

/** Profile for an editor that no profile recognizes: everything comes from its `product.json` */
export const GENERIC_PROFILE: EditorProfile = {
	id: 'generic',
	displayName: 'editor built on VS Code',
	matches: () => true,
	installLocations: {},
	settings: {},
	install: '',
};

/** Known editors, in the order `product.json` is matched against them */
export const EDITOR_PROFILES: readonly EditorProfile[] = [VSCODE, VSCODIUM, BOB_INSIDERS, BOB];

/** Find a profile by its `--editor` id */
export function getEditorProfile(id: string): EditorProfile {
	const profile = EDITOR_PROFILES.find((p) => p.id === id.toLowerCase());
	if (!profile) {
		throw new Error(`Unknown editor '${id}', known editors: ${EDITOR_PROFILES.map((p) => p.id).join(', ')}`);
	}
	return profile;
}

/** Find the profile of the editor a `product.json` belongs to */
export function detectEditorProfile(product: ProductJson): EditorProfile {
	return (
		EDITOR_PROFILES.find((p) => p.matches(product)) ?? {
			...GENERIC_PROFILE,
			displayName: product.nameLong ?? product.nameShort ?? GENERIC_PROFILE.displayName,
		}
	);
}

/** An installed editor that tests run in instead of a downloaded VS Code */
export interface InstalledEditor {
	/** Installation root: the `.app` bundle on macOS, the folder with the executable elsewhere */
	root: string;
	/** The Electron executable ChromeDriver launches */
	executablePath: string;
	/** VS Code's `cli.js`, run with ELECTRON_RUN_AS_NODE to install extensions */
	cliPath: string;
	/** The parsed `product.json` */
	product: ProductJson;
	/** VS Code version the editor is built on, used to pick locators and default settings */
	baseVersion: string;
	/** Release stream from `product.json`, `stable` unless it says `insider` */
	quality: 'stable' | 'insider';
	profile: EditorProfile;
	/** Where extensions installed by ID come from */
	gallery: ExtensionGallery;
}

/** Options that point ExTester at an installed editor */
export interface InstalledEditorOptions {
	/** Path to the installation: macOS `.app` bundle, install folder, or the executable inside it */
	codePath?: string;
	/** Editor profile id (`vscode`, `vscodium`, `bob`, ...); finds the editor in its default install locations when no `codePath` is given */
	editor?: string;
	/** VS Code version the editor is built on, when it cannot be read from `product.json` */
	baseVersion?: string;
}

/** Fill in the options from the CODE_PATH, CODE_EDITOR and CODE_BASE_VERSION environment variables */
export function installedEditorOptionsFromEnv(options: InstalledEditorOptions = {}, env: NodeJS.ProcessEnv = process.env): InstalledEditorOptions {
	return {
		codePath: options.codePath || env[CODE_PATH_ENV] || undefined,
		editor: options.editor || env[CODE_EDITOR_ENV] || undefined,
		baseVersion: options.baseVersion || env[CODE_BASE_VERSION_ENV] || undefined,
	};
}

/** True when the options ask for an installed editor rather than a downloaded VS Code */
export function wantsInstalledEditor(options: InstalledEditorOptions): boolean {
	return !!options.codePath || !!options.editor;
}

/**
 * Pull the VS Code version out of a version string: `1.126.0+bob2.3.0` and
 * `1.149.0-insider` give `1.126.0` and `1.149.0`. Undefined when there is none.
 */
export function parseBaseVersion(version: string | undefined): string | undefined {
	const match = /^(\d+\.\d+\.\d+)/.exec(version?.trim() ?? '');
	return match?.[1];
}

/** Where extensions installed by ID come from, by the `extensionsGallery` of `product.json` */
export function getExtensionGallery(product: ProductJson): ExtensionGallery {
	const url = product.extensionsGallery?.serviceUrl;
	if (!url) {
		return 'none';
	}
	if (url.includes('marketplace.visualstudio.com')) {
		return 'Visual Studio Marketplace';
	}
	if (url.includes('open-vsx.org')) {
		return 'Open VSX';
	}
	return 'custom';
}

/** Expand `~` and `%VAR%` in an install location */
export function expandLocation(location: string, env: NodeJS.ProcessEnv = process.env, home: string = os.homedir()): string | undefined {
	let missing = false;
	let expanded = location.replace(/%([^%]+)%/g, (_, name: string) => {
		const value = env[name];
		if (!value) {
			missing = true;
		}
		return value ?? '';
	});
	if (expanded.startsWith('~/')) {
		expanded = path.join(home, expanded.substring(2));
	}
	return missing ? undefined : path.normalize(expanded);
}

/** The first default install location of a profile that exists on this machine */
export function findInstallLocation(
	profile: EditorProfile,
	platform: NodeJS.Platform = process.platform,
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	for (const location of profile.installLocations[platform] ?? []) {
		const expanded = expandLocation(location, env);
		if (expanded && fs.existsSync(expanded)) {
			return expanded;
		}
	}
	return undefined;
}

/** Folders that hold `product.json` and `out/cli.js` for an installation root */
function appFolderCandidates(root: string, platform: NodeJS.Platform): string[] {
	if (platform === 'darwin') {
		return [path.join(root, 'Contents', 'Resources', 'app')];
	}
	const candidates = [path.join(root, 'resources', 'app')];
	if (platform === 'win32' && fs.existsSync(root) && fs.statSync(root).isDirectory()) {
		// VS Code 1.10x+ on Windows keeps the app in a folder named after the commit
		for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
			if (entry.isDirectory()) {
				candidates.push(path.join(root, entry.name, 'resources', 'app'));
			}
		}
	}
	return candidates;
}

function findAppFolder(root: string, platform: NodeJS.Platform): string | undefined {
	return appFolderCandidates(root, platform).find((dir) => fs.existsSync(path.join(dir, 'product.json')));
}

/**
 * Find the installation root from a path the user gave: the root itself, or a file
 * or folder inside it such as the executable or the `bin` launcher script.
 */
function findRoot(codePath: string, platform: NodeJS.Platform): { root: string; appFolder: string } | undefined {
	let current = codePath;
	for (let i = 0; i < 5; i++) {
		const appFolder = findAppFolder(current, platform);
		if (appFolder) {
			return { root: current, appFolder };
		}
		const parent = path.dirname(current);
		if (parent === current) {
			break;
		}
		current = parent;
	}
	return undefined;
}

function isExecutableFile(file: string): boolean {
	try {
		return fs.statSync(file).isFile();
	} catch {
		return false;
	}
}

/** The Electron executable of an installation */
function findExecutable(root: string, product: ProductJson, platform: NodeJS.Platform, given: string): string | undefined {
	const candidates: string[] = [];
	if (platform === 'darwin') {
		const macOsDir = path.join(root, 'Contents', 'MacOS');
		const plist = path.join(root, 'Contents', 'Info.plist');
		if (fs.existsSync(plist)) {
			const match = /<key>CFBundleExecutable<\/key>\s*<string>([^<]+)<\/string>/.exec(fs.readFileSync(plist, 'utf-8'));
			if (match) {
				candidates.push(path.join(macOsDir, match[1]));
			}
		}
		for (const name of [product.nameShort, product.nameLong, 'Electron']) {
			if (name) {
				candidates.push(path.join(macOsDir, name));
			}
		}
		if (fs.existsSync(macOsDir)) {
			const files = fs.readdirSync(macOsDir).filter((entry) => isExecutableFile(path.join(macOsDir, entry)));
			if (files.length === 1) {
				candidates.push(path.join(macOsDir, files[0]));
			}
		}
	} else {
		const ext = platform === 'win32' ? '.exe' : '';
		// the user pointed at the executable itself
		if (path.dirname(given) === root && (platform !== 'win32' || given.toLowerCase().endsWith('.exe'))) {
			candidates.push(given);
		}
		for (const name of platform === 'win32' ? [product.nameShort, product.nameLong, product.applicationName] : [product.applicationName]) {
			if (name) {
				candidates.push(path.join(root, `${name}${ext}`));
			}
		}
	}
	return candidates.find(isExecutableFile);
}

function readProductJson(file: string): ProductJson {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf-8')) as ProductJson;
	} catch (err) {
		throw new Error(`Cannot read ${file}: ${err instanceof Error ? err.message : String(err)}`);
	}
}

/**
 * Resolve the installed editor that the options point at. Throws when the options
 * point at nothing usable, with what to set instead.
 */
export function resolveInstalledEditor(options: InstalledEditorOptions, platform: NodeJS.Platform = process.platform): InstalledEditor {
	const requested = options.editor ? getEditorProfile(options.editor) : undefined;
	let codePath = options.codePath;
	if (!codePath) {
		if (!requested) {
			throw new Error('Set --code_path or --editor to test in an installed editor');
		}
		codePath = findInstallLocation(requested, platform);
		if (!codePath) {
			const locations = (requested.installLocations[platform] ?? []).join(', ') || 'none known on this platform';
			throw new Error(`${requested.displayName} is not installed in its default locations (${locations}). ${requested.install}, or set --code_path.`);
		}
	}

	const given = path.resolve(codePath);
	if (!fs.existsSync(given)) {
		throw new Error(`--code_path ${given} does not exist`);
	}
	// /usr/bin/bobide and similar are links to a launcher script inside the installation
	const real = fs.realpathSync(given);
	const found = findRoot(real, platform);
	if (!found) {
		throw new Error(
			`No product.json found for ${given}: point --code_path at the editor's installation folder${platform === 'darwin' ? ' (the .app bundle)' : ''}`,
		);
	}
	const product = readProductJson(path.join(found.appFolder, 'product.json'));
	const cliPath = path.join(found.appFolder, 'out', 'cli.js');
	if (!fs.existsSync(cliPath)) {
		throw new Error(`${found.root} has no ${path.relative(found.root, cliPath)}, so extensions cannot be installed into it`);
	}
	const executablePath = findExecutable(found.root, product, platform, real);
	if (!executablePath) {
		throw new Error(`Cannot find the executable of ${product.nameLong ?? found.root} in ${found.root}`);
	}

	const detected = detectEditorProfile(product);
	if (requested && detected.id !== requested.id) {
		console.warn(`--editor ${requested.id} was asked for, but ${found.root} is ${detected.displayName}; using the ${requested.id} profile`);
	}
	const profile = requested ?? detected;

	const baseVersion = options.baseVersion
		? parseBaseVersion(options.baseVersion)
		: (profile.baseVersion?.(product) ?? parseBaseVersion(product.vscodeVersion) ?? parseBaseVersion(product.version));
	if (!baseVersion) {
		throw new Error(
			options.baseVersion
				? `--code_base_version ${options.baseVersion} is not a VS Code version such as 1.126.0`
				: `Cannot tell which VS Code version ${product.nameLong ?? found.root} is built on, set it with --code_base_version`,
		);
	}

	return {
		root: found.root,
		executablePath,
		cliPath,
		product,
		baseVersion,
		quality: product.quality === 'insider' ? 'insider' : 'stable',
		profile,
		gallery: getExtensionGallery(product),
	};
}

/** One line that says which editor tests run in */
export function describeInstalledEditor(editor: InstalledEditor): string {
	const name = editor.product.nameLong ?? editor.profile.displayName;
	const own = editor.product.version && parseBaseVersion(editor.product.version) !== editor.baseVersion ? ` ${editor.product.version}` : '';
	return `${name}${own} (built on VS Code ${editor.baseVersion}) at ${editor.root}, extensions from ${editor.gallery}`;
}
