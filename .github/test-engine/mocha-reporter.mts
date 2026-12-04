// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Test } from 'mocha';
import BuildkiteReporter from 'buildkite-test-collector/mocha/reporter.js';

/**
 * Changes:
 * - Reports `this.skip()` as 'skipped' instead of 'pending'
 * - Test durations include their beforeEach hooks
 */
export default class MochaReporter extends BuildkiteReporter {
  override testEngineResult(state: Test['state']): string | undefined {
    if (state === 'pending') {
      return 'skipped';
    }
    return super.testEngineResult(state);
  }

  override testFinished(test: Test): void {
    super.testFinished(test);
    const result = this._testResults.at(-1);
    if (result == null) {
      return;
    }
    const { history } = result;
    // `it.skip()` tests never start
    if (typeof history.start_at === 'number') {
      history.duration = history.end_at - history.start_at;
    }
  }
}
