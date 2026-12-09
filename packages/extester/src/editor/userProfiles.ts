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
import { BaseEditorProfile, EditorProfileDefinition, StartupScreen } from './profiles/baseProfile';
import { EditorProfile } from './types';

/** Environment variable with the path of a file of user editor profiles, the default of `--editor_profile` */
export const EDITOR_PROFILE_ENV = 'EXTESTER_EDITOR_PROFILE';

const PLATFORMS = new Set<string>(['darwin', 'linux', 'win32']);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isStringRecord(value: unknown): value is Record<string, string> {
	return isRecord(value) && Object.values(value).every((item) => typeof item === 'string');
}

function isStartupScreen(value: unknown): value is StartupScreen {
	return isRecord(value) && typeof value.name === 'string' && typeof value.selector === 'string' && typeof value.close === 'string';
}

/** The problems of one profile definition, empty when it is valid */
function definitionProblems(value: Record<string, unknown>): string[] {
	const problems: string[] = [];
	if (typeof value.id !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(value.id)) {
		problems.push('`id` must be a name of letters, digits, `.`, `_` or `-`');
	}
	if (value.displayName !== undefined && typeof value.displayName !== 'string') {
		problems.push('`displayName` must be a string');
	}
	if (value.applicationNames !== undefined && !isStringArray(value.applicationNames)) {
		problems.push('`applicationNames` must be a list of strings');
	}
	const locations = value.installLocations;
	if (locations !== undefined && (!isRecord(locations) || Object.entries(locations).some(([os, list]) => !PLATFORMS.has(os) || !isStringArray(list)))) {
		problems.push('`installLocations` must map darwin, linux or win32 to a list of paths');
	}
	if (value.settings !== undefined && !isRecord(value.settings)) {
		problems.push('`settings` must be an object');
	}
	if (value.launchArgs !== undefined && !isStringArray(value.launchArgs)) {
		problems.push('`launchArgs` must be a list of strings');
	}
	if (value.applicationStorage !== undefined && !isStringRecord(value.applicationStorage)) {
		problems.push('`applicationStorage` must map keys to string values');
	}
	if (value.startupScreens !== undefined && !(Array.isArray(value.startupScreens) && value.startupScreens.every(isStartupScreen))) {
		problems.push('`startupScreens` must be a list of { name, selector, close }');
	}
	return problems;
}

/**
 * Editor profiles from parsed JSON: one profile definition or a list of them. A definition has the
 * fields of {@link EditorProfileDefinition} except `distribution`: ExTester downloads only the
 * editors it ships a profile for.
 * @param source where the JSON came from, for error messages
 * @throws naming every problem of every definition
 */
export function parseEditorProfiles(json: unknown, source: string): EditorProfile[] {
	const definitions = Array.isArray(json) ? json : [json];
	const problems: string[] = [];
	const profiles: EditorProfile[] = [];
	definitions.forEach((value, index) => {
		const where = Array.isArray(json) ? `profile ${index + 1}` : 'the profile';
		if (!isRecord(value)) {
			problems.push(`${where} must be an object`);
			return;
		}
		const found = definitionProblems(value);
		if (found.length > 0) {
			problems.push(...found.map((problem) => `${where}: ${problem}`));
			return;
		}
		const definition = { ...value, distribution: undefined } as unknown as EditorProfileDefinition;
		profiles.push(
			new BaseEditorProfile({
				...definition,
				displayName: definition.displayName ?? definition.id,
				applicationNames: definition.applicationNames ?? [],
			}),
		);
	});
	if (problems.length > 0) {
		throw new Error(`Invalid editor profile file ${source}:\n  ${problems.join('\n  ')}`);
	}
	return profiles;
}

/**
 * Editor profiles from a JSON file.
 * @throws when the file cannot be read, is not JSON, or holds an invalid definition
 */
export function loadEditorProfiles(file: string): EditorProfile[] {
	let json: unknown;
	try {
		json = JSON.parse(fs.readFileSync(file, 'utf-8'));
	} catch (err) {
		throw new Error(`Cannot read editor profile file ${file}: ${(err as Error).message}`);
	}
	return parseEditorProfiles(json, file);
}
