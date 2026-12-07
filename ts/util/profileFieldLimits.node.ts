// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  PROFILE_FIELD_MAX_LENGTHS,
  type Profile,
  type ProfileFieldWithMaxLength,
} from '@signalapp/libsignal-client/dist/net.js';
import { unicodeSlice } from './unicodeSlice.std.ts';

/**
 * Cuts text fields to the profiles v2 byte limits on grapheme boundaries.
 * v1 allowed longer names, and libsignal blanks any field over its limit.
 */
export function truncateProfileFields(profile: Profile): Profile {
  return {
    ...profile,
    givenName: unicodeSlice(
      profile.givenName,
      0,
      PROFILE_FIELD_MAX_LENGTHS.givenName
    ),
    familyName: unicodeSlice(
      profile.familyName,
      0,
      PROFILE_FIELD_MAX_LENGTHS.familyName
    ),
    about: unicodeSlice(profile.about, 0, PROFILE_FIELD_MAX_LENGTHS.about),
    aboutEmoji: unicodeSlice(
      profile.aboutEmoji,
      0,
      PROFILE_FIELD_MAX_LENGTHS.aboutEmoji
    ),
  };
}

/** Whether libsignal would blank this value for being over the field's byte limit */
export function isProfileFieldTooLong(
  field: ProfileFieldWithMaxLength,
  value: string
): boolean {
  return Buffer.byteLength(value) > PROFILE_FIELD_MAX_LENGTHS[field];
}
