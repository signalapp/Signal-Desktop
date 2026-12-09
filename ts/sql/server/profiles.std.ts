// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReadableDB, WritableDB } from '../Interface.std.ts';
import { sql } from '../util.std.ts';

/** The etag of a contact's last fetched v2 profile, and what it was fetched under */
export type ProfileEtagType = Readonly<{
  etag: Uint8Array<ArrayBuffer>;
  profileKeyVersion: string;
  stateHash: Uint8Array<ArrayBuffer>;
}>;

type ProfileEtagRow = Readonly<{
  etag: Uint8Array<ArrayBuffer> | null;
  etagProfileKeyVersion: string | null;
  etagStateHash: Uint8Array<ArrayBuffer> | null;
}>;

export function getProfileEtag(
  db: ReadableDB,
  conversationId: string
): ProfileEtagType | null {
  const [query, params] = sql`
    SELECT etag, etagProfileKeyVersion, etagStateHash FROM profiles
    WHERE conversationId = ${conversationId};
  `;
  const row = db.prepare(query).get<ProfileEtagRow>(params);
  if (
    row?.etag == null ||
    row.etagProfileKeyVersion == null ||
    row.etagStateHash == null
  ) {
    return null;
  }
  return {
    etag: row.etag,
    profileKeyVersion: row.etagProfileKeyVersion,
    stateHash: row.etagStateHash,
  };
}

/** Does nothing if the conversation no longer exists */
export function setProfileEtag(
  db: WritableDB,
  conversationId: string,
  profileEtag: ProfileEtagType | null
): void {
  const [query, params] = sql`
    INSERT INTO profiles (
      conversationId,
      etag,
      etagProfileKeyVersion,
      etagStateHash
    )
    SELECT
      ${conversationId},
      ${profileEtag?.etag ?? null},
      ${profileEtag?.profileKeyVersion ?? null},
      ${profileEtag?.stateHash ?? null}
    WHERE EXISTS (SELECT 1 FROM conversations WHERE id = ${conversationId})
    ON CONFLICT (conversationId) DO UPDATE SET
      etag = excluded.etag,
      etagProfileKeyVersion = excluded.etagProfileKeyVersion,
      etagStateHash = excluded.etagStateHash;
  `;
  db.prepare(query).run(params);
}
