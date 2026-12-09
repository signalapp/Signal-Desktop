// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import type { WritableDB } from '../../sql/Interface.std.ts';
import { TEST_CDN0_URL } from '../../sql/migrations/index.node.ts';
import {
  createDB,
  getTableData,
  insertData,
  updateToVersion,
} from './helpers.node.ts';

const PATH = 'profiles/abc';
const AVATAR_URL = `${TEST_CDN0_URL}/${PATH}`;
const OTHER_CDN_URL = `https://cdn3.example.org/${PATH}`;

describe('SQL/updateToSchemaVersion1900', () => {
  let db: WritableDB;

  beforeEach(() => {
    db = createDB();
    updateToVersion(db, 1890);
  });

  afterEach(() => {
    db.close();
  });

  function getJson(table: string, id: string): unknown {
    const row = getTableData(db, table).find(r => r.id === id);
    return row?.json;
  }

  it('expands our stored avatar path', () => {
    insertData(db, 'items', [
      { id: 'avatarUrl', json: { id: 'avatarUrl', value: PATH } },
    ]);
    updateToVersion(db, 1900);
    assert.deepEqual(getJson('items', 'avatarUrl'), {
      id: 'avatarUrl',
      value: AVATAR_URL,
    });
  });

  it("expands contacts' avatar paths and keeps full URLs", () => {
    insertData(db, 'conversations', [
      {
        id: 'path',
        type: 'private',
        json: {
          profileAvatar: { path: 'local/path', url: PATH },
          remoteAvatarUrl: PATH,
        },
      },
      {
        id: 'url',
        type: 'private',
        json: { profileAvatar: { url: OTHER_CDN_URL } },
      },
      {
        id: 'empty',
        type: 'private',
        json: { remoteAvatarUrl: '' },
      },
    ]);
    updateToVersion(db, 1900);

    assert.deepEqual(getJson('conversations', 'path'), {
      profileAvatar: { path: 'local/path', url: AVATAR_URL },
      remoteAvatarUrl: AVATAR_URL,
    });
    assert.deepEqual(getJson('conversations', 'url'), {
      profileAvatar: { url: OTHER_CDN_URL },
    });
    assert.deepEqual(getJson('conversations', 'empty'), {
      remoteAvatarUrl: '',
    });
  });

  it('leaves group avatars alone', () => {
    insertData(db, 'conversations', [
      {
        id: 'group',
        type: 'group',
        json: { remoteAvatarUrl: 'groups/abc' },
      },
    ]);
    updateToVersion(db, 1900);
    assert.deepEqual(getJson('conversations', 'group'), {
      remoteAvatarUrl: 'groups/abc',
    });
  });
});
