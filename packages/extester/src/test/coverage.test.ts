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

import assert from 'assert';
import { execFileSync } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import * as fs from 'fs-extra';
import { Coverage } from '../util/coverage';
import { COVERAGE_FILE_ENV, isCoverageRequested } from '../util/coverageRequest';

describe('coverage', function () {
	describe('isCoverageRequested', function () {
		it('is off when the variable is missing', function () {
			assert.strictEqual(isCoverageRequested({}), false);
		});

		it('is on for true and 1', function () {
			assert.strictEqual(isCoverageRequested({ EXTESTER_COVERAGE: 'true' }), true);
			assert.strictEqual(isCoverageRequested({ EXTESTER_COVERAGE: ' TRUE ' }), true);
			assert.strictEqual(isCoverageRequested({ EXTESTER_COVERAGE: '1' }), true);
		});

		it('is off for other values', function () {
			assert.strictEqual(isCoverageRequested({ EXTESTER_COVERAGE: 'false' }), false);
			assert.strictEqual(isCoverageRequested({ EXTESTER_COVERAGE: '' }), false);
		});
	});

	describe('Coverage.write', function () {
		this.timeout(30000);
		let project: string;
		let cwd: string;
		let savedFile: string | undefined;

		beforeEach(function () {
			cwd = process.cwd();
			savedFile = process.env[COVERAGE_FILE_ENV];
			project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'extester-coverage-')));
			// Only the JSON map: the default text and html reporters would print and write into the project.
			fs.writeJSONSync(path.join(project, '.c8rc.json'), { reporter: [] });
			fs.writeFileSync(
				path.join(project, 'lib.js'),
				['function used(a) {', '  return a > 0 ? a : -a;', '}', 'function unused() {', '  return 1;', '}', 'used(1);', ''].join('\n'),
			);
			process.chdir(project);
		});

		afterEach(function () {
			process.chdir(cwd);
			if (savedFile === undefined) {
				delete process.env[COVERAGE_FILE_ENV];
			} else {
				process.env[COVERAGE_FILE_ENV] = savedFile;
			}
			fs.removeSync(project);
		});

		async function collect(): Promise<Coverage> {
			const coverage = new Coverage();
			await coverage.loadConfig();
			execFileSync(process.execPath, [path.join(project, 'lib.js')], { env: { ...process.env, NODE_V8_COVERAGE: coverage.targetDir } });
			return coverage;
		}

		it('writes the coverage map to EXTESTER_COVERAGE_FILE', async function () {
			const file = path.join(project, 'out', 'coverage.json');
			process.env[COVERAGE_FILE_ENV] = file;
			const coverage = await collect();
			await coverage.write();

			const map = fs.readJSONSync(file);
			const entry = map[path.join(project, 'lib.js')];
			assert.ok(entry, `no entry for lib.js in ${Object.keys(map).join(', ')}`);
			const functions = Object.keys(entry.fnMap).map((id) => ({ name: entry.fnMap[id].name, count: entry.f[id] }));
			assert.deepStrictEqual(
				functions.filter((fn) => fn.name !== '(empty-report)'),
				[
					{ name: 'used', count: 1 },
					{ name: 'unused', count: 0 },
				],
			);
			assert.strictEqual(fs.existsSync(coverage.targetDir), false, 'the raw V8 data is removed');
		});

		it('writes no file without EXTESTER_COVERAGE_FILE', async function () {
			delete process.env[COVERAGE_FILE_ENV];
			const coverage = await collect();
			await coverage.write();
			assert.deepStrictEqual(fs.readdirSync(project).sort(), ['.c8rc.json', 'lib.js']);
		});
	});
});
