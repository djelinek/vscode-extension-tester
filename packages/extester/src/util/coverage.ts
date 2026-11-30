/*---------------------------------------------------------
 * Copyright (C) Microsoft Corporation. All rights reserved.
 *--------------------------------------------------------*/

/*---------------------------------------------------------
 * Modified for vscode-extension-tester
 *--------------------------------------------------------*/

import { Report } from 'c8';
import { randomUUID } from 'crypto';
import { promises as fs, mkdirSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { COVERAGE_FILE_ENV } from './coverageRequest';
/** The part of c8's `Report` that gives the Istanbul coverage map of the report. */
interface CoverageMapSource {
	getCoverageMapFromAllCoverageFiles(): Promise<{ toJSON(): unknown }>;
}

/**
 * Manages collecting coverage data from test runs. All runs, regardless of
 * platform, expect coverage data given in the V8 coverage format. We then
 * use c8 to convert it to the common Istanbul format and represent it with
 * a variety of reporters.
 */
export class Coverage {
	public readonly targetDir = join(tmpdir(), `vsc-coverage-${randomUUID()}`);
	private userOptions: any;

	constructor() {
		mkdirSync(this.targetDir, { recursive: true });
	}

	public async loadConfig() {
		// Read nyc/c8 JSON configuration file for reading user-defined coverage report options.
		const mod = await import('find-up');
		const config = mod.findUpSync(['.c8rc', '.c8rc.json', '.nycrc', '.nycrc.json']);
		if (config) {
			try {
				const json = readFileSync(config).toString();
				this.userOptions = JSON.parse(json);
			} catch (err) {
				console.error(`An error was found in reading coverage configuration from ${config}`);
				throw err;
			}
		}
	}

	public async write() {
		const reportOptions: any = {
			reporter: ['text', 'html'],
			all: false,
			excludeNodeModules: true,
			include: [],
			exclude: [
				'coverage/**',
				'packages/*/test{,s}/**',
				'**/*.d.ts',
				'test{,s}/**',
				'test{,-*}.{js,cjs,mjs,ts,tsx,jsx}',
				'**/*{.,-}test.{js,cjs,mjs,ts,tsx,jsx}',
				'**/__tests__/**',
				'**/{ava,babel,nyc}.config.{js,cjs,mjs}',
				'**/jest.config.{js,cjs,mjs,ts}',
				'**/{karma,rollup,webpack}.config.js',
				'**/.{eslint,mocha}rc.{js,cjs}',
			],
			extension: ['.js', '.cjs', '.mjs', '.ts', '.tsx', '.jsx'],
			excludeAfterRemap: false,
			skipFull: false,
			tempDirectory: this.targetDir,
			resolve: '',
			omitRelative: true,
			allowExternal: false,
		};

		if (this.userOptions) {
			Object.assign(reportOptions, this.userOptions);
			// These two options require special treatments.
			['report-dir', 'reports-dir'].forEach((key) => {
				if (this.userOptions[key]) {
					reportOptions['reportsDirectory'] = this.userOptions[key];
				}
			});
		}

		try {
			const report = new Report(reportOptions);

			// A hacky fix due to an outstanding bug in Istanbul's exclusion testing
			// code: its subdirectory checks are case-sensitive on Windows, but file
			// URIs might have mixed casing.
			//
			// Setting `relativePath: false` on the exclude bypasses this code path.
			//
			// https://github.com/istanbuljs/test-exclude/issues/43
			// https://github.com/istanbuljs/test-exclude/blob/a5b1d07584109f5f553ccef97de64c6cbfca4764/index.js#L91
			(report as any).exclude.relativePath = false;

			await report.run();
			await this.writeCoverageMap(report);
		} catch (e) {
			// throw new CliExpectedError(
			throw new Error(`Coverage report generated failed, please file an issue with original reports located in ${this.targetDir}:\n\n${e}`);
		}

		await fs.rm(this.targetDir, { recursive: true, force: true });
	}

	/**
	 * Writes the coverage map to the file named by `EXTESTER_COVERAGE_FILE`, when it is set.
	 * c8 keeps the map it built for the report, so this does not convert the V8 data again.
	 */
	private async writeCoverageMap(report: Report): Promise<void> {
		const file = process.env[COVERAGE_FILE_ENV]?.trim();
		if (!file) {
			return;
		}
		// Not in c8's type declarations, but public: c8's own `check-coverage` uses it after a report.
		const map = await (report as unknown as CoverageMapSource).getCoverageMapFromAllCoverageFiles();
		await fs.mkdir(dirname(file), { recursive: true });
		await fs.writeFile(file, JSON.stringify(map.toJSON()));
	}
}
