// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { PublicKey } from '@signalapp/libsignal-client';
import { createLogger } from '../logging/log.std.ts';
import { updateIdentityKey } from '../services/profiles.preload.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';
import { signalProtocolStore } from '../SignalProtocolStore.preload.ts';
import { checkIdentityKeys } from '../textsecure/WebAPI.preload.ts';
import type { CheckIdentityKeysEntryType } from '../textsecure/WebAPI.preload.ts';

const log = createLogger('verifyStoryListMembers');

/** Saves the server's identity key for each member whose key has changed */
export async function verifyStoryListMembers(
  serviceIds: ReadonlyArray<ServiceIdString>
): Promise<void> {
  const entries: Array<CheckIdentityKeysEntryType> = [];
  await Promise.all(
    serviceIds.map(async serviceId => {
      const identityKey = await signalProtocolStore.loadIdentityKey(serviceId);
      if (identityKey == null) {
        log.warn('no identity key found for serviceId=', serviceId);
        return;
      }
      entries.push({
        target: serviceId,
        identityKey: PublicKey.deserialize(identityKey),
      });
    })
  );

  if (entries.length === 0) {
    return;
  }

  const results = await checkIdentityKeys(entries);

  await Promise.all(
    results.map(async result => {
      const { target, newKey } = result;
      if (newKey == null) {
        return;
      }
      if (newKey === 'notFound') {
        log.warn('account not found for serviceId=', target);
        return;
      }
      await updateIdentityKey(newKey.serialize(), target);
    })
  );
}
