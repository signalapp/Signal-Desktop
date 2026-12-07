// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ErrorCode, LibSignalErrorBase } from '@signalapp/libsignal-client';
import type { BadgeEntitlement } from '@signalapp/libsignal-client/dist/net.js';
import { getBadgeConfiguration } from '../textsecure/WebAPI.preload.ts';
import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import { BadgeConfiguration } from './BadgeConfiguration.std.ts';
import { BackOff, EXTENDED_FIBONACCI_TIMEOUTS } from '../util/BackOff.std.ts';
import { SECOND } from '../util/durations/index.std.ts';
import { parseBadgeFromLibsignal } from './parseBadgesFromServer.std.ts';
import type { BadgeType } from './types.std.ts';

const log = createLogger('badgeConfiguration');

let current: BadgeConfiguration | null = null;
let retryAt: number | null = null;
const backOff = new BackOff(EXTENDED_FIBONACCI_TIMEOUTS);
let inFlight: Promise<void> | null = null;

async function refresh(): Promise<void> {
  const fetchedAt = Date.now();
  const result = await getBadgeConfiguration(current?.etag ?? null);
  if (result == null) {
    if (current != null) {
      current = { ...current, fetchedAt };
    }
    return;
  }
  current = { badges: result.badges, etag: result.etag, fetchedAt };
}

async function refreshIfNeeded(badgeIds: ReadonlyArray<string>): Promise<void> {
  if (
    !BadgeConfiguration.needsRefresh(current, retryAt, badgeIds, Date.now())
  ) {
    return;
  }
  inFlight ??= refreshOnce();
  await inFlight;
}

async function refreshOnce(): Promise<void> {
  try {
    await refresh();
    retryAt = null;
    backOff.reset();
  } catch (error) {
    log.warn('Failed to fetch badge configuration', Errors.toLogFormat(error));
    const delay =
      error instanceof LibSignalErrorBase &&
      error.is(ErrorCode.RateLimitedError)
        ? error.retryAfterSecs * SECOND
        : backOff.getAndIncrement();
    retryAt = Date.now() + delay;
  } finally {
    inFlight = null;
  }
}

/**
 * Looks up badges by ID in the server's badge configuration. Returns null when
 * any ID can't be resolved, so callers keep the badges they have. Pass
 * `entitlements` for our own badges to include expiration and visibility.
 */
export async function getBadgesFromConfiguration(
  badgeIds: ReadonlyArray<string>,
  entitlements: ReadonlyArray<BadgeEntitlement> | null,
  updatesUrl: string
): Promise<ReadonlyArray<BadgeType> | null> {
  if (badgeIds.length === 0) {
    return [];
  }

  await refreshIfNeeded(badgeIds);

  const result: Array<BadgeType> = [];
  for (const id of badgeIds) {
    const badge = current?.badges.get(id);
    if (badge == null) {
      log.warn(`Unknown badge ${id}`);
      return null;
    }
    const entitlement = entitlements?.find(item => item.badgeId === id) ?? null;
    const parsed = parseBadgeFromLibsignal(badge, entitlement, updatesUrl);
    if (parsed == null) {
      return null;
    }
    result.push(parsed);
  }
  return result;
}
