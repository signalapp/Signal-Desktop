// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import moment from 'moment';

import { HOUR, SECOND } from './durations/constants.std.ts';

export function formatDuration(seconds: number): string {
  return formatDurationInMs(seconds * SECOND);
}

export function formatDurationInMs(ms: number): string {
  const time = moment.utc(ms);

  if (ms >= HOUR) {
    return time.format(`[${Math.floor(ms / HOUR)}]:mm:ss`);
  }

  return time.format('m:ss');
}
