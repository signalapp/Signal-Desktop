// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v7 as uuid } from 'uuid';
import { _migrateMessageData as migrateMessageData } from '../../messages/migrateMessageData.preload.ts';
import type { MessageAttributesType } from '../../model-types.std.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { postSaveUpdates } from '../../util/cleanup.preload.ts';
import { upgradeMessageSchema } from '../../util/migrations.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

function composeMessage(timestamp: number): MessageAttributesType {
  return {
    schemaVersion: 1,
    conversationId: uuid(),
    id: uuid(),
    type: 'incoming',
    received_at: timestamp,
    received_at_ms: timestamp,
    sent_at: timestamp,
    timestamp,
  };
}

describe('utils/migrateMessageData', async () => {
  before(async () => {
    await DataWriter.removeAll();
    await itemStorage.put('uuid_id', generateAci());
  });
  after(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
  });
  it('increments attempts for messages which fail to save', async () => {
    const messages = [
      composeMessage(1),
      composeMessage(2),
      composeMessage(3),
      composeMessage(4),
      composeMessage(5),
    ] as const;

    const CANNOT_UPGRADE_MESSAGE_ID = messages[1].id;
    const CANNOT_SAVE_MESSAGE_ID = messages[2].id;
    await DataWriter.saveMessages(messages, {
      forceSave: true,
      ourAci: generateAci(),
      postSaveUpdates,
    });

    const result = await migrateMessageData({
      numMessagesPerBatch: 10_000,
      upgradeMessageSchema: async (message, ...rest) => {
        if (message.id === CANNOT_UPGRADE_MESSAGE_ID) {
          throw new Error('upgrade failed');
        }
        return upgradeMessageSchema(message, ...rest);
      },
      getMessagesNeedingUpgrade: async (...args) => {
        const messagesToUpgrade = await DataReader.getMessagesNeedingUpgrade(
          ...args
        );

        return messagesToUpgrade.map(message => {
          if (message.id === CANNOT_SAVE_MESSAGE_ID) {
            return {
              ...message,
              // mimic bad data in DB
              sent_at: { low: 0, high: 0 } as unknown as number,
            };
          }
          return message;
        });
      },
      saveMessagesIndividually: DataWriter.saveMessagesIndividually,
      incrementMessagesMigrationAttempts:
        DataWriter.incrementMessagesMigrationAttempts,
    });

    assert.strictEqual(result.done, true);
    assert.strictEqual(result.numProcessed, 5);
    assert.strictEqual(result.numSucceeded, 3);
    assert.strictEqual(result.numFailedSave, 1);
    assert.strictEqual(result.numFailedUpgrade, 1);

    const upgradedMessages = await DataReader._getAllMessages();
    for (const message of upgradedMessages) {
      if (
        message.id === CANNOT_SAVE_MESSAGE_ID ||
        message.id === CANNOT_UPGRADE_MESSAGE_ID
      ) {
        assert.strictEqual(message.schemaMigrationAttempts, 1);
        assert.strictEqual(message.schemaVersion, 1);
      } else {
        assert.strictEqual(message.schemaMigrationAttempts ?? 0, 0);
        assert.strictEqual((message.schemaVersion ?? 0) > 1, true);
      }
    }
  });
});
