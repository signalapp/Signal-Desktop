// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from '../logging/log.std.ts';
import { constantTimeEqual } from '../Crypto.node.ts';
import { signalProtocolStore } from '../SignalProtocolStore.preload.ts';
import {
  getAccountIdentity,
  getKeysForServiceId,
  requestUnlink,
} from '../textsecure/WebAPI.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { fromPniObject } from '../types/ServiceId.std.ts';

const log = createLogger('checkOurPniIdentityKey');

export async function checkOurPniIdentityKey(): Promise<void> {
  const ourPni = itemStorage.user.getOptionalPni();
  if (ourPni == null) {
    return;
  }

  const accountIdentity = await getAccountIdentity();
  if (accountIdentity.pni == null) {
    log.warn(`remote pni absent, local is ${ourPni}`);
    requestUnlink();
    return;
  }

  const remotePni = fromPniObject(accountIdentity.pni);
  if (remotePni !== ourPni) {
    log.warn(`remote pni mismatch, ${remotePni} != ${ourPni}`);
    requestUnlink();
    return;
  }

  const localKeyPair = signalProtocolStore.getIdentityKeyPair(ourPni);
  if (!localKeyPair) {
    log.warn(`no local key pair for ${ourPni}, unlinking`);
    requestUnlink();
    return;
  }

  const { identityKey: remoteKey } = await getKeysForServiceId(ourPni);
  const localKey = localKeyPair.publicKey;
  if (!constantTimeEqual(localKey.serialize(), remoteKey.serialize())) {
    log.warn(`local/remote key mismatch for ${ourPni}, unlinking`);
    requestUnlink();
  }
}
