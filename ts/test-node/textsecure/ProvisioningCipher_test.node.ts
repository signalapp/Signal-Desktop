// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { ErrorCode, LibSignalErrorBase } from '@signalapp/libsignal-client';
import { encryptProvisionMessage } from '@signalapp/libsignal-client/dist/Provisioning.js';

import ProvisioningCipher from '../../textsecure/ProvisioningCipher.node.ts';
import { SignalService as Proto } from '../../protobuf/index.std.ts';
import { generateKeyPair } from '../../Curve.node.ts';
import { getRandomBytes } from '../../Crypto.node.ts';
import {
  generateAci,
  generatePni,
} from '../../test-helpers/serviceIdUtils.std.ts';
import { toAciObject, toPniObject } from '../../util/ServiceId.node.ts';
import {
  isUntaggedPniString,
  toTaggedPni,
  toUntaggedPni,
} from '../../types/ServiceId.std.ts';
import { strictAssert } from '../../util/assert.std.ts';

function buildProvisionMessage(
  overrides: Partial<Proto.ProvisionMessage> = {}
): Proto.ProvisionMessage {
  const aci = generateAci();
  const pni = generatePni();
  const aciIdentityKeyPair = generateKeyPair();
  const pniIdentityKeyPair = generateKeyPair();

  return {
    $unknown: [],
    aciIdentityKeyPublic: aciIdentityKeyPair.publicKey.serialize(),
    aciIdentityKeyPrivate: aciIdentityKeyPair.privateKey.serialize(),
    pniIdentityKeyPublic: pniIdentityKeyPair.publicKey.serialize(),
    pniIdentityKeyPrivate: pniIdentityKeyPair.privateKey.serialize(),
    aci,
    pni: toUntaggedPni(pni),
    number: '+16105550100',
    provisioningCode: 'provisioning-code',
    userAgent: 'OWD',
    profileKey: getRandomBytes(32),
    readReceipts: true,
    provisioningVersion: Proto.ProvisioningVersion.CURRENT,
    masterKey: getRandomBytes(32),
    ephemeralBackupKey: null,
    accountEntropyPool: 'a'.repeat(64),
    mediaRootBackupKey: null,
    aciBinary: toAciObject(aci).getRawUuidBytes(),
    pniBinary: toPniObject(pni).getRawUuidBytes(),
    authCredentialSalt: null,
    ...overrides,
  };
}

function provision(message: Proto.ProvisionMessage): {
  secondary: ProvisioningCipher;
  envelope: Uint8Array<ArrayBuffer>;
} {
  const secondary = new ProvisioningCipher();
  const envelope = encryptProvisionMessage(
    secondary.getPublicKey(),
    Proto.ProvisionMessage.encode(message)
  );

  return { secondary, envelope };
}

function flipBit(
  envelope: Uint8Array<ArrayBuffer>,
  index: number
): Uint8Array<ArrayBuffer> {
  const tampered = new Uint8Array(envelope);
  // oxlint-disable-next-line typescript/no-non-null-assertion operator-assignment no-bitwise
  tampered[index] = tampered[index]! ^ 0x01;
  return tampered;
}

function assertRejected(fn: () => unknown): void {
  try {
    fn();
  } catch (error) {
    assert.instanceOf(error, LibSignalErrorBase);
    assert.strictEqual(error.code, ErrorCode.InvalidProvisioningMessage);
    return;
  }
  assert.fail('expected an InvalidProvisioningMessage error');
}

describe('textsecure/ProvisioningCipher', () => {
  describe('roundtrips', () => {
    it('a message for an account with a phone number', () => {
      const message = buildProvisionMessage();
      const { secondary, envelope } = provision(message);

      const result = secondary.decryptEnvelope(envelope);

      assert.deepEqual(
        result.aciKeyPair.privateKey.serialize(),
        message.aciIdentityKeyPrivate
      );
      assert.deepEqual(
        result.aciKeyPair.publicKey.serialize(),
        message.aciIdentityKeyPublic
      );
      assert.deepEqual(
        result.pniKeyPair?.publicKey.serialize(),
        message.pniIdentityKeyPublic
      );
      assert.deepEqual(
        result.pniKeyPair?.privateKey.serialize(),
        message.pniIdentityKeyPrivate
      );

      assert.strictEqual(result.aci, message.aci);

      const taggedPni = isUntaggedPniString(message.pni)
        ? toTaggedPni(message.pni)
        : undefined;
      assert.strictEqual(result.pni, taggedPni);

      assert.strictEqual(result.number, message.number);
      assert.strictEqual(result.provisioningCode, message.provisioningCode);
      assert.strictEqual(result.userAgent, message.userAgent);
      assert.deepEqual(result.profileKey, message.profileKey);
      assert.strictEqual(result.readReceipts, message.readReceipts);
      assert.deepEqual(result.masterKey, message.masterKey);
      assert.strictEqual(result.accountEntropyPool, message.accountEntropyPool);

      assert.deepEqual(
        toAciObject(result.aci).getRawUuidBytes(),
        message.aciBinary
      );

      strictAssert(result.pni, 'PNI should be provided');
      assert.deepEqual(
        toPniObject(result.pni).getRawUuidBytes(),
        message.pniBinary
      );
      assert.isTrue(result.pni.startsWith('PNI:'));
    });

    it('a message for an account without a phone number', () => {
      const authCredentialSalt = getRandomBytes(16);
      const message = buildProvisionMessage({
        number: null,
        pni: null,
        pniBinary: null,
        pniIdentityKeyPublic: null,
        pniIdentityKeyPrivate: null,
        authCredentialSalt,
      });

      const { secondary, envelope } = provision(message);
      const result = secondary.decryptEnvelope(envelope);

      assert.isUndefined(result.number);
      assert.isUndefined(result.pni);
      assert.isUndefined(result.pniKeyPair);
      assert.deepEqual(result.authCredentialSalt, authCredentialSalt);
    });

    it('backups data for link-and-sync', () => {
      const ephemeralBackupKey = getRandomBytes(32);
      const mediaRootBackupKey = getRandomBytes(32);
      const message = buildProvisionMessage({
        ephemeralBackupKey,
        mediaRootBackupKey,
      });

      const { secondary, envelope } = provision(message);
      const result = secondary.decryptEnvelope(envelope);

      assert.deepEqual(result.ephemeralBackupKey, ephemeralBackupKey);
      assert.deepEqual(result.mediaRootBackupKey, mediaRootBackupKey);
    });

    it('and leaves backups data undefined when not transferring', () => {
      const message = buildProvisionMessage({
        ephemeralBackupKey: null,
        mediaRootBackupKey: null,
      });

      const { secondary, envelope } = provision(message);
      const result = secondary.decryptEnvelope(envelope);

      assert.isUndefined(result.ephemeralBackupKey);
      assert.isUndefined(result.mediaRootBackupKey);
    });

    it('a legacy untagged pni string', () => {
      const pni = generatePni();
      const message = buildProvisionMessage({
        pni: toUntaggedPni(pni),
        pniBinary: null,
      });

      const { secondary, envelope } = provision(message);
      const result = secondary.decryptEnvelope(envelope);

      assert.strictEqual(result.pni, pni);
    });
  });

  describe('rejects', () => {
    it('a tampered envelope', () => {
      const { secondary, envelope } = provision(buildProvisionMessage());

      assertRejected(() => secondary.decryptEnvelope(flipBit(envelope, 0)));
      assertRejected(() =>
        secondary.decryptEnvelope(
          flipBit(envelope, Math.floor(envelope.byteLength / 2))
        )
      );
      assertRejected(() =>
        secondary.decryptEnvelope(flipBit(envelope, envelope.byteLength - 1))
      );
    });

    it('a truncated envelope', () => {
      const { secondary, envelope } = provision(buildProvisionMessage());

      assertRejected(() =>
        secondary.decryptEnvelope(envelope.subarray(0, envelope.byteLength - 1))
      );
    });

    it('an envelope sealed to a different device', () => {
      const { envelope } = provision(buildProvisionMessage());
      const secondary = new ProvisioningCipher();

      assertRejected(() => secondary.decryptEnvelope(envelope));
    });

    it('bytes that are not an envelope', () => {
      const secondary = new ProvisioningCipher();

      assertRejected(() => secondary.decryptEnvelope(new Uint8Array(64)));
    });
  });
});
