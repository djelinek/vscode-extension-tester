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

import { By, error, WebDriver } from 'selenium-webdriver';
import { seedApplicationStorage } from '../applicationStorage';
import { parseBaseVersion } from '../installation';
import { EditorDistribution, EditorProfile, LaunchContext, ProductJson, WorkbenchContext } from '../types';

/** A first-run screen to close after start, when seeding application storage could not prevent it */
export interface StartupScreen {
	/** Name for logs */
	name: string;
	/** CSS selector of the screen; nothing is done when it is not there */
	selector: string;
	/** CSS selector of the control that closes it, e.g. a "Skip" link; prefer classes to text, which may be translated */
	close: string;
}

/** Everything that defines a profile; {@link BaseEditorProfile} turns it into one */
export interface EditorProfileDefinition {
	id: string;
	displayName: string;
	/** Set only for editors ExTester may download */
	distribution?: EditorDistribution;
	/** `applicationName` values in product.json that identify the editor */
	applicationNames: string[];
	/** Default install locations per platform, `~` and `%VAR%` allowed */
	installLocations?: Partial<Record<NodeJS.Platform, string[]>>;
	/** Settings the editor needs on top of ExTester's defaults */
	settings?: Record<string, unknown>;
	/** Command line arguments the editor needs on top of ExTester's defaults */
	launchArgs?: string[];
	/**
	 * Application storage entries written before each launch, e.g. to mark a first-run screen as
	 * seen. Values are strings as the editor stores them (`'true'` for a boolean). Needs
	 * `node:sqlite` (Node.js 22.13+); without it {@link startupScreens} are closed after start.
	 */
	applicationStorage?: Record<string, string>;
	/** First-run screens to close once the workbench is ready, if they show */
	startupScreens?: StartupScreen[];
}

/**
 * A profile built from a {@link EditorProfileDefinition}. Covers editors that differ from
 * VS Code only in data; an editor with special rules (another version scheme, version-dependent
 * settings) extends it and overrides the method that differs.
 */
export class BaseEditorProfile implements EditorProfile {
	readonly id: string;
	readonly displayName: string;
	readonly distribution?: EditorDistribution;

	constructor(protected readonly definition: EditorProfileDefinition) {
		this.id = definition.id;
		this.displayName = definition.displayName;
		this.distribution = definition.distribution;
	}

	matches(product: ProductJson): boolean {
		return product.applicationName !== undefined && this.definition.applicationNames.includes(product.applicationName);
	}

	/**
	 * The VS Code version, from the most specific source first: product.json `vscodeVersion`,
	 * then product.json `version` (editors built on VS Code keep the VS Code version there, e.g.
	 * `1.126.0+bob2.3.0`), then package.json, where Microsoft's builds keep it. package.json comes
	 * last because other editors may put their own version there (e.g. `2.3.0`).
	 */
	baseVersion(product: ProductJson, packageVersion: string | undefined): string | undefined {
		return parseBaseVersion(product.vscodeVersion) ?? parseBaseVersion(product.version) ?? parseBaseVersion(packageVersion);
	}

	installLocations(platform: NodeJS.Platform): string[] {
		return [...(this.definition.installLocations?.[platform] ?? [])];
	}

	settings(): Record<string, unknown> {
		return { ...this.definition.settings };
	}

	launchArgs(): string[] {
		return [...(this.definition.launchArgs ?? [])];
	}

	/** Write the profile's application storage entries */
	beforeLaunch(context: LaunchContext): void {
		const entries = this.definition.applicationStorage;
		if (!entries || Object.keys(entries).length === 0) {
			return;
		}
		if (!seedApplicationStorage(context.userDataDir, entries)) {
			const fallback = this.definition.startupScreens?.length ? ', so its first-run screens are closed after start instead' : '';
			console.log(
				'\x1b[33m%s\x1b[0m',
				`WARNING: Node.js ${process.version} has no node:sqlite (needs 22.13+): cannot prepare the storage of ${this.displayName}${fallback}`,
			);
		}
	}

	/** Close the first-run screens that show */
	async afterWorkbenchReady(context: WorkbenchContext): Promise<void> {
		for (const screen of this.definition.startupScreens ?? []) {
			await closeStartupScreen(context.driver, screen);
		}
	}
}

/** Close a first-run screen when it shows, and wait until it is gone */
export async function closeStartupScreen(driver: WebDriver, screen: StartupScreen, timeout: number = 5_000): Promise<boolean> {
	const shown = await driver.findElements(By.css(screen.selector));
	if (shown.length === 0) {
		return false;
	}
	const controls = await driver.findElements(By.css(screen.close));
	if (controls.length === 0) {
		throw new Error(`${screen.name} shows, but its close control (${screen.close}) was not found`);
	}
	try {
		await controls[0].click();
	} catch (err) {
		if (!(err instanceof error.ElementClickInterceptedError) && !(err instanceof error.ElementNotInteractableError)) {
			throw err;
		}
		await driver.executeScript('arguments[0].click();', controls[0]);
	}
	await driver.wait(
		async () => (await driver.findElements(By.css(screen.selector))).length === 0,
		timeout,
		`${screen.name} did not close within ${timeout} ms`,
	);
	console.log(`Closed ${screen.name}`);
	return true;
}
