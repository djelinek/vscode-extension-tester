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
import * as path from 'node:path';
import type * as sqlite from 'node:sqlite';

/** The database of application-wide storage (`StorageScope.APPLICATION`) in a user data dir */
export function applicationStoragePath(userDataDir: string): string {
	return path.join(userDataDir, 'User', 'globalStorage', 'state.vscdb');
}

/**
 * `node:sqlite`, or undefined in a Node.js that has none without a flag (before 22.13). Node.js 22
 * warns that it is experimental when it loads: ExTester uses only its stable basics, so the
 * warning is not passed on to the test output.
 */
export function loadSqlite(): typeof sqlite | undefined {
	const emitWarning = process.emitWarning;
	process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
		const message = typeof warning === 'string' ? warning : warning.message;
		if (!message.includes('SQLite')) {
			(emitWarning as (...args: unknown[]) => void).call(process, warning, ...rest);
		}
	}) as typeof process.emitWarning;
	try {
		return require('node:sqlite') as typeof sqlite;
	} catch {
		return undefined;
	} finally {
		process.emitWarning = emitWarning;
	}
}

/**
 * Write entries into the application storage of a user data dir, as the editor's storage service
 * does: one `ItemTable` row per key, the value as a string (`'true'` for a boolean).
 * @param sqliteModule `node:sqlite`; null for none
 * @returns false when there is no `node:sqlite`, and nothing was written
 */
export function seedApplicationStorage(
	userDataDir: string,
	entries: Record<string, string>,
	sqliteModule: typeof sqlite | null | undefined = loadSqlite(),
): boolean {
	if (!sqliteModule) {
		return false;
	}
	const database = applicationStoragePath(userDataDir);
	fs.mkdirSync(path.dirname(database), { recursive: true });
	const db = new sqliteModule.DatabaseSync(database);
	try {
		db.exec('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
		const insert = db.prepare('INSERT INTO ItemTable (key, value) VALUES (?, ?)');
		for (const [key, value] of Object.entries(entries)) {
			insert.run(key, value);
		}
	} finally {
		db.close();
	}
	return true;
}
