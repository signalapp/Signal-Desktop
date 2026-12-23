// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v4 as generateUuid } from 'uuid';

import type { MessageAttributesType } from '../../model-types.std.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { postSaveUpdates } from '../../util/cleanup.preload.ts';
import { deleteConversation } from '../../util/deleteForMe.preload.ts';

describe('deleteForMe', () => {
  const ourAci = generateAci();

  beforeEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.user.setAciAndDeviceId(ourAci, 1);
    window.ConversationController.reset();
    await window.ConversationController.load();
  });

  afterEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
    window.ConversationController.reset();
  });

  describe('deleteConversation', () => {
    it('deletes messages when some of the most recent messages are missing', async () => {
      const authorAci = generateAci();
      const conversation =
        await window.ConversationController.getOrCreateAndWait(
          authorAci,
          'private'
        );

      const messages = [1, 2, 3].map((timestamp): MessageAttributesType => ({
        id: generateUuid(),
        type: 'incoming',
        conversationId: conversation.id,
        sourceServiceId: authorAci,
        sent_at: timestamp,
        received_at: timestamp,
        received_at_ms: timestamp,
        timestamp,
      }));
      await DataWriter.saveMessages(messages, {
        forceSave: true,
        ourAci,
        postSaveUpdates,
      });

      const missingSentAt = 4;
      const result = await deleteConversation(
        conversation,
        [missingSentAt, 2, 1].map(sentAt => ({
          type: 'aci' as const,
          authorAci,
          sentAt,
        })),
        undefined,
        false,
        'test'
      );

      assert.isTrue(result);

      // The newest message that we found is 2, so we keep 3
      const remaining = await DataReader.getOlderMessagesByConversation({
        conversationId: conversation.id,
        includeStoryReplies: false,
        limit: 10,
        storyId: undefined,
      });
      assert.deepEqual(
        remaining.map(message => message.sent_at),
        [3]
      );
    });
  });
});
