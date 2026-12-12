// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { cwd } from 'node:process';
import { assert } from 'chai';

import type { WritableDB } from '../../sql/Interface.std.ts';
import type { StoredJob } from '../../jobs/types.std.ts';
import { DataReader, DataWriter, setupTests } from '../../sql/Server.node.ts';
import { createDB } from './helpers.node.ts';

function makeJob(id: string): StoredJob {
  return {
    id,
    timestamp: Date.now(),
    queueType: 'conversation',
    data: {},
  };
}

describe('SQL/scheduled messages', () => {
  let db: WritableDB;

  beforeEach(() => {
    db = createDB();
    setupTests(db, { userDataPath: cwd() });
  });

  afterEach(() => {
    db.close();
  });

  type InsertOptionsType = Readonly<{
    id: string;
    conversationId?: string;
    scheduledSendAt?: number | null;
    body?: string;
    bodyRanges?: ReadonlyArray<unknown>;
    sentAt?: number;
    isViewOnce?: boolean;
  }>;

  function insertMessage({
    id,
    conversationId = 'c1',
    scheduledSendAt = null,
    body = 'hello',
    bodyRanges = [],
    sentAt = Date.now(),
    isViewOnce = false,
  }: InsertOptionsType): void {
    db.prepare(
      `
      INSERT INTO messages
        (id, conversationId, json, body, sent_at, received_at, type, scheduled_send_at, isViewOnce)
      VALUES
        ($id, $conversationId, $json, $body, $sentAt, $sentAt, 'outgoing', $scheduledSendAt, $isViewOnce);
      `
    ).run({
      id,
      conversationId,
      json: JSON.stringify({ bodyRanges }),
      body,
      sentAt,
      scheduledSendAt,
      isViewOnce: isViewOnce ? 1 : 0,
    });
  }

  function countRows(sql: string): number {
    return db.prepare(sql, { pluck: true }).get<number>() ?? 0;
  }

  function countFtsRows(): number {
    return countRows('SELECT count(1) FROM messages_fts;');
  }

  function countMentions(): number {
    return countRows('SELECT count(1) FROM mentions;');
  }

  it('does not index scheduled messages in FTS', () => {
    insertMessage({ id: 'm1', scheduledSendAt: Date.now() + 60_000 });
    insertMessage({ id: 'm2', scheduledSendAt: null });

    assert.strictEqual(countFtsRows(), 1);
  });

  it('does not index a scheduled message whose body is edited', () => {
    insertMessage({ id: 'm1', scheduledSendAt: Date.now() + 60_000 });

    db.prepare(`UPDATE messages SET body = 'edited' WHERE id = 'm1';`).run();

    assert.strictEqual(countFtsRows(), 0);
  });

  it('indexes a scheduled message once it is claimed for sending', () => {
    insertMessage({ id: 'm1', scheduledSendAt: Date.now() + 60_000 });

    const claimed = DataWriter.claimScheduledMessageForSend(
      db,
      'm1',
      Date.now(),
      Date.now() + 1,
      makeJob('job-1')
    );

    assert.isTrue(claimed);
    assert.strictEqual(countFtsRows(), 1);
  });

  it('only claims a scheduled message once', () => {
    const scheduledSendAt = Date.now() + 60_000;
    insertMessage({ id: 'm1', scheduledSendAt });

    const first = DataWriter.claimScheduledMessageForSend(
      db,
      'm1',
      Date.now(),
      Date.now() + 1,
      makeJob('job-1')
    );
    const second = DataWriter.claimScheduledMessageForSend(
      db,
      'm1',
      Date.now(),
      Date.now() + 2,
      makeJob('job-2')
    );

    assert.isTrue(first);
    assert.isFalse(second);
    assert.strictEqual(
      countRows('SELECT count(1) FROM jobs;'),
      1,
      'only one job should be inserted'
    );
  });

  it('uses a fresh ordering counter when claiming a message', () => {
    const sentAt = 1_700_000_000_000;
    const receivedAt = sentAt + 42;
    insertMessage({ id: 'm1', scheduledSendAt: sentAt + 60_000 });

    DataWriter.claimScheduledMessageForSend(
      db,
      'm1',
      sentAt,
      receivedAt,
      makeJob('job-1')
    );

    const row = db
      .prepare(
        `
        SELECT timestamp, sent_at, received_at, received_at_ms
        FROM messages WHERE id = $id;
        `
      )
      .get<{
        timestamp: number;
        sent_at: number;
        received_at: number;
        received_at_ms: number;
      }>({ id: 'm1' });

    assert.deepStrictEqual(row, {
      timestamp: sentAt,
      sent_at: sentAt,
      received_at: receivedAt,
      received_at_ms: sentAt,
    });
  });

  it('returns false when rescheduling a message that was already sent', () => {
    insertMessage({ id: 'm1', scheduledSendAt: null });

    const updated = DataWriter.updateScheduledSendAt(
      db,
      'm1',
      Date.now() + 60_000
    );

    assert.isFalse(updated);
  });

  it('does not index mentions from scheduled messages', () => {
    const bodyRanges = [{ mentionAci: 'aci-1', start: 0, length: 5 }];
    insertMessage({
      id: 'm1',
      scheduledSendAt: Date.now() + 60_000,
      bodyRanges,
    });

    assert.strictEqual(countMentions(), 0);
  });

  it('indexes mentions once a message is sent', () => {
    const bodyRanges = [{ mentionAci: 'aci-1', start: 0, length: 5 }];
    insertMessage({
      id: 'm1',
      scheduledSendAt: Date.now() + 60_000,
      bodyRanges,
    });

    DataWriter.claimScheduledMessageForSend(
      db,
      'm1',
      Date.now(),
      Date.now() + 1,
      makeJob('job-1')
    );

    assert.strictEqual(countMentions(), 1);
  });

  it('excludes scheduled messages from backups', () => {
    insertMessage({ id: 'm1', scheduledSendAt: Date.now() + 60_000 });
    insertMessage({ id: 'm2', scheduledSendAt: null });

    const { messages } = DataReader.pageBackupMessages(db);

    assert.deepStrictEqual(
      messages.map(message => message.id),
      ['m2']
    );
  });

  it('excludes attachments of scheduled messages from the media gallery', () => {
    const now = Date.now();
    insertMessage({ id: 'm1', scheduledSendAt: now + 60_000, sentAt: now });
    db.prepare(
      `
      INSERT INTO message_attachments
        (messageId, editHistoryIndex, attachmentType, orderInMessage,
         conversationId, sentAt, receivedAt, size, contentType, messageType)
      VALUES
        ('m1', -1, 'attachment', 0, 'c1', $now, $now, 12, 'image/png', 'outgoing');
      `
    ).run({ now });

    assert.isFalse(DataReader.hasMedia(db, 'c1'));
    assert.deepStrictEqual(
      DataReader.getSortedMedia(db, {
        conversationId: 'c1',
        limit: 10,
        order: 'older',
        type: 'media',
      }),
      []
    );

    // Once sent, the attachment is visible again.
    DataWriter.claimScheduledMessageForSend(
      db,
      'm1',
      now,
      now + 1,
      makeJob('job-1')
    );

    assert.isTrue(DataReader.hasMedia(db, 'c1'));
    assert.lengthOf(
      DataReader.getSortedMedia(db, {
        conversationId: 'c1',
        limit: 10,
        order: 'older',
        type: 'media',
      }),
      1
    );
  });

  it('does not return scheduled messages from conversation lookups', () => {
    insertMessage({ id: 'm1', scheduledSendAt: Date.now() + 60_000 });
    insertMessage({ id: 'm2', scheduledSendAt: null });

    assert.deepStrictEqual(
      DataReader.getScheduledMessagesForConversation(db, 'c1').map(m => m.id),
      ['m1']
    );
    assert.strictEqual(
      DataReader.getScheduledMessageCountForConversation(db, 'c1'),
      1
    );
    assert.isUndefined(
      DataReader.getLastConversationMessage(db, {
        conversationId: 'c1',
      })?.scheduledSendAt
    );
  });

  it('is excluded from addressable, sent-at, and tap-to-view lookups', () => {
    const sentAt = 1_700_000_000_000;

    insertMessage({
      id: 'scheduled',
      scheduledSendAt: sentAt + 60_000,
      sentAt,
      isViewOnce: true,
    });
    insertMessage({
      id: 'sent',
      scheduledSendAt: null,
      sentAt,
      isViewOnce: true,
    });

    assert.deepStrictEqual(
      DataReader.getMostRecentAddressableMessages(db, 'c1').map(m => m.id),
      ['sent']
    );
    assert.deepStrictEqual(
      DataReader.getMessagesBySentAt(db, sentAt).map(m => m.id),
      ['sent']
    );
    assert.deepStrictEqual(
      DataReader.getTapToViewMessagesNeedingErase(db, sentAt + 1).map(
        m => m.id
      ),
      ['sent']
    );
  });

  it('does not return scheduled view-once messages from tap-to-view age-out lookup', () => {
    insertMessage({
      id: 'scheduled',
      scheduledSendAt: Date.now() + 60_000,
      isViewOnce: true,
    });
    db.prepare('UPDATE messages SET received_at_ms = received_at;').run();

    assert.isUndefined(DataReader.getNextTapToViewMessageTimestampToAgeOut(db));

    insertMessage({ id: 'sent', scheduledSendAt: null, isViewOnce: true });
    db.prepare(
      "UPDATE messages SET received_at_ms = received_at WHERE id = 'sent';"
    ).run();

    assert.isNumber(DataReader.getNextTapToViewMessageTimestampToAgeOut(db));
  });
});
