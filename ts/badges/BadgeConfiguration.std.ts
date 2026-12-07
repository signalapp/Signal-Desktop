// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Badge as LibsignalBadge } from '@signalapp/libsignal-client/dist/net.js';
import { DAY, MINUTE } from '../util/durations/index.std.ts';

/** The server's badge configuration, as last fetched through libsignal */
export type BadgeConfiguration = Readonly<{
  badges: ReadonlyMap<string, LibsignalBadge>;
  etag: Uint8Array<ArrayBuffer>;
  fetchedAt: number;
}>;

export namespace BadgeConfiguration {
  // The server marks the configuration cacheable for a day.
  const MAX_AGE = DAY;
  // Limits refetches when a profile names a badge the server doesn't list.
  const MIN_AGE_FOR_UNKNOWN_BADGE = 10 * MINUTE;

  export function needsRefresh(
    config: BadgeConfiguration | null,
    retryAt: number | null,
    badgeIds: ReadonlyArray<string>,
    now: number
  ): boolean {
    // Set after a failure, from Retry-After or a back-off
    if (retryAt != null && now < retryAt) {
      return false;
    }
    if (config == null) {
      return true;
    }
    const age = now - config.fetchedAt;
    if (age < 0 || age >= MAX_AGE) {
      return true;
    }
    if (age < MIN_AGE_FOR_UNKNOWN_BADGE) {
      return false;
    }
    return badgeIds.some(id => !config.badges.has(id));
  }
}
