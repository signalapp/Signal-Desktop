// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import type { Profile } from '@signalapp/libsignal-client/dist/net.js';
import {
  truncateProfileFields,
  isProfileFieldTooLong,
} from '../../util/profileFieldLimits.node.ts';

describe('truncateProfileFields', () => {
  function profile(overrides: Partial<Profile>): Profile {
    return {
      givenName: 'Alice',
      familyName: '',
      about: '',
      aboutEmoji: '',
      avatar: null,
      phoneNumberSharing: false,
      paymentAddress: null,
      badgeIds: [],
      ...overrides,
    };
  }

  function check(input: Partial<Profile>, expected: Partial<Profile>) {
    const actual = truncateProfileFields(profile(input));
    assert.deepEqual(actual, profile(expected));
  }

  it('keeps fields within the limits', () => {
    check(
      {
        givenName: 'Alice',
        familyName: 'Smith',
        about: 'Hi',
        aboutEmoji: '👋',
      },
      { givenName: 'Alice', familyName: 'Smith', about: 'Hi', aboutEmoji: '👋' }
    );
  });

  it('cuts names to 128 bytes', () => {
    check(
      { givenName: 'a'.repeat(200), familyName: 'b'.repeat(129) },
      { givenName: 'a'.repeat(128), familyName: 'b'.repeat(128) }
    );
  });

  it('cuts on grapheme boundaries', () => {
    // 25 bytes each, so 5 fit in 128 bytes and the 6th is dropped whole
    const family = '👩‍👩‍👧‍👦';
    check({ familyName: family.repeat(6) }, { familyName: family.repeat(5) });
  });

  it('cuts about and emoji', () => {
    check(
      { about: 'x'.repeat(600), aboutEmoji: '😀'.repeat(9) },
      { about: 'x'.repeat(512), aboutEmoji: '😀'.repeat(8) }
    );
  });
});

describe('isProfileFieldTooLong', () => {
  it('counts bytes, not characters', () => {
    assert.isFalse(isProfileFieldTooLong('familyName', 'a'.repeat(128)));
    assert.isTrue(isProfileFieldTooLong('familyName', 'a'.repeat(129)));
    // 4 bytes each
    assert.isTrue(isProfileFieldTooLong('familyName', '😀'.repeat(33)));
  });
});
