// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type Bin = {
  files: Array<string>;
  duration: number;
};

function getMedian(values: ReadonlyArray<number>): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function compareBins(a: Bin, b: Bin): number {
  if (a.duration !== b.duration) {
    return a.duration - b.duration;
  }
  return a.files.length - b.files.length; // fallback to fewest files
}

function getLightestBin(bins: ReadonlyArray<Bin>): Bin {
  let lightest: Bin | null = null;
  for (const bin of bins) {
    // Keeps the earlier bin on ties
    if (lightest == null || compareBins(bin, lightest) < 0) {
      lightest = bin;
    }
  }
  if (lightest == null) {
    throw new Error('packFilesByDuration: Expected at least one bin');
  }
  return lightest;
}

/**
 * Puts the longest files first, each into the bin with the least total duration.
 * Files without a saved duration will default to the suite's median duration.
 */
export function packFilesByDuration(
  files: ReadonlyArray<string>,
  durations: Readonly<Record<string, number>>,
  binCount: number
): ReadonlyArray<Bin> {
  const knownDurations: Array<number> = [];
  for (const file of files) {
    const duration = durations[file];
    if (duration != null) {
      knownDurations.push(duration);
    }
  }
  const medianDuration = getMedian(knownDurations);

  function getDuration(file: string): number {
    return durations[file] ?? medianDuration;
  }

  // Ties by path, so every worker computes the same bins
  const sortedFiles = files.toSorted((a, b) => {
    const difference = getDuration(b) - getDuration(a);
    if (difference !== 0) {
      return difference;
    }
    return a < b ? -1 : 1;
  });

  const bins: Array<Bin> = Array.from({ length: binCount }, () => {
    return { files: [], duration: 0 };
  });

  for (const file of sortedFiles) {
    const lightest = getLightestBin(bins);
    lightest.files.push(file);
    lightest.duration += getDuration(file);
  }

  return bins;
}
