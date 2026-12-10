// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'assert';
import { Buffer } from 'buffer';
import crypto from 'crypto';
import { RequestHandler } from 'micro';
import { PublicKey, KEMPublicKey } from '@signalapp/libsignal-client';
import { DeviceId, ServiceIdKind } from '../../types';
import { org } from '../../../protos/compiled';
import { Server } from '../base';
import { fromServiceIdentifier, toServiceIdKind } from './utils/serviceId';
import {
  grpcRoute,
  grpcStreamRoute,
  authenticatedGrpcRoute,
} from './utils/route';

type DevicePreKeyBundleParams = org.signal.chat.keys.DevicePreKeyBundle.Params;

/**
 * Routes for [keys.proto](../../../protos/server/org/signal/chat/keys.proto).
 * Keep routes in the same order as they are declared in the proto file.
 */
export function createKeysRoutes(
  server: Server,
): ReadonlyArray<RequestHandler> {
  const onGetPreKeyCount = authenticatedGrpcRoute(
    server,
    'org.signal.chat.keys.Keys/GetPreKeyCount',
    async (_body, device) => {
      return {
        aciEcPreKeyCount: await device.getPreKeyCount(ServiceIdKind.ACI),
        aciKemPreKeyCount: await device.getKyberPreKeyCount(ServiceIdKind.ACI),
        pniEcPreKeyCount: await device.getPreKeyCount(ServiceIdKind.PNI),
        pniKemPreKeyCount: await device.getKyberPreKeyCount(ServiceIdKind.PNI),
      };
    },
  );

  async function getPreKeys(
    request: org.signal.chat.keys.GetPreKeysRequest,
  ): Promise<org.signal.chat.keys.GetPreKeysResponse.Params> {
    const serviceId = fromServiceIdentifier(request.targetIdentifier);

    const allDevices = await server.getAllDevicesByServiceId(serviceId);
    const matchingDevices = allDevices.filter((device) => {
      return request.deviceId == null || device.deviceId === request.deviceId;
    });

    const [primary] = matchingDevices;
    if (primary == null) {
      return { response: { targetNotFound: {} } };
    }

    const serviceIdKind = primary.getServiceIdKind(serviceId);
    const identityKey = await primary.getIdentityKey(serviceIdKind);

    const devicePreKeys = new Map<DeviceId, DevicePreKeyBundleParams>();

    await Promise.all(
      matchingDevices.map(async (device) => {
        const { signedPreKey, preKey, pqPreKey } =
          await device.popSingleUseKey(serviceIdKind);

        const bundle: DevicePreKeyBundleParams = {
          ecSignedPreKey: {
            keyId: signedPreKey.keyId,
            publicKey: signedPreKey.publicKey.serialize(),
            signature: signedPreKey.signature,
          },
          ecOneTimePreKey: preKey
            ? {
                keyId: preKey.keyId,
                publicKey: preKey.publicKey.serialize(),
              }
            : null,
          kemPreKey: {
            keyId: pqPreKey.keyId,
            publicKey: pqPreKey.publicKey.serialize(),
            signature: pqPreKey.signature,
          },
          registrationId: device.getCheckedRegistrationId(serviceIdKind),
        };

        devicePreKeys.set(device.deviceId, bundle);
      }),
    );

    return {
      response: {
        preKeys: {
          identityKey: identityKey.serialize(),
          devicePreKeys,
          unrestrictedUnidentifiedAccess: false,
          unidentifiedAccessKeyFingerprint: null,
        },
      },
    };
  }

  const onGetPreKeys = authenticatedGrpcRoute(
    server,
    'org.signal.chat.keys.Keys/GetPreKeys',
    async (request) => {
      return getPreKeys(request);
    },
  );

  const onSetOneTimeEcPreKeys = authenticatedGrpcRoute(
    server,
    'org.signal.chat.keys.Keys/SetOneTimeEcPreKeys',
    async ({ identityType, preKeys }, device) => {
      await server.updateDeviceKeys(device, toServiceIdKind(identityType), {
        preKeys: preKeys.map(({ keyId, publicKey }) => ({
          keyId,
          publicKey: PublicKey.deserialize(publicKey),
        })),
      });
      return {};
    },
  );

  const onSetOneTimeKemSignedPreKeys = authenticatedGrpcRoute(
    server,
    'org.signal.chat.keys.Keys/SetOneTimeKemSignedPreKeys',
    async ({ identityType, preKeys }, device) => {
      await server.updateDeviceKeys(device, toServiceIdKind(identityType), {
        kyberPreKeys: preKeys.map(({ keyId, publicKey, signature }) => ({
          keyId,
          publicKey: KEMPublicKey.deserialize(publicKey),
          signature: Buffer.from(signature),
        })),
      });
      return {};
    },
  );

  const onSetEcSignedPreKey = authenticatedGrpcRoute(
    server,
    'org.signal.chat.keys.Keys/SetEcSignedPreKey',
    async ({ identityType, signedPreKey }, device) => {
      assert(signedPreKey != null, 'Missing signedPreKey');
      await server.updateDeviceKeys(device, toServiceIdKind(identityType), {
        signedPreKey: {
          keyId: signedPreKey.keyId,
          publicKey: PublicKey.deserialize(signedPreKey.publicKey),
          signature: Buffer.from(signedPreKey.signature),
        },
      });
      return {};
    },
  );

  const onSetKemLastResortPreKey = authenticatedGrpcRoute(
    server,
    'org.signal.chat.keys.Keys/SetKemLastResortPreKey',
    async ({ identityType, signedPreKey }, device) => {
      assert(signedPreKey != null, 'Missing signedPreKey');
      await server.updateDeviceKeys(device, toServiceIdKind(identityType), {
        lastResortKey: {
          keyId: signedPreKey.keyId,
          publicKey: KEMPublicKey.deserialize(signedPreKey.publicKey),
          signature: Buffer.from(signedPreKey.signature),
        },
      });
      return {};
    },
  );

  const onGetPreKeysAnonymous = grpcRoute(
    server,
    'org.signal.chat.keys.KeysAnonymous/GetPreKeys',
    async ({ request }) => {
      assert(request != null, 'Missing request');
      // TODO: Check the unidentified access key or group send token
      return getPreKeys(request);
    },
  );

  const onCheckIdentityKeys = grpcStreamRoute(
    server,
    'org.signal.chat.keys.KeysAnonymous/CheckIdentityKeys',
    async function* (requests) {
      for (const request of requests) {
        const serviceId = fromServiceIdentifier(request.targetIdentifier);
        const target = await server.getDeviceByServiceId(serviceId);
        if (target == null || server.isUnregistered(serviceId)) {
          yield { response: { targetNotFound: {} } };
          continue;
        }

        const identityKey = await target.getIdentityKey(
          target.getServiceIdKind(serviceId),
        );
        const serializedKey = identityKey.serialize();
        const fingerprint = crypto
          .createHash('sha256')
          .update(serializedKey)
          .digest()
          .subarray(0, 4);
        if (fingerprint.equals(request.fingerprint)) {
          yield { response: { matched: {} } };
          continue;
        }
        yield { response: { identityKey: serializedKey } };
      }
    },
  );

  return [
    onGetPreKeyCount,
    onGetPreKeys,
    onSetOneTimeEcPreKeys,
    onSetOneTimeKemSignedPreKeys,
    onSetEcSignedPreKey,
    onSetKemLastResortPreKey,
    onGetPreKeysAnonymous,
    onCheckIdentityKeys,
  ];
}
