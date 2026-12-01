// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { getTitle, getTitleNoDefault } from '../../util/getTitle.dom.ts';

describe('getTitle', () => {
  describe('isShort', () => {
    it('prefers system nickname over system given name', () => {
      const attributes = {
        type: 'private' as const,
        systemGivenName: 'Jane',
        systemFamilyName: 'Doe',
        systemNickname: 'Mom',
      };

      assert.strictEqual(getTitle(attributes, { isShort: true }), 'Mom');
      assert.strictEqual(
        getTitleNoDefault(attributes, { isShort: true }),
        'Mom'
      );
      assert.strictEqual(getTitle(attributes), 'Mom');
    });

    it('returns system given name if there is no system nickname', () => {
      const attributes = {
        type: 'private' as const,
        systemGivenName: 'Jane',
        systemFamilyName: 'Doe',
      };

      assert.strictEqual(getTitle(attributes, { isShort: true }), 'Jane');
      assert.strictEqual(
        getTitleNoDefault(attributes, { isShort: true }),
        'Jane'
      );
      assert.strictEqual(getTitle(attributes), 'Jane Doe');
    });
  });
});
