// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { WritableDB } from '../Interface.std.ts';
import { sql } from '../util.std.ts';

// A scheduled message is a normal row with `scheduled_send_at` set. It only
// becomes visible in search and mention results once it is sent, at which
// point the column is set back to NULL and the update triggers index it.
//
// `createMessagesOnInsertTrigger` and `selectMentionsFromMessages` must be kept
// in sync with `enableMessageInsertTriggersAndBackfill` and the mention query
// in `ts/sql/Server.node.ts`, which recreate these triggers outside of
// migrations.
export const createMessagesOnInsertTrigger = sql`
  CREATE TRIGGER messages_on_insert AFTER INSERT ON messages
    WHEN new.isSearchable IS 1 AND new.scheduled_send_at IS NULL
    BEGIN
      INSERT INTO messages_fts
      (rowid, body)
      VALUES
      (new.rowid, new.searchableText);
    END;
`[0];

const createMessagesOnUpdateTrigger = sql`
  CREATE TRIGGER messages_on_update AFTER UPDATE ON messages
    WHEN
      new.isSearchable IS 1 AND
      new.scheduled_send_at IS NULL AND (
        old.searchableText IS NOT new.searchableText OR
        (old.scheduled_send_at IS NOT NULL AND new.scheduled_send_at IS NULL)
      )
    BEGIN
      DELETE FROM messages_fts WHERE rowid = new.rowid;
      INSERT INTO messages_fts
      (rowid, body)
      VALUES
      (new.rowid, new.searchableText);
    END;
`[0];

const selectMentionsFromMessages = `
  SELECT messages.id, bodyRanges.value ->> 'mentionAci' as mentionAci,
    bodyRanges.value ->> 'start' as start,
    bodyRanges.value ->> 'length' as length
  FROM messages, json_each(messages.json ->> 'bodyRanges') as bodyRanges
  WHERE bodyRanges.value ->> 'mentionAci' IS NOT NULL
    AND messages.scheduled_send_at IS NULL
`;

export default function updateToSchemaVersion1920(db: WritableDB): void {
  db.exec(`
    ALTER TABLE messages
    ADD COLUMN scheduled_send_at INTEGER DEFAULT NULL;

    CREATE INDEX messages_scheduled_send_at
    ON messages (scheduled_send_at)
    WHERE scheduled_send_at IS NOT NULL;

    CREATE INDEX messages_conversation_scheduled_send_at
    ON messages (conversationId, scheduled_send_at)
    WHERE scheduled_send_at IS NOT NULL;
  `);

  db.exec('DROP TRIGGER IF EXISTS messages_on_insert;');
  db.exec(createMessagesOnInsertTrigger);

  db.exec('DROP TRIGGER IF EXISTS messages_on_update;');
  db.exec(createMessagesOnUpdateTrigger);

  db.exec('DROP TRIGGER IF EXISTS messages_on_insert_insert_mentions;');
  db.exec(`
    CREATE TRIGGER messages_on_insert_insert_mentions AFTER INSERT ON messages
    BEGIN
      INSERT INTO mentions (messageId, mentionAci, start, length)
      ${selectMentionsFromMessages}
      AND messages.id = new.id;
    END;
  `);

  db.exec('DROP TRIGGER IF EXISTS messages_on_update_update_mentions;');
  db.exec(`
    CREATE TRIGGER messages_on_update_update_mentions AFTER UPDATE ON messages
    BEGIN
      DELETE FROM mentions WHERE messageId = new.id;
      INSERT INTO mentions (messageId, mentionAci, start, length)
      ${selectMentionsFromMessages}
      AND messages.id = new.id;
    END;
  `);
}
