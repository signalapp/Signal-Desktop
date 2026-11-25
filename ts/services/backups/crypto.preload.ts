// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import memoizee from 'memoizee';
import type { PrivateKey } from '@signalapp/libsignal-client';
import {
  AccountEntropyPool,
  BackupKey,
} from '@signalapp/libsignal-client/dist/AccountKeys.js';
import { MessageBackupKey } from '@signalapp/libsignal-client/dist/MessageBackup.js';

import { strictAssert } from '../../util/assert.std.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import { toAciObject } from '../../util/ServiceId.node.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { sha256 } from '../../Crypto.node.ts';
import * as Bytes from '../../Bytes.std.ts';

const getMemoizedBackupKey = memoizee((accountEntropyPool: string) => {
  return AccountEntropyPool.deriveBackupKey(accountEntropyPool);
});

export function getBackupKey(): BackupKey {
  const accountEntropyPool = itemStorage.get('accountEntropyPool');
  strictAssert(accountEntropyPool, 'Account Entropy Pool not available');

  return getMemoizedBackupKey(accountEntropyPool);
}

export function getBackupKeyHash(backupKey: string): string {
  return Bytes.toBase64(sha256(Bytes.fromString(backupKey)));
}

export function getBackupMediaRootKey(): BackupKey {
  const rootKey = itemStorage.get('backupMediaRootKey');
  strictAssert(rootKey, 'Media root key not available');

  return new BackupKey(rootKey);
}

const getMemoizedBackupSignatureKey = memoizee(
  (backupKey: BackupKey, aci: AciString) => {
    return backupKey.deriveEcKey(toAciObject(aci));
  }
);

export function getBackupSignatureKey(): PrivateKey {
  const backupKey = getBackupKey();
  const aci = itemStorage.user.getCheckedAci();
  return getMemoizedBackupSignatureKey(backupKey, aci);
}

const getMemoizedBackupMediaSignatureKey = memoizee(
  (rootKey: BackupKey, aci: AciString) => {
    return rootKey.deriveEcKey(toAciObject(aci));
  }
);

export function getBackupMediaSignatureKey(): PrivateKey {
  const rootKey = getBackupMediaRootKey();
  const aci = itemStorage.user.getCheckedAci();
  return getMemoizedBackupMediaSignatureKey(rootKey, aci);
}

export function getMessageBackupKey(
  backupKey: BackupKey,
  aci: AciString
): MessageBackupKey {
  return new MessageBackupKey({
    backupKey,
    backupId: backupKey.deriveBackupId(toAciObject(aci)),
  });
}

export type BackupMediaKeyMaterialType = Readonly<{
  macKey: Uint8Array<ArrayBuffer>;
  aesKey: Uint8Array<ArrayBuffer>;
}>;

const BACKUP_MEDIA_AES_KEY_LEN = 32;
const BACKUP_MEDIA_MAC_KEY_LEN = 32;

// Combined HMAC + AES key
export function deriveBackupMediaEncryptionKey(
  mediaRootKey: BackupKey,
  mediaId: Uint8Array<ArrayBuffer>
): Uint8Array<ArrayBuffer> {
  if (!mediaId.length) {
    throw new Error('deriveBackupMediaEncryptionKey: mediaId missing');
  }

  return mediaRootKey.deriveMediaEncryptionKey(mediaId);
}

export function deriveBackupMediaKeyMaterial(
  mediaRootKey: BackupKey,
  mediaId: Uint8Array<ArrayBuffer>
): BackupMediaKeyMaterialType {
  const material = deriveBackupMediaEncryptionKey(mediaRootKey, mediaId);

  return {
    macKey: material.subarray(0, BACKUP_MEDIA_MAC_KEY_LEN),
    aesKey: material.subarray(
      BACKUP_MEDIA_MAC_KEY_LEN,
      BACKUP_MEDIA_MAC_KEY_LEN + BACKUP_MEDIA_AES_KEY_LEN
    ),
  };
}

export function deriveBackupThumbnailTransitKeyMaterial(
  mediaRootKey: BackupKey,
  mediaId: Uint8Array<ArrayBuffer>
): BackupMediaKeyMaterialType {
  if (!mediaId.length) {
    throw new Error('deriveBackupThumbnailTransitKeyMaterial: mediaId missing');
  }

  const material = mediaRootKey.deriveThumbnailTransitEncryptionKey(mediaId);

  return {
    macKey: material.subarray(0, BACKUP_MEDIA_MAC_KEY_LEN),
    aesKey: material.subarray(
      BACKUP_MEDIA_MAC_KEY_LEN,
      BACKUP_MEDIA_MAC_KEY_LEN + BACKUP_MEDIA_AES_KEY_LEN
    ),
  };
}

export function getBackupId(): Uint8Array<ArrayBuffer> {
  const aci = itemStorage.user.getCheckedAci();
  return getBackupKey().deriveBackupId(toAciObject(aci));
}

export function getLocalBackupMetadataKey(): Uint8Array<ArrayBuffer> {
  return getBackupKey().deriveLocalBackupMetadataKey();
}
