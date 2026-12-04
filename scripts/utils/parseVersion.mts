// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import * as semver from 'semver';
import { assert } from './assert.mts';

export type VersionChannel =
  | 'prod'
  | 'beta'
  | 'alpha'
  | 'staging'
  | 'axolotl'
  | 'adhoc';

export type VersionInfo = {
  channel: VersionChannel;
  major: number;
  minor: number;
  patch: number;
  prepatch: number | null;
  build: Array<string>;
  isUpdatable: boolean;
  isNightly: boolean;
};

export function parseVersion(version: string): VersionInfo {
  const parsed = semver.parse(version);
  assert(parsed != null, `Invalid version: ${version}`);

  const [pre1, pre2] = parsed.prerelease;

  let channel: VersionChannel;
  let prepatch: number | null;
  if (pre1 == null) {
    channel = 'prod';
    prepatch = null;
    assert(
      parsed.build.length === 0,
      `Unexpected build info in "prod" version: "${version}"`
    );
  } else if (
    pre1 === 'beta' ||
    pre1 === 'alpha' ||
    pre1 === 'staging' ||
    pre1 === 'axolotl' ||
    pre1 === 'adhoc'
  ) {
    channel = pre1;
    assert(
      typeof pre2 === 'number',
      `Expected channel "${channel}" to have prepatch number in version: "${version}"`
    );
    prepatch = pre2;
  } else {
    throw new TypeError(
      `Unexpected channel "${pre1}" in version: "${version}"`
    );
  }

  const isUpdatable = channel !== 'adhoc';
  const isNightly = channel === 'alpha' || channel === 'axolotl';

  return {
    channel,
    major: parsed.major,
    minor: parsed.minor,
    patch: parsed.patch,
    prepatch,
    build: [...parsed.build],
    isUpdatable,
    isNightly,
  };
}
