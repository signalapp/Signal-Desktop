// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'assert';
import { Buffer } from 'buffer';
import crypto from 'crypto';
import { RequestHandler } from 'micro';
import {
  ProfileKeyCommitment,
  ProfileKeyCredentialRequest,
} from '@signalapp/libsignal-client/zkgroup';
import * as Protos from '../../../protos/compiled';
import { generateAccessKeyVerifier } from '../../crypto';
import type { Device } from '../../data/device';
import { isValidAccessKey, unreachable } from '../../util';
import { Server } from '../base';
import { GRPC_STATUS_INVALID_ARGUMENT, GrpcStatusError } from './utils/errors';
import { authenticatedGrpcRoute, grpcRoute } from './utils/route';
import { fromServiceIdentifier } from './utils/serviceId';

import AvatarChange = Protos.org.signal.chat.profile.SetProfileV1Request.AvatarChange;
import CredentialType = Protos.org.signal.chat.profile.CredentialType;

type ProfileLookup =
  | Readonly<{
      type: 'profile';
      result: Protos.org.signal.chat.profile.ProfileResult.Params;
    }>
  | Readonly<{
      type: 'legacyProfile';
      result: Protos.org.signal.chat.profile.LegacyProfileResult.Params;
    }>;

function isAvatarChange(value: number): value is AvatarChange {
  return (
    value === AvatarChange.AVATAR_CHANGE_UNCHANGED ||
    value === AvatarChange.AVATAR_CHANGE_CLEAR ||
    value === AvatarChange.AVATAR_CHANGE_UPDATE
  );
}

function toOptionalBuffer(bytes: Uint8Array): Buffer<ArrayBuffer> | undefined {
  return bytes.length > 0 ? Buffer.from(bytes) : undefined;
}

function sha256(data: Uint8Array): Buffer<ArrayBuffer> {
  return crypto.createHash('sha256').update(data).digest();
}

function getAvatarUploadForm(): {
  key: string;
  form: Protos.org.signal.chat.common.S3UploadForm.Params;
} {
  const key = `profiles/${crypto.randomBytes(16).toString('base64url')}`;
  // Placeholder values: clients check they're present, and the mock's CDN0
  // upload route doesn't verify them
  return {
    key,
    form: {
      key,
      credential: 'mock-credential',
      acl: 'private',
      algorithm: 'AWS4-HMAC-SHA256',
      date: '20260101T000000Z',
      policy: 'e30=',
      signature: 'mock-signature',
    },
  };
}

/**
 * Routes for [profile.proto](../../../protos/server/org/signal/chat/profile.proto).
 * Keep routes in the same order as they are declared in the proto file.
 */
export function createProfilesRoutes(
  server: Server,
): ReadonlyArray<RequestHandler> {
  /** v2 data when the version has it, else the v1 fields */
  async function lookUpProfile(
    target: Device,
    versionBytes: Uint8Array,
  ): Promise<ProfileLookup | undefined> {
    const version = Buffer.from(versionBytes).toString('hex');
    const v1Profile = server.getProfile(target.aci, version);
    const data = server.getProfileData(target.aci, version);
    if (v1Profile == null && data == null) {
      return undefined;
    }

    const isCurrentVersion =
      version === server.getCurrentProfileVersion(target.aci);
    const accountInfo = {
      identityKey: (await target.getIdentityKey()).serialize(),
      unidentifiedAccessKeyFingerprint: target.accessKey
        ? generateAccessKeyVerifier(target.accessKey)
        : new Uint8Array(),
      unrestrictedUnidentifiedAccess: false,
      badgeIds: [],
    };
    const paymentAddress =
      (isCurrentVersion ? v1Profile?.paymentAddress : undefined) ?? null;

    if (data != null) {
      return {
        type: 'profile',
        // TODO: Return an etag once libsignal exposes its etag hash
        result: { data, paymentAddress, accountInfo, etag: null },
      };
    }

    assert(v1Profile != null);
    const { port } = server.address();
    return {
      type: 'legacyProfile',
      result: {
        name: v1Profile.name,
        about: v1Profile.about ?? null,
        aboutEmoji: v1Profile.aboutEmoji ?? null,
        avatarUrl:
          v1Profile.avatar != null
            ? `https://localhost:${port}/${v1Profile.avatar}`
            : '',
        phoneNumberSharing: v1Profile.phoneNumberSharing ?? null,
        paymentAddress,
        accountInfo,
      },
    };
  }

  const onSetProfile = authenticatedGrpcRoute(
    server,
    'org.signal.chat.profile.Profile/SetProfile',
    async (
      request,
      device,
    ): Promise<Protos.org.signal.chat.profile.SetProfileResponse.Params> => {
      const { aci } = device;

      const currentVersion = server.getCurrentProfileVersion(aci);
      const expectedVersion =
        request.expectedCurrentVersion.length > 0
          ? Buffer.from(request.expectedCurrentVersion).toString('hex')
          : undefined;

      if (currentVersion !== expectedVersion) {
        return {
          response: {
            expectedVersionWriteConflict: {
              currentProfileVersion:
                currentVersion != null
                  ? Buffer.from(currentVersion, 'hex')
                  : new Uint8Array(),
            },
          },
        };
      }

      const version = Buffer.from(request.version).toString('hex');
      const existingData = server.getProfileData(aci, version);
      const isExpectedData =
        existingData == null
          ? request.expectedCurrentDataHash.length === 0
          : sha256(existingData).equals(request.expectedCurrentDataHash);
      if (!isExpectedData) {
        return {
          response: { expectedDataWriteConflict: { description: null } },
        };
      }

      const existing = server.getProfile(aci, version);
      let commitment: ProfileKeyCommitment;
      if (request.commitment.length > 0) {
        commitment = new ProfileKeyCommitment(Buffer.from(request.commitment));
      } else if (existing != null) {
        commitment = existing.commitment;
      } else {
        throw new GrpcStatusError(
          GRPC_STATUS_INVALID_ARGUMENT,
          'missing commitment',
        );
      }

      const v1Request = request.v1Request;
      assert(v1Request != null, 'Missing v1Request');

      const avatarChange = v1Request.avatarChange;
      if (!isAvatarChange(avatarChange)) {
        throw new GrpcStatusError(
          GRPC_STATUS_INVALID_ARGUMENT,
          'invalid avatar change',
        );
      }

      let avatar: string | undefined;
      let uploadForm: Protos.org.signal.chat.common.S3UploadForm.Params | null =
        null;
      if (avatarChange === AvatarChange.AVATAR_CHANGE_UNCHANGED) {
        avatar = existing?.avatar;
      } else if (avatarChange === AvatarChange.AVATAR_CHANGE_CLEAR) {
        avatar = undefined;
      } else if (avatarChange === AvatarChange.AVATAR_CHANGE_UPDATE) {
        const upload = getAvatarUploadForm();
        avatar = upload.key;
        uploadForm = upload.form;
      } else {
        unreachable(avatarChange);
      }

      server.setProfile(aci, {
        version,
        commitment,
        name: Buffer.from(v1Request.name),
        about: toOptionalBuffer(v1Request.about),
        aboutEmoji: toOptionalBuffer(v1Request.aboutEmoji),
        paymentAddress: toOptionalBuffer(request.paymentAddress),
        phoneNumberSharing: toOptionalBuffer(v1Request.phoneNumberSharing),
        avatar,
      });
      server.setProfileData(aci, version, Buffer.from(request.data));

      return {
        response: { result: { v1AvatarUploadForm: uploadForm } },
      };
    },
  );

  const onGetProfile = authenticatedGrpcRoute(
    server,
    'org.signal.chat.profile.Profile/GetProfile',
    async (request) => {
      assert(request.accountIdentifier != null);
      const serviceId = fromServiceIdentifier(request.accountIdentifier);
      const target = await server.getDeviceByServiceId(serviceId);
      if (target == null || server.isUnregistered(serviceId)) {
        return { response: { notFound: {} } };
      }

      const lookup = await lookUpProfile(target, request.version);
      if (lookup == null) {
        return { response: { notFound: {} } };
      }
      server.onProfileFetch({
        aci: target.aci,
        sentEtag: request.etag.length > 0,
        result: lookup.type,
      });
      if (lookup.type === 'profile') {
        return { response: { profile: lookup.result } };
      }
      if (lookup.type === 'legacyProfile') {
        return { response: { legacyProfile: lookup.result } };
      }
      return unreachable(lookup);
    },
  );

  const onSetV1Avatar = authenticatedGrpcRoute(
    server,
    'org.signal.chat.profile.Profile/SetV1Avatar',
    async (request, device) => {
      const existing = server.getProfile(device.aci, request.version);
      const { key, form } = getAvatarUploadForm();
      if (existing != null) {
        server.saveProfileVersion(device.aci, { ...existing, avatar: key });
        return { form };
      }

      // Record a row that holds only the avatar
      if (request.commitment.length === 0) {
        throw new GrpcStatusError(
          GRPC_STATUS_INVALID_ARGUMENT,
          'missing commitment',
        );
      }
      server.saveProfileVersion(device.aci, {
        version: request.version,
        commitment: new ProfileKeyCommitment(Buffer.from(request.commitment)),
        name: Buffer.alloc(0),
        about: undefined,
        aboutEmoji: undefined,
        paymentAddress: undefined,
        phoneNumberSharing: undefined,
        avatar: key,
      });
      return { form };
    },
  );

  const onGetProfileAnonymous = grpcRoute(
    server,
    'org.signal.chat.profile.ProfileAnonymous/GetProfile',
    async ({ request, authentication }) => {
      assert(request?.accountIdentifier != null);
      const serviceId = fromServiceIdentifier(request.accountIdentifier);
      const target = await server.getDeviceByServiceId(serviceId);
      const exists = target != null && !server.isUnregistered(serviceId);

      if (authentication?.groupSendToken != null) {
        // TODO: Verify group send tokens
        if (!exists) {
          return { response: { notFound: {} } };
        }
      } else if (
        !exists ||
        !isValidAccessKey(authentication?.unidentifiedAccessKey ?? null, target)
      ) {
        return {
          response: {
            failedUnidentifiedAuthorization: {
              description: 'Invalid access key',
            },
          },
        };
      }

      const lookup = await lookUpProfile(target, request.version);
      if (lookup == null) {
        return { response: { notFound: {} } };
      }
      server.onProfileFetch({
        aci: target.aci,
        sentEtag: request.etag.length > 0,
        result: lookup.type,
      });
      if (lookup.type === 'profile') {
        return { response: { profile: lookup.result } };
      }
      if (lookup.type === 'legacyProfile') {
        return { response: { profileV1: lookup.result } };
      }
      return unreachable(lookup);
    },
  );

  const onGetProfileKeyCredential = grpcRoute(
    server,
    'org.signal.chat.profile.ProfileAnonymous/GetProfileKeyCredential',
    async (request) => {
      if (
        request.credentialType !==
        CredentialType.CREDENTIAL_TYPE_EXPIRING_PROFILE_KEY
      ) {
        throw new GrpcStatusError(
          GRPC_STATUS_INVALID_ARGUMENT,
          'invalid credential type',
        );
      }

      const serviceId = fromServiceIdentifier(request.accountIdentifier);
      const target = await server.getDeviceByServiceId(serviceId);
      if (target == null || server.isUnregistered(serviceId)) {
        return { response: { notFound: {} } };
      }

      if (!isValidAccessKey(request.unidentifiedAccessKey, target)) {
        return {
          response: {
            failedUnidentifiedAuthorization: {
              description: 'Invalid access key',
            },
          },
        };
      }

      const version = server.getCurrentProfileVersion(target.aci);
      const profile =
        version === undefined
          ? undefined
          : server.getProfile(target.aci, version);
      if (profile == null) {
        return { response: { notFound: {} } };
      }

      let credentialRequest: ProfileKeyCredentialRequest;
      try {
        credentialRequest = new ProfileKeyCredentialRequest(
          Buffer.from(request.credentialRequest),
        );
      } catch {
        throw new GrpcStatusError(
          GRPC_STATUS_INVALID_ARGUMENT,
          'invalid credential request',
        );
      }

      let credential: Buffer<ArrayBuffer> | undefined;
      try {
        credential = await server.issueExpiringProfileKeyCredential({
          aci: target.aci,
          profileKeyCommitment: profile.commitment,
          request: credentialRequest,
        });
      } catch {
        throw new GrpcStatusError(
          GRPC_STATUS_INVALID_ARGUMENT,
          'invalid credential request',
        );
      }

      assert.ok(credential, 'Missing credential for a stored commitment');

      return {
        response: {
          result: { profileKeyCredential: credential },
        },
      };
    },
  );

  return [
    onSetProfile,
    onGetProfile,
    onSetV1Avatar,
    onGetProfileAnonymous,
    onGetProfileKeyCredential,
  ];
}
