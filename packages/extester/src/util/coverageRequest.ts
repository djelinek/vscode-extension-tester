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

/**
 * Environment variable that turns coverage on, like `--coverage` or `run.coverage`.
 * Tools that start ExTester through a command they do not own, such as the ExTester Runner
 * with a custom run command, can only reach it through the environment.
 */
export const COVERAGE_ENV = 'EXTESTER_COVERAGE';

/**
 * Environment variable with a file path: after the coverage report, ExTester also writes the
 * Istanbul coverage map (the format of c8's `json` reporter, mapped to the sources) to this file,
 * so that a tool can read the result without depending on the configured reporters.
 */
export const COVERAGE_FILE_ENV = 'EXTESTER_COVERAGE_FILE';

/**
 * Whether coverage was requested through `EXTESTER_COVERAGE=true`.
 */
export function isCoverageRequested(env: NodeJS.ProcessEnv = process.env): boolean {
	const value = env[COVERAGE_ENV]?.trim().toLowerCase();
	return value === 'true' || value === '1';
}
