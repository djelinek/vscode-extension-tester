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

import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { IstanbulCoverageMap, IstanbulFileCoverage, mergeCoverageMaps, readCoverageMap, summarize } from '../../testing/coverageMap';

const line = (n: number, end: number | null = 10) => ({ start: { line: n, column: 0 }, end: { line: n, column: end } });

/** Coverage of a file as c8 maps it: one statement per line, functions, and V8 block ranges as branches. */
function fileCoverage(s: number[], f: number[], b: number[][]): IstanbulFileCoverage {
	return {
		path: '/project/src/extension.ts',
		statementMap: Object.fromEntries(s.map((_, index) => [String(index), line(index + 1)])),
		s: Object.fromEntries(s.map((count, index) => [String(index), count])),
		fnMap: {
			'0': { name: 'activate', decl: line(1), loc: line(1) },
			'1': { name: 'deactivate', decl: line(3), loc: line(3) },
		},
		f: Object.fromEntries(f.map((count, index) => [String(index), count])),
		branchMap: Object.fromEntries(b.map((counts, index) => [String(index), { type: 'branch', locations: counts.map(() => line(index + 1)) }])),
		b: Object.fromEntries(b.map((counts, index) => [String(index), counts])),
	};
}

describe('Coverage map', () => {
	describe('summarize', () => {
		it('counts covered statements, branches and functions', () => {
			const summary = summarize(fileCoverage([1, 1, 0, 0], [3, 0], [[1], [0, 2]]));
			assert.deepEqual(summary, {
				statements: { covered: 2, total: 4 },
				branches: { covered: 2, total: 3 },
				functions: { covered: 1, total: 2 },
			});
		});

		it('leaves out the placeholder function of a file without functions', () => {
			const coverage = fileCoverage([1], [], []);
			coverage.fnMap = { '0': { name: '(empty-report)', loc: line(1) } };
			coverage.f = { '0': 0 };
			assert.deepEqual(summarize(coverage).functions, { covered: 0, total: 0 });
		});
	});

	describe('mergeCoverageMaps', () => {
		it('adds up the counts of a file covered by two test tasks', () => {
			const target: IstanbulCoverageMap = { '/project/src/extension.ts': fileCoverage([1, 0, 0], [1, 0], [[1, 0]]) };
			mergeCoverageMaps(target, { '/project/src/extension.ts': fileCoverage([2, 1, 0], [0, 1], [[0, 3]]) });
			const merged = target['/project/src/extension.ts'];
			assert.deepEqual(merged.s, { '0': 3, '1': 1, '2': 0 });
			assert.deepEqual(merged.f, { '0': 1, '1': 1 });
			assert.deepEqual(merged.b, { '0': [1, 3] });
		});

		it('adds files that only one test task covered', () => {
			const target: IstanbulCoverageMap = { '/project/a.ts': fileCoverage([1], [1, 0], []) };
			mergeCoverageMaps(target, { '/project/b.ts': fileCoverage([0], [0, 0], []) });
			assert.deepEqual(Object.keys(target).sort(), ['/project/a.ts', '/project/b.ts']);
		});

		it('keeps the newer coverage of a file whose statements changed', () => {
			const target: IstanbulCoverageMap = { '/project/a.ts': fileCoverage([1, 1], [1, 0], []) };
			const newer = fileCoverage([0, 0, 1], [0, 1], []);
			mergeCoverageMaps(target, { '/project/a.ts': newer });
			assert.deepEqual(target['/project/a.ts'].s, newer.s);
		});

		it('does not change the map it reads from', () => {
			const source: IstanbulCoverageMap = { '/project/a.ts': fileCoverage([1], [1, 0], []) };
			const target: IstanbulCoverageMap = {};
			mergeCoverageMaps(target, source);
			mergeCoverageMaps(target, { '/project/a.ts': fileCoverage([1], [1, 0], []) });
			assert.deepEqual(source['/project/a.ts'].s, { '0': 1 });
		});
	});

	describe('readCoverageMap', () => {
		let dir: string;
		beforeEach(() => (dir = mkdtempSync(path.join(tmpdir(), 'ert-coverage-'))));
		afterEach(() => rmSync(dir, { recursive: true, force: true }));

		it('reads the file ExTester wrote', async () => {
			const file = path.join(dir, 'coverage.json');
			const map = { '/project/a.ts': fileCoverage([1], [1, 0], []) };
			writeFileSync(file, JSON.stringify(map));
			assert.deepEqual(await readCoverageMap(file), map);
		});

		it('returns undefined when ExTester wrote no file', async () => {
			assert.equal(await readCoverageMap(path.join(dir, 'missing.json')), undefined);
		});
	});
});
