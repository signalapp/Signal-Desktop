// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
// oxlint-disable max-classes-per-file

import { Aci, Pni } from '@signalapp/libsignal-client';
import {
  type ProvisioningPublicKey,
  RecvProvisionCiphertextState,
} from '@signalapp/libsignal-client/dist/Provisioning.js';
import type { KeyPairType } from './Types.d.ts';
import { createKeyPair } from '../Curve.node.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { strictAssert } from '../util/assert.std.ts';
import { dropNull } from '../util/dropNull.std.ts';
import { normalizeAci } from '../util/normalizeAci.std.ts';
import {
  type AciString,
  type PniString,
  normalizePni,
  toTaggedPni,
  isUntaggedPniString,
  fromAciObject,
  fromPniObject,
} from '../types/ServiceId.std.ts';
import { isNotEmpty } from '../Bytes.std.ts';

export type ProvisionDecryptResult = Readonly<{
  aciKeyPair: KeyPairType;
  pniKeyPair?: KeyPairType;
  number?: string;
  aci: AciString;
  pni?: PniString;
  provisioningCode?: string;
  userAgent?: string;
  readReceipts?: boolean;
  profileKey?: Uint8Array<ArrayBuffer>;
  masterKey?: Uint8Array<ArrayBuffer>;
  accountEntropyPool: string | undefined;
  mediaRootBackupKey: Uint8Array<ArrayBuffer> | undefined;
  ephemeralBackupKey: Uint8Array<ArrayBuffer> | undefined;
  authCredentialSalt: Uint8Array<ArrayBuffer> | undefined;
}>;

class ProvisioningCipherInner {
  readonly #state = RecvProvisionCiphertextState.generate();
  readonly #publicKey = this.#state.publicKey;

  /**
   * Decrypts a serialized `ProvisionEnvelope` and parses the `ProvisionMessage` inside it.
   */
  decryptEnvelope(envelope: Uint8Array<ArrayBuffer>): ProvisionDecryptResult {
    const plaintext = this.#state.decryptEnvelope(envelope);
    const provisionMessage = Proto.ProvisionMessage.decode(plaintext);
    const aciPrivKey = provisionMessage.aciIdentityKeyPrivate;
    const pniPrivKey = provisionMessage.pniIdentityKeyPrivate;
    strictAssert(aciPrivKey, 'Missing aciKeyPrivate in ProvisionMessage');

    const aciKeyPair = createKeyPair(aciPrivKey);
    const pniKeyPair = pniPrivKey?.length
      ? createKeyPair(pniPrivKey)
      : undefined;

    const {
      aci: rawAci,
      pni: rawUntaggedPni,
      aciBinary,
      pniBinary,
    } = provisionMessage;

    let aci: AciString;
    if (isNotEmpty(aciBinary)) {
      aci = fromAciObject(Aci.fromUuidBytes(aciBinary));
    } else if (rawAci) {
      aci = normalizeAci(rawAci, 'provisionMessage.aci');
    } else {
      throw new Error('Missing aci in provisioning message');
    }

    let pni: PniString | undefined;
    if (isNotEmpty(pniBinary)) {
      pni = fromPniObject(Pni.fromUuidBytes(pniBinary));
    } else if (rawUntaggedPni) {
      strictAssert(
        isUntaggedPniString(rawUntaggedPni),
        'ProvisioningCipher: invalid untaggedPni'
      );

      pni = normalizePni(toTaggedPni(rawUntaggedPni), 'provisionMessage.pni');
    }

    if (pni == null) {
      strictAssert(pniKeyPair == null, 'pni keypair without pni');
    } else {
      strictAssert(pniKeyPair != null, 'pni without pni keypair');
    }

    return {
      aciKeyPair,
      pniKeyPair,
      number: dropNull(provisionMessage.number),
      aci,
      pni,
      provisioningCode: dropNull(provisionMessage.provisioningCode),
      userAgent: dropNull(provisionMessage.userAgent),
      readReceipts: provisionMessage.readReceipts ?? false,
      profileKey: isNotEmpty(provisionMessage.profileKey)
        ? provisionMessage.profileKey
        : undefined,
      masterKey: isNotEmpty(provisionMessage.masterKey)
        ? provisionMessage.masterKey
        : undefined,
      ephemeralBackupKey: isNotEmpty(provisionMessage.ephemeralBackupKey)
        ? provisionMessage.ephemeralBackupKey
        : undefined,
      authCredentialSalt: isNotEmpty(provisionMessage.authCredentialSalt)
        ? provisionMessage.authCredentialSalt
        : undefined,
      mediaRootBackupKey: isNotEmpty(provisionMessage.mediaRootBackupKey)
        ? provisionMessage.mediaRootBackupKey
        : undefined,
      accountEntropyPool: provisionMessage.accountEntropyPool || undefined,
    };
  }

  /**
   * The public key that goes in the provisioning QR code.
   */
  getPublicKey(): ProvisioningPublicKey {
    return this.#publicKey;
  }
}

export default class ProvisioningCipher {
  constructor() {
    const inner = new ProvisioningCipherInner();

    this.decryptEnvelope = inner.decryptEnvelope.bind(inner);
    this.getPublicKey = inner.getPublicKey.bind(inner);
  }

  decryptEnvelope: (
    envelope: Uint8Array<ArrayBuffer>
  ) => ProvisionDecryptResult;

  getPublicKey: () => ProvisioningPublicKey;
}
