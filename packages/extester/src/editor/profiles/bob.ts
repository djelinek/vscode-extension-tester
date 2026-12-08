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

import { EditorProfile } from '../types';
import { BaseEditorProfile } from './baseProfile';

/**
 * IBM Bob (https://bob.ibm.com). It has to be installed: ExTester does not download it. Its
 * product.json keeps the VS Code version in `version` (`1.126.0+bob2.3.0`); its extensions come
 * from Open VSX.
 *
 * Every new user data dir starts with Bob's "Welcome to Bob" import screen over the workbench.
 * No setting turns it off: it shows until the application storage key
 * `bob-ide.onboarding.completed` is true, which is written before each launch. On a Node.js
 * without `node:sqlite` the screen is skipped through its "Skip for now" link instead.
 */
export const BOB_PROFILE: EditorProfile = new BaseEditorProfile({
	id: 'bob',
	displayName: 'IBM Bob',
	applicationNames: ['bobide'],
	installLocations: {
		darwin: ['/Applications/IBM Bob.app', '~/Applications/IBM Bob.app'],
		linux: ['/usr/share/bobide'],
		win32: [String.raw`%LOCALAPPDATA%\Programs\IBM Bob`],
	},
	settings: {
		// otherwise Bob opens its chat in the secondary side bar on every start
		'bob-code.enableMoveToAuxiliaryBar': false,
	},
	applicationStorage: {
		'bob-ide.onboarding.completed': 'true',
	},
	startupScreens: [
		{
			name: 'the Welcome to Bob screen',
			selector: '.ibm--onboarding-container',
			close: '.ibm--onboarding-container .ibm--link-button',
		},
	],
});
