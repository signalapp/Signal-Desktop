// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The fields used from Test Engine's `TestWithMetrics`
 */
export type TestEngineTest = Readonly<{
  file_name?: string | null;
  duration_avg?: number | null;
}>;

function sumSecondsByFile(
  tests: ReadonlyArray<TestEngineTest>
): Map<string, number> {
  const secondsByFile = new Map<string, number>();
  for (const test of tests) {
    if (test.file_name == null || test.duration_avg == null) {
      continue;
    }
    const sum = secondsByFile.get(test.file_name) ?? 0;
    secondsByFile.set(test.file_name, sum + test.duration_avg);
  }
  return secondsByFile;
}

/**
 * Milliseconds per test file for `MOCHA_TIMINGS`, from the slower variant
 */
export function getFileDurations(
  testsByVariant: ReadonlyArray<ReadonlyArray<TestEngineTest>>
): Readonly<Record<string, number>> {
  const maxDurations = new Map<string, number>();
  for (const tests of testsByVariant) {
    for (const [file, duration] of sumSecondsByFile(tests)) {
      const max = maxDurations.get(file) ?? 0;
      maxDurations.set(file, Math.max(max, duration));
    }
  }

  const result: Record<string, number> = {};
  for (const [file, duration] of maxDurations) {
    result[file] = Math.round(duration * 1000);
  }
  return result;
}
