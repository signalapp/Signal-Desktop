// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { WritableDB } from '../Interface.std.ts';
import { sql } from '../util.std.ts';

export default function updateToSchemaVersion1910(db: WritableDB): void {
  const [query] = sql`
    CREATE TABLE profiles (
      conversationId TEXT NOT NULL
        REFERENCES conversations(id) ON DELETE CASCADE,
      etag BLOB,
      etagProfileKeyVersion TEXT,
      etagStateHash BLOB,

      PRIMARY KEY (conversationId)
    ) STRICT;
  `;

  db.exec(query);
}
