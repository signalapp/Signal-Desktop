// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import {
  _decryptGroupChange,
  _decryptGroupState,
  deriveGroupFields,
} from '../../groups.preload.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import * as Bytes from '../../Bytes.std.ts';
import { getRandomBytes } from '../../Crypto.node.ts';
import {
  encryptServiceId,
  getClientZkGroupCipher,
} from '../../util/zkgroup.node.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

import type { ServiceIdString } from '../../types/ServiceId.std.ts';

const AccessRequired = Proto.AccessControl.AccessRequired;

function makeSecretParams(): string {
  const { secretParams } = deriveGroupFields(getRandomBytes(32));
  return Bytes.toBase64(secretParams);
}

function encryptFor(
  secretParams: string,
  serviceId: ServiceIdString
): Uint8Array<ArrayBuffer> {
  const clientZkGroupCipher = getClientZkGroupCipher(secretParams);
  return encryptServiceId(clientZkGroupCipher, serviceId);
}

describe('group decrypt banned members', () => {
  const secretParams = makeSecretParams();
  const otherSecretParams = makeSecretParams();

  const bannedAci = generateAci();
  const goodBannedUserId = encryptFor(secretParams, bannedAci);
  const otherGroupBannedUserId = encryptFor(otherSecretParams, generateAci());
  const zeroBannedUserId = new Uint8Array(65);

  it('drops undecryptable membersBanned in group state', () => {
    const state = _decryptGroupState(
      {
        publicKey: null,
        title: null,
        description: null,
        avatarUrl: null,
        disappearingMessagesTimer: null,
        accessControl: {
          attributes: AccessRequired.MEMBER,
          members: AccessRequired.MEMBER,
          addFromInviteLink: AccessRequired.UNSATISFIABLE,
          memberLabel: AccessRequired.MEMBER,
        },
        version: 5,
        members: null,
        membersPendingProfileKey: null,
        membersPendingAdminApproval: null,
        inviteLinkPassword: null,
        announcementsOnly: null,
        membersBanned: [
          { userId: otherGroupBannedUserId, timestamp: 1n },
          { userId: zeroBannedUserId, timestamp: 2n },
          { userId: goodBannedUserId, timestamp: 3n },
        ],
        terminated: null,
      },
      secretParams,
      'test'
    );

    assert.strictEqual(state.version, 5);
    assert.deepStrictEqual(state.membersBanned, [
      { serviceId: bannedAci, timestamp: 3 },
    ]);
  });

  it('drops undecryptable addMembersBanned and deleteMembersBanned', () => {
    const sourceAci = generateAci();
    const deletedAci = generateAci();

    const change = _decryptGroupChange(
      {
        ...Proto.GroupChange.Actions.decode(new Uint8Array(0)),
        sourceUserId: encryptFor(secretParams, sourceAci),
        version: 6,
        addMembersBanned: [
          {
            $unknown: [],
            added: {
              $unknown: [],
              userId: otherGroupBannedUserId,
              timestamp: 1n,
            },
          },
          {
            $unknown: [],
            added: { $unknown: [], userId: zeroBannedUserId, timestamp: 2n },
          },
          {
            $unknown: [],
            added: { $unknown: [], userId: goodBannedUserId, timestamp: 3n },
          },
        ],
        deleteMembersBanned: [
          { $unknown: [], deletedUserId: otherGroupBannedUserId },
          { $unknown: [], deletedUserId: zeroBannedUserId },
          {
            $unknown: [],
            deletedUserId: encryptFor(secretParams, deletedAci),
          },
        ],
      },
      secretParams,
      'test'
    );

    assert.strictEqual(change.version, 6);
    assert.strictEqual(change.sourceServiceId, sourceAci);
    assert.deepStrictEqual(change.addMembersBanned, [
      { serviceId: bannedAci, timestamp: 3 },
    ]);
    assert.deepStrictEqual(change.deleteMembersBanned, [deletedAci]);
  });
});
