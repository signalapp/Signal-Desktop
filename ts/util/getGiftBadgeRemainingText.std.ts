// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { LocalizerType } from '../types/Util.std.ts';
import { DAY, HOUR, MINUTE } from './durations/index.std.ts';

export function getGiftBadgeRemainingText(
  duration: number,
  i18n: LocalizerType
): string {
  const days = Math.floor(duration / DAY);
  if (days > 1) {
    return i18n('icu:message--donation--remaining--days', { days });
  }

  const hours = Math.floor(duration / HOUR);
  if (hours > 1) {
    return i18n('icu:message--donation--remaining--hours', { hours });
  }

  if (duration > 0) {
    const minutes = Math.max(1, Math.floor(duration / MINUTE));
    return i18n('icu:message--donation--remaining--minutes', { minutes });
  }

  return i18n('icu:message--donation--expired');
}
