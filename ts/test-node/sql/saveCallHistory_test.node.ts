// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { cwd } from 'node:process';
import { assert } from 'chai';

import type { WritableDB } from '../../sql/Interface.std.ts';
import { _saveCallHistory, setupTests } from '../../sql/Server.node.ts';
import {
  CallDirection,
  CallMode,
  CallType,
  DirectCallStatus,
  GroupCallStatus,
} from '../../types/CallDisposition.std.ts';
import type { CallHistoryDetails } from '../../types/CallDisposition.std.ts';
import { createDB, getTableData } from './helpers.node.ts';

describe('SQL/saveCallHistory', () => {
  let db: WritableDB;

  const groupCall: CallHistoryDetails = {
    callId: '1234605616436508552',
    peerId: 'group-a',
    ringerId: null,
    startedById: 'starter',
    mode: CallMode.Group,
    type: CallType.Group,
    direction: CallDirection.Incoming,
    status: GroupCallStatus.GenericGroupCall,
    timestamp: 1000,
    endedTimestamp: null,
  };

  beforeEach(() => {
    db = createDB();
    setupTests(db, { userDataPath: cwd() });
  });

  afterEach(() => {
    db.close();
  });

  it('updates call history of the same peer', () => {
    assert.isTrue(_saveCallHistory(db, groupCall));
    assert.isTrue(
      _saveCallHistory(db, { ...groupCall, status: GroupCallStatus.Joined })
    );

    const rows = getTableData(db, 'callsHistory');
    assert.lengthOf(rows, 1);
    assert.strictEqual(rows[0]?.status, GroupCallStatus.Joined);
  });

  it('keeps call history of another peer with the same callId', () => {
    assert.isTrue(_saveCallHistory(db, groupCall));
    assert.isFalse(
      _saveCallHistory(db, {
        ...groupCall,
        peerId: 'contact-b',
        mode: CallMode.Direct,
        type: CallType.Audio,
        status: DirectCallStatus.Missed,
      })
    );

    const rows = getTableData(db, 'callsHistory');
    assert.lengthOf(rows, 1);
    assert.strictEqual(rows[0]?.peerId, 'group-a');
    assert.strictEqual(rows[0]?.status, GroupCallStatus.GenericGroupCall);
  });
});
