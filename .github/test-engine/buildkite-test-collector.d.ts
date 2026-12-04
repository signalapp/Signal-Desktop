// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

declare module 'buildkite-test-collector/mocha/reporter.js' {
  import type { Runner, MochaOptions, Test } from 'mocha';

  type TestResult = {
    history: {
      section: string;
      start_at: number | undefined;
      end_at: number;
      duration: number;
    };
  };

  export default class MochaBuildkiteTestEngineReporter {
    constructor(runner: Runner, options: MochaOptions, testRunner?: string);
    protected _testResults: Array<TestResult>;
    testStarted(test: Test): void;
    testFinished(test: Test): void;
    testEngineResult(state: Test['state']): string | undefined;
  }
}
