// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { DataWriter } from '../sql/Client.dom.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import {
  Aci,
  ErrorCode,
  LibSignalErrorBase,
} from '@signalapp/libsignal-client';
import type { FetchedProfile } from '@signalapp/libsignal-client/dist/net.js';
import {
  ProfileKey,
  type ProfileKeyVersion,
} from '@signalapp/libsignal-client/zkgroup.js';
import {
  getAvatarUploadFormLegacy,
  getProfileV2,
  putProfile,
  setProfileV2,
  uploadAvatar,
} from '../textsecure/WebAPI.preload.ts';
import { getProfileAvatarUrl } from '../util/profileAvatarUrl.preload.ts';
import * as Bytes from '../Bytes.std.ts';
import * as Errors from '../types/errors.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { computeHash, encryptProfile } from '../Crypto.node.ts';
import { encryptProfileData } from '../util/encryptProfileData.preload.ts';
import { getProfile } from '../util/getProfile.preload.ts';
import { singleProtoJobQueue } from '../jobs/singleProtoJobQueue.preload.ts';
import { strictAssert } from '../util/assert.std.ts';
import {
  writeNewAttachmentData,
  maybeDeleteAttachmentFile,
} from '../util/migrations.preload.ts';
import { imagePathToBytes } from '../util/imagePathToBytes.dom.ts';
import { getLocalAvatarUrl } from '../util/avatarUtils.preload.ts';
import { normalizeProfileName } from '../util/normalizeProfileName.std.ts';
import type { AvatarUpdateOptionsType } from '../types/Avatar.std.ts';
import { ProfileAvatarChange } from '../types/Avatar.std.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import { MessageSender } from '../textsecure/SendMessage.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { isProfilesV2Enabled } from './profiles.preload.ts';
import { isAciString } from '../util/isAciString.std.ts';
import { isSameProfileKeyVersion } from '../util/zkgroup.node.ts';
import { truncateProfileFields } from '../util/profileFieldLimits.node.ts';
import { isSharingPhoneNumberWithEverybody } from '../util/phoneNumberSharingMode.dom.ts';

const log = createLogger('writeProfile');

async function getAvatarChange(
  model: ConversationModel,
  options: AvatarUpdateOptionsType
): Promise<ProfileAvatarChange> {
  if (!options.keepAvatar) {
    return ProfileAvatarChange.fromAvatarUpdate(options.avatarUpdate);
  }
  if (!options.reupload) {
    return { type: 'unchanged' };
  }

  const profileAvatarUrl = getLocalAvatarUrl(model.attributes);
  if (profileAvatarUrl == null) {
    return { type: 'clear' };
  }

  let avatar: Uint8Array<ArrayBuffer>;
  try {
    avatar = await imagePathToBytes(profileAvatarUrl);
  } catch (error) {
    log.warn(
      'local avatar not found, dropping remote',
      Errors.toLogFormat(error)
    );
    return { type: 'clear' };
  }
  return { type: 'update', avatar };
}

/** Returns the CDN0 path of the uploaded avatar, if any */
async function writeProfileV1(
  conversation: ConversationType,
  avatarChange: ProfileAvatarChange
): Promise<string | null> {
  const [profileData, encryptedAvatarData] = await encryptProfileData(
    conversation,
    avatarChange
  );
  const avatarRequestHeaders = await putProfile(profileData);
  if (avatarChange.type !== 'update') {
    return null;
  }

  strictAssert(
    typeof avatarRequestHeaders === 'object' && encryptedAvatarData != null,
    'writeProfile: missing avatar upload form'
  );
  log.info('uploading new avatar');
  return uploadAvatar(avatarRequestHeaders, encryptedAvatarData);
}

const MAX_V2_WRITE_ATTEMPTS = 3;

/**
 * Writes our profile with v2 `SetProfile`. Returns the new avatar's URL, if any.
 */
async function writeProfileV2(
  conversation: ConversationType,
  avatarChange: ProfileAvatarChange,
  previousProfileKey: string | null
): Promise<string | null> {
  const {
    aboutEmoji,
    aboutText,
    badges,
    familyName,
    firstName,
    profileKey: profileKeyBase64,
    serviceId,
  } = conversation;
  strictAssert(profileKeyBase64 != null, 'writeProfileV2: missing profileKey');
  strictAssert(isAciString(serviceId), 'writeProfileV2: missing ACI');
  strictAssert(firstName != null, 'writeProfileV2: missing name');

  const aci = Aci.parseFromServiceIdString(serviceId);
  const profileKeyBytes = Bytes.fromBase64(profileKeyBase64);
  const profileKey = new ProfileKey(profileKeyBytes);
  let isRotating = false;
  let currentProfileKey = profileKey;
  if (previousProfileKey != null && previousProfileKey !== profileKeyBase64) {
    // While rotating, the server still has the previous key's version.
    isRotating = true;
    currentProfileKey = new ProfileKey(Bytes.fromBase64(previousProfileKey));
  }

  let uploadedAvatarUrl: string | null = null;
  if (avatarChange.type === 'update') {
    // The form is for the new key's version, so the v1 profile that libsignal
    // writes for that version keeps the avatar.
    log.info('uploading new avatar (v2)');
    const form = await getAvatarUploadFormLegacy(serviceId, profileKey);
    const uploadedAvatarPath = await uploadAvatar(
      form,
      encryptProfile(avatarChange.avatar, profileKeyBytes)
    );
    uploadedAvatarUrl = getProfileAvatarUrl(uploadedAvatarPath);
  }

  const visibleBadgeIds = new Array<string>();
  for (const badge of badges ?? []) {
    if ('isVisible' in badge && badge.isVisible) {
      visibleBadgeIds.push(badge.id);
    }
  }

  let expectedCurrentProfileKeyVersion: ProfileKeyVersion | null =
    currentProfileKey.getProfileKeyVersion(aci);
  let includePaymentAddress = true;

  for (let attempt = 1; ; attempt += 1) {
    let current: FetchedProfile | null;
    try {
      // eslint-disable-next-line no-await-in-loop
      current = await getProfileV2({
        aci: serviceId,
        profileKey: currentProfileKey,
        auth: null,
      });
    } catch (error) {
      if (
        !(error instanceof LibSignalErrorBase) ||
        !error.is(ErrorCode.ProfileNotFound)
      ) {
        throw error;
      }
      current = null;
    }

    let avatar: string | null;
    if (avatarChange.type === 'update') {
      strictAssert(uploadedAvatarUrl != null, 'missing uploaded avatar');
      avatar = uploadedAvatarUrl;
    } else if (avatarChange.type === 'clear') {
      avatar = null;
    } else if (current?.profile.avatar != null) {
      avatar = current.profile.avatar;
    } else if (current?.v2DataHash != null) {
      avatar = null;
    } else {
      // No profile yet, or a v1 avatar that libsignal blanked
      const localAvatar = itemStorage.get('avatarUrl');
      avatar = localAvatar != null ? getProfileAvatarUrl(localAvatar) : null;
    }

    const profile = truncateProfileFields({
      givenName: firstName,
      familyName: familyName ?? '',
      about: aboutText ?? '',
      aboutEmoji: aboutEmoji ?? '',
      avatar,
      phoneNumberSharing: isSharingPhoneNumberWithEverybody(),
      paymentAddress: includePaymentAddress
        ? (current?.profile.paymentAddress ?? null)
        : null,
      badgeIds: visibleBadgeIds,
    });

    try {
      // eslint-disable-next-line no-await-in-loop
      await setProfileV2({
        aci: serviceId,
        profileKey,
        profile,
        expectedCurrentDataHash: isRotating
          ? null
          : (current?.v2DataHash ?? null),
        expectedCurrentProfileKeyVersion,
      });
      return uploadedAvatarUrl;
    } catch (error) {
      if (
        !(error instanceof LibSignalErrorBase) ||
        attempt >= MAX_V2_WRITE_ATTEMPTS
      ) {
        throw error;
      }
      if (error.is(ErrorCode.SetProfileExpectedDataWriteConflict)) {
        log.warn('writeProfileV2: data hash conflict, reading again');
        continue;
      }
      if (
        isRotating &&
        error.is(ErrorCode.SetProfileExpectedVersionWriteConflict) &&
        error.currentProfileVersion != null &&
        isSameProfileKeyVersion(
          error.currentProfileVersion,
          profileKey.getProfileKeyVersion(aci)
        )
      ) {
        // A retried rotation: the earlier write already moved the account to
        // the new key, so update that version instead.
        log.warn('writeProfileV2: rotation already applied, writing again');
        isRotating = false;
        currentProfileKey = profileKey;
        expectedCurrentProfileKeyVersion = error.currentProfileVersion;
        continue;
      }
      if (
        error.is(ErrorCode.SetProfileExpectedVersionWriteConflict) &&
        error.currentProfileVersion == null &&
        expectedCurrentProfileKeyVersion != null
      ) {
        // The account has no profile version yet, so there's nothing to overwrite
        log.warn('writeProfileV2: account has no profile version');
        expectedCurrentProfileKeyVersion = null;
        continue;
      }
      if (
        error.is(ErrorCode.SetProfilePaymentsForbiddenInRegion) &&
        includePaymentAddress
      ) {
        log.warn('writeProfileV2: payments forbidden, writing without address');
        includePaymentAddress = false;
        continue;
      }
      throw error;
    }
  }
}

type WriteProfileExtraOptions = Readonly<{
  /** Our profile key before a rotation, so the server can check its version */
  previousProfileKey?: string;
}>;

export async function writeProfile(
  conversation: ConversationType,
  options: AvatarUpdateOptionsType,
  { previousProfileKey }: WriteProfileExtraOptions = {}
): Promise<void> {
  // Before we write anything we request the user's profile so that we can
  // have an up-to-date paymentAddress to be able to include it when we write
  const model = window.ConversationController.get(conversation.id);
  if (!model) {
    return;
  }

  const useProfilesV2 = isProfilesV2Enabled();

  // If we're re-uploading, we don't want to fetch profile here. The v2 write
  // fetches our profile itself.
  if (!useProfilesV2 && (!options.keepAvatar || !options.reupload)) {
    await getProfile({
      serviceId: model.getServiceId() ?? null,
      e164: model.get('e164') ?? null,
      groupId: null,
    });
  }

  // Encrypt the profile data, update profile, and if needed upload the avatar
  const {
    aboutEmoji,
    aboutText,
    avatarHash,
    rawAvatarPath,
    familyName,
    firstName,
    badges,
  } = conversation;

  strictAssert(
    normalizeProfileName(firstName) != null,
    'writeProfile: Cannot set an empty profile name'
  );

  const avatarChange = await getAvatarChange(model, options);
  const uploadedAvatar = useProfilesV2
    ? await writeProfileV2(
        conversation,
        avatarChange,
        previousProfileKey ?? null
      )
    : await writeProfileV1(conversation, avatarChange);

  // Upload the avatar if provided
  // delete existing files on disk if avatar has been removed
  // update the account's avatar path and hash if it's a new avatar
  let maybeProfileAvatarUpdate: {
    profileAvatar?:
      | {
          hash: string;
          path: string;
        }
      | undefined;
  } = {};
  if (avatarChange.type === 'unchanged') {
    log.info('not updating avatar');
  } else if (avatarChange.type === 'update') {
    strictAssert(
      uploadedAvatar != null,
      'writeProfile: missing uploaded avatar'
    );

    const hash = computeHash(avatarChange.avatar);

    if (hash !== avatarHash) {
      log.info('removing old avatar and saving the new one');
      const [local] = await Promise.all([
        writeNewAttachmentData(avatarChange.avatar),
        rawAvatarPath ? maybeDeleteAttachmentFile(rawAvatarPath) : undefined,
      ]);
      maybeProfileAvatarUpdate = {
        profileAvatar: { hash, ...local },
      };
    }

    await itemStorage.put('avatarUrl', getProfileAvatarUrl(uploadedAvatar));
  } else if (rawAvatarPath) {
    log.info('removing avatar');
    await Promise.all([
      maybeDeleteAttachmentFile(rawAvatarPath),
      itemStorage.put('avatarUrl', undefined),
    ]);

    maybeProfileAvatarUpdate = { profileAvatar: undefined };
  }

  // Update model, update DB, run storage service upload
  model.set({
    about: aboutText,
    aboutEmoji,
    profileName: firstName,
    profileFamilyName: familyName,
    badges: badges ? [...badges] : undefined,
    ...maybeProfileAvatarUpdate,
  });

  await DataWriter.updateConversation(model.attributes);
  model.captureChange('writeProfile');

  if (!window.ConversationController.doWeHaveOtherDevices()) {
    return;
  }

  try {
    await singleProtoJobQueue.add(
      MessageSender.getFetchLocalProfileSyncMessage()
    );
  } catch (error) {
    log.error('Failed to queue sync message', Errors.toLogFormat(error));
  }
}
