// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { canAcceptProfileKey } from '../../groups.preload.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import * as Bytes from '../../Bytes.std.ts';
import { getRandomBytes } from '../../Crypto.node.ts';
import { DataWriter } from '../../sql/Client.dom.ts';

describe('groups/canAcceptProfileKey', () => {
  const aciWithKey = generateAci();
  const aciWithoutKey = generateAci();
  const aciUnknown = generateAci();
  const aciEditor = generateAci();

  beforeEach(async () => {
    await DataWriter._removeAllConversations();
    window.ConversationController.reset();
    await window.ConversationController.load();

    window.ConversationController.getOrCreate(aciWithKey, 'private', {
      profileKey: Bytes.toBase64(getRandomBytes(32)),
    });
    window.ConversationController.getOrCreate(aciWithoutKey, 'private');
  });

  it('accepts a key from the member themselves', () => {
    assert.isTrue(
      canAcceptProfileKey({ userId: aciWithKey, sourceServiceId: aciWithKey })
    );
  });

  it('accepts a key from another member when none is stored', () => {
    assert.isTrue(
      canAcceptProfileKey({ userId: aciWithoutKey, sourceServiceId: aciEditor })
    );
    assert.isTrue(
      canAcceptProfileKey({ userId: aciUnknown, sourceServiceId: aciEditor })
    );
  });

  it('rejects a key from another member when one is stored', () => {
    assert.isFalse(
      canAcceptProfileKey({ userId: aciWithKey, sourceServiceId: aciEditor })
    );
  });
});
