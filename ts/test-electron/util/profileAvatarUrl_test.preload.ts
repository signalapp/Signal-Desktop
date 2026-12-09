// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import {
  getProfileAvatarPath,
  getProfileAvatarUrlFromRecord,
} from '../../util/profileAvatarUrl.preload.ts';

describe('profileAvatarUrl', () => {
  describe('getProfileAvatarPath', () => {
    it('keeps the profiles/ part of a CDN URL', () => {
      assert.strictEqual(
        getProfileAvatarPath('https://cdn3.signal.org/profiles/abc=='),
        'profiles/abc=='
      );
    });

    it('keeps other values as they are', () => {
      assert.strictEqual(getProfileAvatarPath('profiles/abc'), 'profiles/abc');
      assert.strictEqual(
        getProfileAvatarPath('https://signal.org/abc'),
        'https://signal.org/abc'
      );
    });
  });

  describe('getProfileAvatarUrlFromRecord', () => {
    const cdn0 = window.SignalContext.config.cdnUrl0;

    function check(
      avatarUrl: string | null,
      avatarUrlPath: string | null,
      expected: string | null
    ) {
      assert.strictEqual(
        getProfileAvatarUrlFromRecord(avatarUrl, avatarUrlPath),
        expected
      );
    }

    it('uses the URL when it ends with the path', () => {
      check(`${cdn0}/profiles/abc`, 'profiles/abc', `${cdn0}/profiles/abc`);
      check(
        'https://cdn3.signal.org/profiles/abc',
        'profiles/abc',
        'https://cdn3.signal.org/profiles/abc'
      );
    });

    it('uses the URL when the path is the same URL', () => {
      check(
        'https://signal.org/abc',
        'https://signal.org/abc',
        'https://signal.org/abc'
      );
    });

    it('expands the path when the record has no URL', () => {
      check(null, 'profiles/abc', `${cdn0}/profiles/abc`);
      check('', 'profiles/abc', `${cdn0}/profiles/abc`);
      check(null, 'https://signal.org/abc', 'https://signal.org/abc');
    });

    it('uses the path when an older client changed it', () => {
      check(`${cdn0}/profiles/old`, 'profiles/new', `${cdn0}/profiles/new`);
    });

    it('has no avatar when an older client removed it', () => {
      check(`${cdn0}/profiles/old`, '', null);
      check(`${cdn0}/profiles/old`, null, null);
    });

    it('has no avatar when both fields are empty', () => {
      check(null, null, null);
      check('', '', null);
    });
  });
});
