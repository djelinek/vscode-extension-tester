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

import { readFile } from 'node:fs/promises';

/** A position in an Istanbul location: 1-based line, 0-based column. c8 writes `null` for "to the end of the line". */
export interface IstanbulPosition {
	line: number;
	column: number | null;
}

export interface IstanbulRange {
	start: IstanbulPosition;
	end: IstanbulPosition;
}

/** Coverage of one source file in the Istanbul format, as c8 writes it in `coverage-final.json`. */
export interface IstanbulFileCoverage {
	path: string;
	statementMap: Record<string, IstanbulRange>;
	fnMap: Record<string, { name: string; decl?: IstanbulRange; loc: IstanbulRange; line?: number }>;
	branchMap: Record<string, { type?: string; line?: number; loc?: IstanbulRange; locations: IstanbulRange[] }>;
	s: Record<string, number>;
	f: Record<string, number>;
	b: Record<string, number[]>;
}

/** Istanbul coverage of a run, by absolute file path. */
export type IstanbulCoverageMap = Record<string, IstanbulFileCoverage>;

/** Name of the function v8-to-istanbul adds to a file without any function. It is not code of the file. */
const EMPTY_REPORT = '(empty-report)';

/** Covered and total count of statements, branches or functions. */
export interface Count {
	covered: number;
	total: number;
}

/** What the Testing view shows for one file. */
export interface FileSummary {
	statements: Count;
	branches: Count;
	functions: Count;
}

/**
 * Reads the coverage map ExTester writes to `EXTESTER_COVERAGE_FILE`.
 *
 * @returns {Promise<IstanbulCoverageMap | undefined>} The map, or `undefined` when ExTester wrote no file.
 */
export async function readCoverageMap(file: string): Promise<IstanbulCoverageMap | undefined> {
	let text: string;
	try {
		text = await readFile(file, 'utf8');
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
			return undefined;
		}
		throw error;
	}
	return JSON.parse(text) as IstanbulCoverageMap;
}

/**
 * Adds the counts of `source` to `target`, file by file.
 *
 * The coverage of one file comes from the same source map in each run, so its statements, functions
 * and branches have the same ids in both maps and their counts can be added up. A file whose
 * statements differ (rebuilt between two test tasks of a run) keeps the newer coverage.
 */
export function mergeCoverageMaps(target: IstanbulCoverageMap, source: IstanbulCoverageMap): IstanbulCoverageMap {
	for (const [file, coverage] of Object.entries(source)) {
		const existing = target[file];
		if (!existing || !sameShape(existing, coverage)) {
			target[file] = structuredClone(coverage);
			continue;
		}
		for (const id of Object.keys(coverage.s)) {
			existing.s[id] = (existing.s[id] ?? 0) + coverage.s[id];
		}
		for (const id of Object.keys(coverage.f)) {
			existing.f[id] = (existing.f[id] ?? 0) + coverage.f[id];
		}
		for (const id of Object.keys(coverage.b)) {
			existing.b[id] = coverage.b[id].map((count, index) => (existing.b[id]?.[index] ?? 0) + count);
		}
	}
	return target;
}

function sameShape(a: IstanbulFileCoverage, b: IstanbulFileCoverage): boolean {
	return (
		JSON.stringify(a.statementMap) === JSON.stringify(b.statementMap) &&
		Object.keys(a.fnMap).length === Object.keys(b.fnMap).length &&
		Object.keys(a.branchMap).length === Object.keys(b.branchMap).length
	);
}

/** The functions of a file, without the placeholder v8-to-istanbul adds to a file without functions. */
export function realFunctions(coverage: IstanbulFileCoverage): string[] {
	return Object.keys(coverage.fnMap).filter((id) => coverage.fnMap[id].name !== EMPTY_REPORT);
}

/**
 * Counts the covered statements, branches and functions of a file.
 */
export function summarize(coverage: IstanbulFileCoverage): FileSummary {
	const statements = Object.keys(coverage.statementMap);
	const functions = realFunctions(coverage);
	const branchCounts = Object.keys(coverage.branchMap).flatMap((id) => coverage.b[id] ?? []);
	return {
		statements: { covered: statements.filter((id) => (coverage.s[id] ?? 0) > 0).length, total: statements.length },
		branches: { covered: branchCounts.filter((count) => count > 0).length, total: branchCounts.length },
		functions: { covered: functions.filter((id) => (coverage.f[id] ?? 0) > 0).length, total: functions.length },
	};
}
