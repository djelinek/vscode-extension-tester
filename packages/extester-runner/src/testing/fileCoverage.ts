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

import * as vscode from 'vscode';
import { IstanbulCoverageMap, IstanbulFileCoverage, IstanbulRange, realFunctions, summarize } from './coverageMap';

/** Column of the end of a line, for a location that runs to the end of its line. */
const END_OF_LINE = Number.MAX_SAFE_INTEGER;

/**
 * The coverage of one source file in the Testing view. It keeps the Istanbul data, so the editor
 * can show the covered lines when the file is opened.
 */
export class ExTesterFileCoverage extends vscode.FileCoverage {
	constructor(
		uri: vscode.Uri,
		readonly istanbul: IstanbulFileCoverage,
	) {
		const summary = summarize(istanbul);
		const count = ({ covered, total }: { covered: number; total: number }) => new vscode.TestCoverageCount(covered, total);
		super(
			uri,
			count(summary.statements),
			summary.branches.total ? count(summary.branches) : undefined,
			summary.functions.total ? count(summary.functions) : undefined,
		);
	}
}

/**
 * Creates the file coverages of a run, one for each source file in the coverage map.
 */
export function toFileCoverages(map: IstanbulCoverageMap): ExTesterFileCoverage[] {
	return Object.entries(map).map(([file, coverage]) => new ExTesterFileCoverage(vscode.Uri.file(coverage.path ?? file), coverage));
}

/** Converts an Istanbul location to a range. v8-to-istanbul writes column -1 for "the start of the line". */
function toRange(location: IstanbulRange): vscode.Range {
	return new vscode.Range(
		Math.max(location.start.line - 1, 0),
		Math.max(location.start.column ?? 0, 0),
		Math.max(location.end.line - 1, 0),
		Math.max(location.end.column ?? END_OF_LINE, 0),
	);
}

/**
 * The covered statements and functions of a file, for the editor. Branches are shown on the
 * statement of the line where they start, since VS Code shows a branch as part of a statement.
 */
export function detailedCoverage(coverage: IstanbulFileCoverage): vscode.FileCoverageDetail[] {
	const branchesByLine = new Map<number, vscode.BranchCoverage[]>();
	for (const id of Object.keys(coverage.branchMap)) {
		const branch = coverage.branchMap[id];
		branch.locations.forEach((location, index) => {
			const line = location.start.line;
			const branches = branchesByLine.get(line) ?? [];
			branches.push(new vscode.BranchCoverage(coverage.b[id]?.[index] ?? 0, toRange(location)));
			branchesByLine.set(line, branches);
		});
	}

	const details: vscode.FileCoverageDetail[] = [];
	for (const id of Object.keys(coverage.statementMap)) {
		const location = coverage.statementMap[id];
		if (isEmptyLine(location)) {
			// c8 counts blank lines as statements of the code around them: nothing to show in the editor.
			continue;
		}
		const branches = branchesByLine.get(location.start.line) ?? [];
		branchesByLine.delete(location.start.line);
		details.push(new vscode.StatementCoverage(coverage.s[id] ?? 0, toRange(location), branches));
	}
	for (const id of realFunctions(coverage)) {
		const fn = coverage.fnMap[id];
		details.push(new vscode.DeclarationCoverage(fn.name, coverage.f[id] ?? 0, toRange(fn.decl ?? fn.loc)));
	}
	return details;
}

function isEmptyLine(location: IstanbulRange): boolean {
	return location.start.line === location.end.line && (location.end.column ?? END_OF_LINE) <= Math.max(location.start.column ?? 0, 0);
}
