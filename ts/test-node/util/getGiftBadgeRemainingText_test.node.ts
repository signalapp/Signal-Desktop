// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { getGiftBadgeRemainingText } from '../../util/getGiftBadgeRemainingText.std.ts';
import { DAY, HOUR, MINUTE } from '../../util/durations/index.std.ts';
import i18n from './i18n.node.ts';

describe('getGiftBadgeRemainingText', () => {
  it('shows one minute throughout the final partial minute', () => {
    for (const duration of [1, MINUTE - 1, MINUTE]) {
      assert.strictEqual(
        getGiftBadgeRemainingText(duration, i18n),
        '1 minute remaining'
      );
    }
  });

  it('shows expired at and after the deadline', () => {
    assert.strictEqual(getGiftBadgeRemainingText(0, i18n), 'Expired');
    assert.strictEqual(getGiftBadgeRemainingText(-1, i18n), 'Expired');
  });

  it('keeps the existing rounding for longer durations', () => {
    assert.strictEqual(
      getGiftBadgeRemainingText(3 * MINUTE - 1, i18n),
      '2 minutes remaining'
    );
    assert.strictEqual(
      getGiftBadgeRemainingText(2 * HOUR, i18n),
      '2 hours remaining'
    );
    assert.strictEqual(
      getGiftBadgeRemainingText(2 * DAY, i18n),
      '2 days remaining'
    );
  });
});
