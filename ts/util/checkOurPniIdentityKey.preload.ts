// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from '../logging/log.std.ts';
import { constantTimeEqual } from '../Crypto.node.ts';
import { signalProtocolStore } from '../SignalProtocolStore.preload.ts';
import { whoami, getKeysForServiceId } from '../textsecure/WebAPI.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { toTaggedPni } from '../types/ServiceId.std.ts';

const log = createLogger('checkOurPniIdentityKey');

export async function checkOurPniIdentityKey(): Promise<void> {
  const ourPni = itemStorage.user.getOptionalPni();
  if (ourPni == null) {
    return;
  }

  const { pni: remotePni } = await whoami();
  if (remotePni == null) {
    log.warn(`remote pni absent, local is ${ourPni}`);
    window.Whisper.events.emit('unlinkAndDisconnect');
    return;
  }

  if (toTaggedPni(remotePni) !== ourPni) {
    log.warn(`remote pni mismatch, ${remotePni} != ${ourPni}`);
    window.Whisper.events.emit('unlinkAndDisconnect');
    return;
  }

  const localKeyPair = signalProtocolStore.getIdentityKeyPair(ourPni);
  if (!localKeyPair) {
    log.warn(`no local key pair for ${ourPni}, unlinking`);
    window.Whisper.events.emit('unlinkAndDisconnect');
    return;
  }

  const { identityKey: remoteKey } = await getKeysForServiceId(ourPni);
  if (!constantTimeEqual(localKeyPair.publicKey.serialize(), remoteKey)) {
    log.warn(`local/remote key mismatch for ${ourPni}, unlinking`);
    window.Whisper.events.emit('unlinkAndDisconnect');
  }
}
