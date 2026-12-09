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

import { VSCodiumDistribution, vscodiumBaseVersion } from '../distributions/vscodiumDistribution';
import { EditorProfile, ProductJson } from '../types';
import { BaseEditorProfile } from './baseProfile';

/**
 * VSCodium (https://vscodium.com), stable and insider. ExTester downloads it with `--editor
 * vscodium` when it is not installed. Its extensions come from Open VSX.
 */
export class VSCodiumProfile extends BaseEditorProfile {
	constructor() {
		super({
			id: 'vscodium',
			displayName: 'VSCodium',
			distribution: new VSCodiumDistribution(),
			applicationNames: ['codium', 'codium-insiders'],
			installLocations: {
				darwin: ['/Applications/VSCodium.app', '~/Applications/VSCodium.app', '/Applications/VSCodium - Insiders.app'],
				linux: ['/usr/share/codium', '/opt/vscodium', '/snap/codium/current/usr/share/codium', '/usr/share/codium-insiders'],
				win32: [String.raw`%LOCALAPPDATA%\Programs\VSCodium`, String.raw`%ProgramFiles%\VSCodium`],
			},
		});
	}

	/**
	 * VSCodium appends a four-digit build number to VS Code's patch number in its version:
	 * `1.126.04524` is VS Code 1.126.0.
	 */
	baseVersion(product: ProductJson, packageVersion: string | undefined): string | undefined {
		return (product.vscodeVersion ? undefined : vscodiumBaseVersion(product.version)) ?? super.baseVersion(product, packageVersion);
	}
}

export const VSCODIUM_PROFILE: EditorProfile = new VSCodiumProfile();
