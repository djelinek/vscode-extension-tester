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

import { VSCODE_PROFILE } from '../profiles/vscode';
import { createDefaultRegistry, EditorRegistry } from '../registry';
import { EditorSource, ReleaseQuality } from '../types';
import { DownloadSource } from './downloadSource';
import { InstalledEditorOptions, InstalledSource, locateInstallation, wantsInstalledEditor, withUserProfiles } from './installedSource';

/** Where a run's editor comes from */
export interface EditorSourceContext {
	/** Storage folder: downloads go there */
	storage: string;
	/** Release stream to download */
	quality: ReleaseQuality;
	registry?: EditorRegistry;
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	/** Lists a download's versions, see {@link DownloadSource} */
	versions?: () => Promise<string[]>;
}

/**
 * The source of the editor a run uses:
 * - `codePath` set: the installation at that path;
 * - `editor` set: the profile's installation in its default install locations, or, when there is
 *   none and the profile can be downloaded, a download into the storage folder;
 * - neither: a download of VS Code.
 * @throws when the editor is neither installed nor downloadable
 */
export function createEditorSource(options: InstalledEditorOptions, context: EditorSourceContext): EditorSource {
	const { storage, quality, platform = process.platform, env = process.env, versions } = context;
	if (!wantsInstalledEditor(options)) {
		if (options.baseVersion) {
			console.warn(
				'\x1b[33m%s\x1b[0m',
				`WARNING: VS Code base version ${options.baseVersion} is ignored: it applies to an installed editor, and none is named (--code_path or --editor)`,
			);
		}
		return new DownloadSource(VSCODE_PROFILE, storage, quality, { platform, versions });
	}
	const registry = withUserProfiles(context.registry ?? createDefaultRegistry(), options);
	if (!options.codePath && options.editor) {
		const profile = registry.get(options.editor);
		if (profile.distribution && !locateInstallation(profile, platform, env)) {
			if (options.baseVersion) {
				console.warn('\x1b[33m%s\x1b[0m', `WARNING: --code_base_version is ignored: ${profile.displayName} is downloaded`);
			}
			console.log(`${profile.displayName} is not installed in its default locations, downloading it`);
			return new DownloadSource(profile, storage, quality, { platform, versions, isolated: true });
		}
	}
	return InstalledSource.resolve({ ...options, profileFile: undefined }, { storage, registry, platform, env, profileFile: options.profileFile });
}
