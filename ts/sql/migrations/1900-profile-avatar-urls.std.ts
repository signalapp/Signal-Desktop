// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { LoggerType } from '../../types/Logging.std.ts';
import type { WritableDB } from '../Interface.std.ts';
import type { QueryFragment } from '../util.std.ts';
import { sql, sqlFragment } from '../util.std.ts';

function isAvatarPath(value: QueryFragment): QueryFragment {
  return sqlFragment`
    ${value} IS NOT NULL AND
    ${value} IS NOT '' AND
    NOT (${value} LIKE 'https://%' OR ${value} LIKE 'http://%')
  `;
}

function toAvatarUrl(cdn0Url: string, value: QueryFragment): QueryFragment {
  // `||` and `->>` have the same precedence
  return sqlFragment`${cdn0Url} || '/' || (${value})`;
}

/** Profile avatars used to be stored as paths on CDN0; store full URLs */
export default function updateToSchemaVersion1900(
  db: WritableDB,
  logger: LoggerType,
  _startingVersion: number,
  { cdn0Url }: Readonly<{ cdn0Url: string }>
): void {
  const itemValue = sqlFragment`json ->> '$.value'`;
  const [itemQuery, itemParams] = sql`
    UPDATE items
    SET json = json_set(json, '$.value', ${toAvatarUrl(cdn0Url, itemValue)})
    WHERE id = 'avatarUrl' AND ${isAvatarPath(itemValue)};
  `;
  db.prepare(itemQuery).run(itemParams);

  const profileAvatarUrl = sqlFragment`json ->> '$.profileAvatar.url'`;
  const [profileAvatarQuery, profileAvatarParams] = sql`
    UPDATE conversations
    SET json = json_set(
      json,
      '$.profileAvatar.url',
      ${toAvatarUrl(cdn0Url, profileAvatarUrl)}
    )
    WHERE type = 'private' AND ${isAvatarPath(profileAvatarUrl)};
  `;
  const profileAvatarChanges = db
    .prepare(profileAvatarQuery)
    .run(profileAvatarParams).changes;

  const remoteAvatarUrl = sqlFragment`json ->> '$.remoteAvatarUrl'`;
  const [remoteAvatarQuery, remoteAvatarParams] = sql`
    UPDATE conversations
    SET json = json_set(
      json,
      '$.remoteAvatarUrl',
      ${toAvatarUrl(cdn0Url, remoteAvatarUrl)}
    )
    WHERE type = 'private' AND ${isAvatarPath(remoteAvatarUrl)};
  `;
  const remoteAvatarChanges = db
    .prepare(remoteAvatarQuery)
    .run(remoteAvatarParams).changes;

  logger.info(
    `updated ${profileAvatarChanges} profile avatars and ` +
      `${remoteAvatarChanges} remote avatar URLs`
  );
}
