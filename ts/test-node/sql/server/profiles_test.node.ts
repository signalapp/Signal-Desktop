// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { cwd } from 'node:process';

import type { WritableDB } from '../../../sql/Interface.std.ts';
import { setupTests } from '../../../sql/Server.node.ts';
import type { ProfileEtagType } from '../../../sql/server/profiles.std.ts';
import {
  getProfileEtag,
  setProfileEtag,
} from '../../../sql/server/profiles.std.ts';
import { createDB, insertData } from '../helpers.node.ts';

const PROFILE_ETAG: ProfileEtagType = {
  // SQLite returns blobs as Buffers
  etag: Buffer.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
  profileKeyVersion: 'version-1',
  stateHash: Buffer.from([1]),
};

describe('sql/server/profiles', () => {
  let db: WritableDB;

  beforeEach(() => {
    db = createDB();
    setupTests(db, { userDataPath: cwd() });
    db.pragma('foreign_keys = ON');
    insertData(db, 'conversations', [{ id: 'c1' }]);
  });

  afterEach(() => {
    db.close();
  });

  it('stores, replaces and clears an etag', () => {
    setProfileEtag(db, 'c1', PROFILE_ETAG);
    assert.deepEqual(getProfileEtag(db, 'c1'), PROFILE_ETAG);

    const replacement = { ...PROFILE_ETAG, stateHash: Buffer.from([2]) };
    setProfileEtag(db, 'c1', replacement);
    assert.deepEqual(getProfileEtag(db, 'c1'), replacement);

    setProfileEtag(db, 'c1', null);
    assert.equal(getProfileEtag(db, 'c1'), null);
  });

  it('skips conversations that no longer exist', () => {
    setProfileEtag(db, 'missing', PROFILE_ETAG);
    assert.equal(getProfileEtag(db, 'missing'), null);
  });

  it('drops the etag with its conversation', () => {
    setProfileEtag(db, 'c1', PROFILE_ETAG);
    db.exec(`DELETE FROM conversations WHERE id = 'c1'`);
    insertData(db, 'conversations', [{ id: 'c1' }]);
    assert.equal(getProfileEtag(db, 'c1'), null);
  });
});
