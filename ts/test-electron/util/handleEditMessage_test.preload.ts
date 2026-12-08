// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v7 as generateUuid } from 'uuid';

import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { handleEditMessage } from '../../util/handleEditMessage.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { IMAGE_PNG } from '../../types/MIME.std.ts';
import type { ConversationModel } from '../../models/conversations.preload.ts';
import type { MessageAttributesType } from '../../model-types.std.ts';

describe('handleEditMessage', () => {
  let contact: ConversationModel;

  beforeEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.user.setAciAndDeviceId(generateAci(), 1);
    await window.ConversationController.load();

    contact = window.ConversationController.getOrCreate(
      generateAci(),
      'private'
    );
  });

  afterEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
  });

  function createMessage(
    overrides: Partial<MessageAttributesType>
  ): MessageAttributesType {
    const now = Date.now();
    return {
      id: generateUuid(),
      type: 'incoming',
      conversationId: contact.id,
      sourceServiceId: contact.getCheckedAci('createMessage'),
      sourceDevice: 1,
      sent_at: now,
      timestamp: now,
      received_at: now,
      received_at_ms: now,
      ...overrides,
    };
  }

  async function saveAndEdit(
    target: MessageAttributesType,
    body: string
  ): Promise<MessageAttributesType | undefined> {
    await window.MessageCache.saveMessage(target, { forceSave: true });

    const editTimestamp = target.sent_at + 1;
    await handleEditMessage(target, {
      conversationId: contact.id,
      fromId: contact.id,
      fromDevice: 1,
      message: createMessage({
        body,
        sent_at: editTimestamp,
        timestamp: editTimestamp,
      }),
    });

    return DataReader.getMessageById(target.id);
  }

  it('applies an edit to an incoming message', async () => {
    const target = createMessage({ body: 'original' });

    const saved = await saveAndEdit(target, 'edited');

    assert.strictEqual(saved?.body, 'edited');
    assert.strictEqual(saved?.editMessageTimestamp, target.sent_at + 1);
    assert.lengthOf(saved?.editHistory ?? [], 2);
  });

  it('does not apply an edit to a story', async () => {
    const target = createMessage({
      type: 'story',
      attachments: [{ contentType: IMAGE_PNG, size: 128 }],
    });

    const saved = await saveAndEdit(target, 'edited');

    assert.strictEqual(saved?.type, 'story');
    assert.isUndefined(saved?.body);
    assert.isUndefined(saved?.editMessageTimestamp);
    assert.isUndefined(saved?.editHistory);
    assert.isUndefined(saved?.preview);
  });
});
