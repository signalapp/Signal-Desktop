// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import type { Badge } from '@signalapp/libsignal-client/dist/net.js';
import { BadgeConfiguration } from '../../badges/BadgeConfiguration.std.ts';
import { DAY, MINUTE } from '../../util/durations/index.std.ts';

describe('BadgeConfiguration.needsRefresh', () => {
  const NOW = 1_000_000_000_000;

  function config(fetchedAt: number): BadgeConfiguration {
    const badge: Badge = {
      id: 'known',
      category: 'donor',
      name: 'Known',
      description: '{short_name} is a donor',
      sprites6: [],
      svg: 'known.svg',
      svgs: [],
    };
    return {
      badges: new Map([['known', badge]]),
      etag: new Uint8Array(10),
      fetchedAt,
    };
  }

  function check(
    fetchedAt: number | null,
    badgeIds: ReadonlyArray<string>,
    expected: boolean,
    retryAt: number | null = null
  ) {
    const current = fetchedAt == null ? null : config(fetchedAt);
    assert.strictEqual(
      BadgeConfiguration.needsRefresh(current, retryAt, badgeIds, NOW),
      expected
    );
  }

  it('fetches when nothing is cached', () => {
    check(null, [], true);
  });

  it('keeps a fresh configuration for known badges', () => {
    check(NOW - 2 * MINUTE, ['known'], false);
    check(NOW - 23 * 60 * MINUTE, ['known'], false);
  });

  it('refetches after a day', () => {
    check(NOW - DAY, ['known'], true);
  });

  it('refetches when the clock went backwards', () => {
    check(NOW + MINUTE, ['known'], true);
  });

  it('waits 10 minutes before refetching for an unknown badge', () => {
    check(NOW - 9 * MINUTE, ['unknown'], false);
    check(NOW - 10 * MINUTE, ['unknown'], true);
  });

  it('waits until the retry time after a failed fetch', () => {
    check(null, ['known'], false, NOW + MINUTE);
    check(null, ['known'], true, NOW);
  });
});
