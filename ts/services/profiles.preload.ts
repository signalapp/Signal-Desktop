// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  ClientZkProfileOperations,
  ProfileKeyCredentialRequestContext,
} from '@signalapp/libsignal-client/zkgroup.js';
import PQueue from 'p-queue';
import {
  ErrorCode,
  IdentityChange,
  LibSignalErrorBase,
} from '@signalapp/libsignal-client';

import type { ReadonlyDeep } from 'type-fest';
import type { ConversationModel } from '../models/conversations.preload.ts';
import type { CapabilitiesType } from '../types/Capabilities.d.ts';
import type { BadgeType } from '../badges/types.std.ts';
import { getBadgesFromConfiguration } from '../badges/badgeConfiguration.preload.ts';
import type {
  DeviceCapability,
  FetchedProfile,
} from '@signalapp/libsignal-client/dist/net.js';
import {
  GroupSendFullToken,
  ProfileKey,
} from '@signalapp/libsignal-client/zkgroup.js';
import type {
  ProfileType,
  ProfileV2Result,
} from '../textsecure/WebAPI.preload.ts';
import {
  checkAccountExistence,
  getAccountCapabilities,
  getAccountEntitlements,
  getProfile,
  getProfileKeyCredential,
  getProfileUnauth,
  getProfileV2IfChanged,
  getPublicCapabilities,
  type PublicCapabilitiesAuth,
} from '../textsecure/WebAPI.preload.ts';
import { MessageSender } from '../textsecure/SendMessage.preload.ts';
import { getAvatarCdnUrlPrefixes } from '../util/profileAvatarUrl.preload.ts';
import type { AciString, ServiceIdString } from '../types/ServiceId.std.ts';
import { ProfileEtagState } from '../types/ProfileEtagState.std.ts';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import * as Bytes from '../Bytes.std.ts';
import { explodePromise } from '../util/explodePromise.std.ts';
import { isRecord } from '../util/isRecord.std.ts';
import { sleep } from '../util/sleep.std.ts';
import { MINUTE, SECOND } from '../util/durations/index.std.ts';
import {
  generateProfileKeyCredentialRequest,
  getClientZkProfileOperations,
  ServerPublicParams,
  type ExpiringProfileKeyCredential,
  handleProfileKeyCredential,
} from '../util/zkgroup.node.ts';
import { isMe } from '../util/whatTypeOfConversation.dom.ts';
import { parseBadgesFromServer } from '../badges/parseBadgesFromServer.std.ts';
import { strictAssert } from '../util/assert.std.ts';
import { drop } from '../util/drop.std.ts';
import { findRetryAfterTimeFromError } from '../jobs/helpers/findRetryAfterTimeFromError.std.ts';
import { singleProtoJobQueue } from '../jobs/singleProtoJobQueue.preload.ts';
import { SEALED_SENDER } from '../types/SealedSender.std.ts';
import { HTTPError } from '../types/HTTPError.std.ts';
import { Address } from '../types/Address.std.ts';
import { QualifiedAddress } from '../types/QualifiedAddress.std.ts';
import {
  constantTimeEqual,
  trimForDisplay,
  verifyAccessKey,
  decryptProfile,
  sha256,
} from '../Crypto.node.ts';
import type { ConversationLastProfileType } from '../model-types.std.ts';
import type { GroupSendToken } from '../types/GroupSendEndorsements.std.ts';
import { maybeCreateGroupSendEndorsementState } from '../util/groupSendEndorsements.preload.ts';
import { ProfileDecryptError } from '../types/errors.std.ts';
import { signalProtocolStore } from '../SignalProtocolStore.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { runMegaphoneCheck } from './megaphone.preload.ts';
import { Emoji } from '@signalapp/emoji';
import { isAciString } from '../util/isAciString.std.ts';
import { isFeaturedEnabledNoRedux } from '../util/isFeatureEnabled.dom.ts';
import { isProfileFieldTooLong } from '../util/profileFieldLimits.node.ts';
import { getConversation } from '../util/getConversation.preload.ts';
import { writeProfile } from './writeProfile.preload.ts';

const log = createLogger('profiles');

type JobType = {
  resolve: () => void;
  reject: (error: Error) => void;
  promise: Promise<void>;
  startTime: number;
};

// Goals for this service:
//   1. Ensure that when we get a 413/429 from the server, we stop firing off profile
//      fetches for a while.
//   2. Ensure that all existing profile fetches don't hang in this case; to solve this we
//      cancel all outstanding requests when we hit a 413/429, and throw instead of
//      queueing something new if we're waiting due to a retry-after. Note: It's no worse
//      than what we were doing before, failing all requests and pushing the retry-after
//      time out further.
//   3. Require no changes to callers.

// Potential future goals for this problem area:
//   - Update all getProfiles() callers; make them resilient to longer delays
//   - Keep track of last profile fetch per conversation, reduce unnecessary re-fetches
//   - Enforce a maximum profile fetch frequency
//   - Don't even attempt jobs when offline

const OBSERVED_CAPABILITY_KEYS = Object.keys({
  attachmentBackfill: true,
  replyPrivately: true,
  usernameChangeSyncMessage: true,
  adminRemoveAndDelete: true,
} satisfies CapabilitiesType) as ReadonlyArray<keyof CapabilitiesType>;

const PROFILE_FETCH_CONCURRENCY = 30;

export class ProfileService {
  readonly #fetchProfile: typeof doGetProfile;
  readonly #fetchProfileKeyCredential: typeof getProfileKeyCredential;
  readonly #jobQueue: PQueue;
  readonly #jobsByConversationId = new Map<string, JobType>();
  #isPaused = false;

  constructor(
    fetchProfile = doGetProfile,
    concurrency = PROFILE_FETCH_CONCURRENCY,
    fetchProfileKeyCredential = getProfileKeyCredential
  ) {
    this.#fetchProfile = fetchProfile;
    this.#fetchProfileKeyCredential = fetchProfileKeyCredential;
    this.#jobQueue = new PQueue({
      concurrency,
      timeout: MINUTE * 2,
    });
    this.#jobsByConversationId = new Map();

    log.info('Profile Service initialized');
  }

  public async get(
    conversationId: string,
    groupId: string | null
  ): Promise<void> {
    const preCheckConversation =
      window.ConversationController.get(conversationId);
    if (!preCheckConversation) {
      throw new Error(
        `ProfileServices.get: Pre-check conversation ${conversationId} not found`
      );
    }

    if (
      window.ConversationController.isReservedConversationId(conversationId)
    ) {
      return;
    }

    if (this.#isPaused) {
      log.error(
        `ProfileService.get: Cannot add job to paused queue for conversation ${preCheckConversation.idForLogging()}`
      );
      return;
    }

    const existing = this.#jobsByConversationId.get(conversationId);
    if (existing) {
      return existing.promise;
    }

    const { resolve, reject, promise } = explodePromise<void>();
    const jobData = {
      promise,
      resolve,
      reject,
      startTime: Date.now(),
    };

    const job = async () => {
      const conversation = window.ConversationController.get(conversationId);
      if (!conversation) {
        log.warn(
          `ProfileServices.get: Conversation ${conversationId} not found`
        );
        this.#jobsByConversationId.delete(conversationId);
        resolve();
        return;
      }

      try {
        await this.#fetchProfile(conversation, groupId);
        resolve();
      } catch (error) {
        resolve();

        if (this.#isPaused) {
          log.warn(
            `ProfileServices.get: Error fetching ${conversation.idForLogging()} while paused`,
            Errors.toLogFormat(error)
          );
          return;
        }

        const code = isRecord(error) && 'code' in error ? error.code : null;
        if (error instanceof ProfileDecryptError) {
          log.warn(
            `ProfileServices.get: Failed to decrypt profile for ${conversation.idForLogging()}`
          );
        } else if (code === -1) {
          this.clearAll('Failed to connect to the server');
        } else if (code === 413 || code === 429) {
          this.clearAll(`got ${code} from server`);
          const time = findRetryAfterTimeFromError(error);
          void this.pause(time);
        } else {
          log.error(
            `ProfileServices.get: Error was thrown fetching ${conversation.idForLogging()}!`,
            Errors.toLogFormat(error)
          );
        }
      } finally {
        this.#jobsByConversationId.delete(conversationId);

        const now = Date.now();
        const delta = now - jobData.startTime;
        if (delta > 30 * SECOND) {
          log.warn(
            `ProfileServices.get: Job for ${conversation.idForLogging()} finished ${delta}ms after queue`
          );
        }
        const remainingItems = this.#jobQueue.size;
        if (remainingItems && remainingItems % 10 === 0) {
          log.info(
            `ProfileServices.get: ${remainingItems} jobs remaining in the queue`
          );
        }
      }
    };

    this.#jobsByConversationId.set(conversationId, jobData);
    drop(this.#jobQueue.add(job));

    return promise;
  }

  /**
   * Returns a credential for the conversation's current profile key, or null if it has none.
   * Fetching a new credential also queues a full profile fetch.
   */
  public async getProfileKeyCredential(
    conversation: ConversationModel
  ): Promise<string | null> {
    const logId = `getProfileKeyCredential(${conversation.idForLogging()})`;

    const serviceId = conversation.getServiceId();
    const profileKey = conversation.get('profileKey');
    if (!isAciString(serviceId) || profileKey == null) {
      return null;
    }

    const storedCredential = conversation.get('profileKeyCredential');
    if (
      storedCredential != null &&
      !conversation.hasProfileKeyCredentialExpired()
    ) {
      return storedCredential;
    }

    const serverPublicParamsBase64 = window.getServerPublicParams();
    const { context } = generateProfileKeyCredentialRequest(
      getClientZkProfileOperations(serverPublicParamsBase64),
      serviceId,
      profileKey
    );
    const serverParams = new ServerPublicParams(
      Bytes.fromBase64(serverPublicParamsBase64)
    );

    log.info(`${logId}: Fetching credential`);
    let fetchedCredential: ExpiringProfileKeyCredential | null;
    try {
      fetchedCredential = await this.#fetchProfileKeyCredential(
        context,
        serverParams
      );
    } catch (error) {
      const unauthorizedOrNotFound =
        error instanceof LibSignalErrorBase &&
        (error.is(ErrorCode.RequestUnauthorized) ||
          error.is(ErrorCode.ProfileNotFound));
      if (!unauthorizedOrNotFound) {
        throw error;
      }
      log.warn(`${logId}: No credential`, Errors.toLogFormat(error));
      fetchedCredential = null;
    }

    // setProfileKey() already fetches the profile for the new key
    if (conversation.get('profileKey') !== profileKey) {
      log.warn(`${logId}: Profile key changed while fetching`);
      return null;
    }

    let credential: string | null = null;
    if (fetchedCredential != null) {
      credential = Bytes.toBase64(fetchedCredential.serialize());
      const expiration = fetchedCredential.getExpirationTime().getTime();
      conversation.set({
        profileKeyCredential: credential,
        profileKeyCredentialExpiration: expiration,
      });
      await DataWriter.updateConversation(conversation.attributes);
    }

    // Fetch the full profile in the background, as Android and iOS do. If we got
    // no credential, this fetch falls back to an older profile key or marks the
    // contact unregistered. Queue it after storing the credential, or the fetch
    // requests another one.
    drop(this.get(conversation.id, null));

    return credential;
  }

  public clearAll(reason: string): void {
    if (this.#isPaused) {
      log.warn(
        `ProfileService.clearAll: Already paused; not clearing; reason: '${reason}'`
      );
      return;
    }

    log.info(`ProfileService.clearAll: Clearing; reason: '${reason}'`);

    try {
      this.#isPaused = true;
      this.#jobQueue.pause();

      this.#jobsByConversationId.forEach(job => {
        log.error(`ProfileService.clearAll: job canceled because '${reason}'`);
        job.resolve();
      });

      this.#jobsByConversationId.clear();
      this.#jobQueue.clear();

      this.#jobQueue.start();
    } finally {
      this.#isPaused = false;
      log.info('ProfileService.clearAll: Done clearing');
    }
  }

  public async pause(timeInMS: number): Promise<void> {
    if (this.#isPaused) {
      log.warn('ProfileService.pause: Already paused, not pausing again.');
      return;
    }

    log.info(`ProfileService.pause: Pausing queue for ${timeInMS}ms`);

    this.#isPaused = true;
    this.#jobQueue.pause();

    try {
      await sleep(timeInMS);
    } finally {
      log.info('ProfileService.pause: Restarting queue');
      this.#jobQueue.start();
      this.#isPaused = false;
    }
  }
}

export const profileService = new ProfileService();

namespace ProfileFetchOptions {
  type WithVersioned = ReadonlyDeep<{
    profileKey: string;
    profileCredentialRequestContext: ProfileKeyCredentialRequestContext | null;
    request: {
      profileKeyVersion: string;
      profileKeyCredentialRequest: string | null;
    };
  }>;
  type WithUnversioned = ReadonlyDeep<{
    profileKey: null;
    profileCredentialRequestContext: null;
    request: {
      profileKeyVersion: null;
      profileKeyCredentialRequest: null;
    };
  }>;
  type WithUnauthAccessKey = ReadonlyDeep<{
    request: { accessKey: string; groupSendToken: null };
  }>;
  type WithUnauthGroupSendToken = ReadonlyDeep<{
    request: {
      accessKey: null;
      groupSendToken: GroupSendToken;
    };
  }>;
  type WithAuth = ReadonlyDeep<{
    request: {
      accessKey: null;
      groupSendToken: null;
    };
  }>;

  export type Unauth =
    // versioned (unauth)
    | (WithVersioned & WithUnauthAccessKey)
    // unversioned (unauth)
    | (WithUnversioned & WithUnauthAccessKey)
    | (WithUnversioned & WithUnauthGroupSendToken);

  export type Auth =
    // unversioned (auth) -- Using lastProfile
    | (WithVersioned & WithAuth)
    // unversioned (auth)
    | (WithUnversioned & WithAuth);
}

export type ProfileFetchUnauthRequestOptions =
  ProfileFetchOptions.Unauth['request'];

export type ProfileFetchAuthRequestOptions =
  ProfileFetchOptions.Auth['request'];

async function buildProfileFetchOptions({
  conversation,
  lastProfile,
  clientZkProfileCipher,
  groupId,
  options,
}: {
  conversation: ConversationModel;
  lastProfile: ConversationLastProfileType | null;
  clientZkProfileCipher: ClientZkProfileOperations;
  groupId: string | null;
  options: { ignoreProfileKey: boolean; ignoreGroupSendToken: boolean };
}): Promise<ProfileFetchOptions.Auth | ProfileFetchOptions.Unauth> {
  const logId = `buildGetProfileOptions(${conversation.idForLogging()})`;

  const profileKey = conversation.get('profileKey');
  const profileKeyVersion = conversation.deriveProfileKeyVersion();
  const accessKey = conversation.get('accessKey');
  const serviceId = conversation.getCheckedServiceId('getProfile');

  function getProfileCredentialsToUseIfExpired(profileKeyArg: string): {
    credentialRequestContext: ProfileKeyCredentialRequestContext | null;
    credentialRequestHex: string | null;
  } {
    if (!conversation.hasProfileKeyCredentialExpired()) {
      log.info(`${logId}: using unexpired profile key credential`);
      return {
        credentialRequestContext: null,
        credentialRequestHex: null,
      };
    }

    log.info(`${logId}: generating profile key credential request`);
    const result = generateProfileKeyCredentialRequest(
      clientZkProfileCipher,
      serviceId,
      profileKeyArg
    );

    return {
      credentialRequestContext: result.context,
      credentialRequestHex: result.requestHex,
    };
  }

  if (
    profileKey &&
    profileKeyVersion &&
    accessKey &&
    !options.ignoreProfileKey &&
    !isMe(conversation.attributes)
  ) {
    const { credentialRequestContext, credentialRequestHex } =
      getProfileCredentialsToUseIfExpired(profileKey);
    return {
      profileKey,
      profileCredentialRequestContext: credentialRequestContext,
      request: {
        accessKey,
        groupSendToken: null,
        profileKeyVersion,
        profileKeyCredentialRequest: credentialRequestHex,
      },
    };
  }

  // If we're ignoring profileKey, try getting the versioned profile with lastProfile.
  // Note: No access key, since this is almost guaranteed not to be their current profile.
  // Also, we can't try the group send token here because the versioned profile can't be
  // decrypted without an up to date profile key.
  if (
    options.ignoreProfileKey &&
    lastProfile != null &&
    lastProfile.profileKey != null &&
    lastProfile.profileKeyVersion != null
  ) {
    log.info(`${logId}: using last profile key and version`);
    return {
      profileKey: lastProfile.profileKey,
      profileCredentialRequestContext: null,
      request: {
        accessKey: null,
        groupSendToken: null,
        profileKeyVersion: lastProfile.profileKeyVersion,
        profileKeyCredentialRequest: null,
      },
    };
  }

  // For self we also use the versioned profile on the authenticated socket,
  // with profile key credentials if needed.
  if (profileKey && profileKeyVersion && isMe(conversation.attributes)) {
    const { credentialRequestContext, credentialRequestHex } =
      getProfileCredentialsToUseIfExpired(profileKey);
    return {
      profileKey,
      profileCredentialRequestContext: credentialRequestContext,
      request: {
        accessKey: null,
        groupSendToken: null,
        profileKeyVersion,
        profileKeyCredentialRequest: credentialRequestHex,
      },
    };
  }

  // Fallback to group send tokens for unversioned profiles
  if (groupId != null && !options.ignoreGroupSendToken) {
    const groupSendToken = await getGroupSendToken(groupId, serviceId, logId);

    if (groupSendToken != null) {
      log.info(`${logId}: using group send token`);
      return {
        profileKey: null,
        profileCredentialRequestContext: null,
        request: {
          accessKey: null,
          groupSendToken,
          profileKeyVersion: null,
          profileKeyCredentialRequest: null,
        },
      };
    }
  }

  // Fallback to auth
  return {
    profileKey: null,
    profileCredentialRequestContext: null,
    request: {
      accessKey: null,
      groupSendToken: null,
      profileKeyVersion: null,
      profileKeyCredentialRequest: null,
    },
  };
}

function decryptField(
  field: string,
  decryptionKey: Uint8Array<ArrayBuffer>
): Uint8Array<ArrayBuffer> {
  return decryptProfile(Bytes.fromBase64(field), decryptionKey);
}

function formatTextField(decrypted: Uint8Array<ArrayBuffer>): string {
  return Bytes.toString(trimForDisplay(decrypted));
}

function isFieldDefined(field: string | null | undefined): field is string {
  return field != null && field.length > 0;
}

function getFetchOptionsLabel(
  options: ProfileFetchOptions.Auth | ProfileFetchOptions.Unauth
) {
  let versioned: string;
  if (options.request.profileKeyVersion != null) {
    versioned = 'versioned';
  } else {
    versioned = 'unversioned';
  }
  let auth: string;
  if (options.request.accessKey != null) {
    auth = 'unauth: accessKey';
  } else if (options.request.groupSendToken != null) {
    auth = 'unauth: groupSendToken';
  } else {
    auth = 'auth';
  }
  return `${versioned}, ${auth}`;
}

async function doGetProfile(
  c: ConversationModel,
  groupId: string | null,
  {
    ignoreProfileKey,
    ignoreGroupSendToken,
    ignoreLastProfile = false,
  }: {
    ignoreProfileKey: boolean;
    ignoreGroupSendToken: boolean;
    ignoreLastProfile?: boolean;
  } = { ignoreProfileKey: false, ignoreGroupSendToken: false }
): Promise<void> {
  const logId = groupId
    ? `getProfile(${c.idForLogging()} in groupv2(${groupId}))`
    : `getProfile(${c.idForLogging()})`;

  const { updatesUrl } = window.SignalContext.config;
  strictAssert(
    typeof updatesUrl === 'string',
    `${logId}: expected updatesUrl to be a defined string`
  );

  const clientZkProfileCipher = getClientZkProfileOperations(
    window.getServerPublicParams()
  );

  // Step #: Make sure we have an access key if we have a profile key.
  c.deriveAccessKeyIfNeeded();

  const serviceId = c.getCheckedServiceId('getProfile');

  // Step #: Grab the profile key and version we last were successful decrypting with.
  // We'll use it in case we've failed to fetch with our `profileKey`.
  const lastProfile = c.get('lastProfile');
  const usableLastProfile = ignoreLastProfile ? null : (lastProfile ?? null);

  // Step #: Build the request options we will use for fetching and decrypting the profile
  const options = await buildProfileFetchOptions({
    conversation: c,
    lastProfile: usableLastProfile,
    clientZkProfileCipher,
    groupId,
    options: {
      ignoreProfileKey,
      ignoreGroupSendToken,
    },
  });
  const { request } = options;

  // routineProfileRefresh refetches us until a fetch renews our credential
  const needsOwnCredential =
    isMe(c.attributes) && options.profileCredentialRequestContext != null;

  if (
    isProfilesV2Enabled() &&
    isAciString(serviceId) &&
    options.profileKey != null &&
    request.profileKeyVersion != null &&
    request.groupSendToken == null &&
    !needsOwnCredential
  ) {
    log.info(
      `${logId}: Fetching profile (${getFetchOptionsLabel(options)}, v2)`
    );
    return doGetProfileV2(
      c,
      groupId,
      {
        aci: serviceId,
        profileKey: options.profileKey,
        profileKeyVersion: request.profileKeyVersion,
        accessKey: request.accessKey,
      },
      { ignoreProfileKey, ignoreGroupSendToken },
      logId
    );
  }

  log.info(`${logId}: Fetching profile (${getFetchOptionsLabel(options)})`);

  // Step #: Fetch profile
  let profile: ProfileType;
  try {
    if (request.accessKey != null || request.groupSendToken != null) {
      profile = await getProfileUnauth(serviceId, request);
    } else {
      profile = await getProfile(serviceId, request);
    }
  } catch (error) {
    if (error instanceof HTTPError) {
      log.warn(`${logId}: Failed to fetch profile. Code:`, error.code);

      // Unauthorized/Forbidden
      if (error.code === 401 || error.code === 403) {
        // Step #: Retries for unauthorized access keys and group send tokens
        if (!isMe(c.attributes)) {
          // Fallback from failed unauth (access key) request
          if (request.accessKey != null) {
            log.warn(
              `${logId}: Got ${error.code} when using access key, failing over to lastProfile`
            );

            // Record that the accessKey we have in the conversation is invalid
            const sealedSender = c.get('sealedSender');
            if (sealedSender !== SEALED_SENDER.DISABLED) {
              c.set({ sealedSender: SEALED_SENDER.DISABLED });
            }

            // Retry fetch using last known profileKey or fetch unversioned profile.
            return doGetProfile(c, groupId, {
              ignoreProfileKey: true,
              ignoreGroupSendToken,
            });
          }

          // Fallback from failed unauth (group send token) request
          if (request.groupSendToken != null) {
            log.warn(`${logId}: Got ${error.code} when using group send token`);
            return doGetProfile(c, null, {
              ignoreProfileKey,
              ignoreGroupSendToken: true,
            });
          }
        }

        return;
      }

      // Not Found
      if (error.code === 404) {
        log.info(`${logId}: Profile not found; checking account existence`);

        const doesAccountExist = await checkAccountExistence(serviceId);
        if (!doesAccountExist) {
          c.setUnregistered();
        }

        c.set({ profileLastFetchedAt: Date.now() });

        return;
      }
    }

    // throw all unhandled errors
    throw error;
  }

  // Step #: Save `identityKey` to SignalProtocolStore
  if (isFieldDefined(profile.identityKey)) {
    const identityKeyBytes = Bytes.fromBase64(profile.identityKey);
    // Note: Queues some jobs
    await updateIdentityKey(identityKeyBytes, serviceId);
  }

  // Step #: Updating `sealedSender` based on the successful response
  updateSealedSender(c, profile, logId);

  // Step #: Grab the current `profileKey` (which may have updated) or the last
  // profile key we successfully decrypted from.
  const rawRequestDecryptionKey =
    options.profileKey ?? usableLastProfile?.profileKey;
  const rawUpdatedDecryptionKey =
    c.get('profileKey') ?? lastProfile?.profileKey;

  const requestDecryptionKey = rawRequestDecryptionKey
    ? Bytes.fromBase64(rawRequestDecryptionKey)
    : null;
  const updatedDecryptionKey = rawUpdatedDecryptionKey
    ? Bytes.fromBase64(rawUpdatedDecryptionKey)
    : null;

  // Step #: Save profile `about` to conversation
  if (isFieldDefined(profile.about)) {
    if (updatedDecryptionKey != null) {
      const decrypted = decryptField(profile.about, updatedDecryptionKey);
      c.set({ about: formatTextField(decrypted) });
    }
  } else {
    c.set({ about: undefined });
  }

  // Step #: Save profile `aboutEmoji` to conversation
  if (isFieldDefined(profile.aboutEmoji)) {
    if (updatedDecryptionKey != null) {
      const decrypted = decryptField(profile.aboutEmoji, updatedDecryptionKey);
      c.set({
        aboutEmoji: Emoji.unsafeCastMaybeInvalidStringToVariant(
          formatTextField(decrypted)
        ),
      });
    }
  } else {
    c.set({ aboutEmoji: undefined });
  }

  // Step #: Save profile `phoneNumberSharing` to conversation
  if (isFieldDefined(profile.phoneNumberSharing)) {
    if (updatedDecryptionKey != null) {
      const decrypted = decryptField(
        profile.phoneNumberSharing,
        updatedDecryptionKey
      );
      // It should be one byte, but be conservative about it and
      // set `sharingPhoneNumber` to `false` in all cases except [0x01].
      const sharingPhoneNumber = decrypted.length === 1 && decrypted[0] === 1;
      c.set({ sharingPhoneNumber });
    }
  } else {
    c.set({ sharingPhoneNumber: undefined });
  }

  // Step #: Save our own `paymentAddress` to Storage
  if (isFieldDefined(profile.paymentAddress) && isMe(c.attributes)) {
    await itemStorage.put('paymentAddress', profile.paymentAddress);
  }

  // Step #: Save profile `capabilities` to conversation
  await updateCapabilities(c, profile, logId);

  // Step #: Save profile `badges` to conversation and update redux
  const badges = parseBadgesFromServer(profile.badges, updatesUrl);
  updateBadges(c, badges);

  // Step #: Save updated (or clear if missing) profile `credential` to conversation
  if (options.profileCredentialRequestContext != null) {
    if (profile.credential != null && profile.credential.length > 0) {
      const {
        credential: profileKeyCredential,
        expiration: profileKeyCredentialExpiration,
      } = handleProfileKeyCredential(
        clientZkProfileCipher,
        options.profileCredentialRequestContext,
        profile.credential
      );
      c.set({ profileKeyCredential, profileKeyCredentialExpiration });
    } else {
      log.warn(
        `${logId}: Included credential request, but got no credential. Clearing profileKeyCredential.`
      );
      c.set({ profileKeyCredential: undefined });
    }
  }

  // TODO: Should this track other failures?
  let isSuccessfullyDecrypted = true;

  // Step #: Save profile `name` to conversation
  if (isFieldDefined(profile.name)) {
    if (requestDecryptionKey != null) {
      try {
        // Note: Writes to DB and saves message
        await c.setEncryptedProfileName(profile.name, requestDecryptionKey);
      } catch (error) {
        log.warn(
          `${logId}: Failed to decrypt profile name`,
          Errors.toLogFormat(error)
        );
        isSuccessfullyDecrypted = false;
      }
    } else {
      log.warn(`${logId}: No key to decrypt 'name' field; skipping`);
    }
  }

  try {
    if (requestDecryptionKey != null) {
      // Note: Fetches avatar
      await c.setAndMaybeFetchProfileAvatar({
        avatarUrl: profile.avatar,
        decryptionKey: requestDecryptionKey,
      });
    }
  } catch (error) {
    if (error instanceof HTTPError) {
      // Forbidden/Not Found
      if (error.code === 403 || error.code === 404) {
        log.warn(`${logId}: Profile avatar is missing (${error.code})`);
      } else {
        log.warn(`${logId}: Failed to fetch profile avatar (${error.code})`);
      }
    } else {
      log.warn(
        `${logId}: Failed to decrypt profile avatar`,
        Errors.toLogFormat(error)
      );
      isSuccessfullyDecrypted = false;
    }
  }

  c.set({ profileLastFetchedAt: Date.now() });

  // After we successfully decrypted - update lastProfile property
  if (
    isSuccessfullyDecrypted &&
    options.profileKey &&
    request.profileKeyVersion
  ) {
    await c.updateLastProfile(lastProfile, {
      profileKey: options.profileKey,
      profileKeyVersion: request.profileKeyVersion,
    });
  }

  await DataWriter.updateConversation(c.attributes);
}

function updateSealedSender(
  conversation: ConversationModel,
  profile: Pick<
    ProfileType,
    'unidentifiedAccess' | 'unrestrictedUnidentifiedAccess'
  >,
  logId: string
): void {
  // Use the most up to date `accessKey` to prevent race conditions.
  // Since we run asynchronous requests above - it is possible that someone
  // updates or erases the profile key from under us.
  const accessKey = conversation.get('accessKey');
  let sealedSender: SEALED_SENDER;

  if (profile.unrestrictedUnidentifiedAccess) {
    sealedSender = SEALED_SENDER.UNRESTRICTED;
  } else if (isFieldDefined(profile.unidentifiedAccess)) {
    if (accessKey != null) {
      const haveCorrectKey = verifyAccessKey(
        Bytes.fromBase64(accessKey),
        Bytes.fromBase64(profile.unidentifiedAccess)
      );
      if (haveCorrectKey) {
        sealedSender = SEALED_SENDER.ENABLED;
      } else {
        log.info(
          `${logId}: Access key mismatch with profile.unidentifiedAccess`
        );
      }
    }
  }
  // Default to disabled if we don't have unrestricted access or the correct access key
  sealedSender ??= SEALED_SENDER.DISABLED;
  log.info(
    `${logId}: setting sealedSender to ${SEALED_SENDER[sealedSender]} ` +
      `(unidentifiedAccess: ${isFieldDefined(profile.unidentifiedAccess)}, ` +
      `unrestrictedUnidentifiedAccess: ${Boolean(profile.unrestrictedUnidentifiedAccess)}, ` +
      `accessKey: ${accessKey != null})`
  );
  conversation.set({ sealedSender });
}

async function updateCapabilities(
  conversation: ConversationModel,
  profile: Pick<ProfileType, 'capabilities'>,
  logId: string
): Promise<void> {
  const pastCapabilities = conversation.get('capabilities');
  if (profile.capabilities != null) {
    conversation.set({ capabilities: profile.capabilities });
  } else {
    conversation.set({ capabilities: undefined });
  }

  // Step #: Save our own `observedCapabilities` to Storage and trigger sync if changed
  if (isMe(conversation.attributes)) {
    const newCapabilities = conversation.get('capabilities');

    let hasChanged = false;
    const observedCapabilities = {
      ...itemStorage.get('observedCapabilities'),
    };
    const newKeys = new Array<string>();
    for (const key of OBSERVED_CAPABILITY_KEYS) {
      // Already reported
      if (observedCapabilities[key]) {
        continue;
      }

      if (newCapabilities?.[key]) {
        if (!pastCapabilities?.[key]) {
          hasChanged = true;
          newKeys.push(key);
        }
        observedCapabilities[key] = true;
      }
    }

    await itemStorage.put('observedCapabilities', observedCapabilities);
    if (hasChanged && !window.ConversationController.doWeHaveOtherDevices()) {
      log.info(`${logId}: We have no other devices; not sending fetch profile`);
    } else if (hasChanged) {
      log.info(
        'getProfile: detected a capability flip, sending fetch profile',
        newKeys
      );
      await singleProtoJobQueue.add(
        MessageSender.getFetchLocalProfileSyncMessage()
      );
    }
  }
}

function updateBadges(
  conversation: ConversationModel,
  badges: ReadonlyArray<BadgeType>
): void {
  if (badges.length) {
    window.reduxActions.badges.updateOrCreate(badges);
    conversation.set({
      badges: badges.map(badge => ({
        id: badge.id,
        ...('expiresAt' in badge
          ? {
              expiresAt: badge.expiresAt,
              isVisible: badge.isVisible,
            }
          : {}),
      })),
    });

    // Refresh visible megaphones, since badges may affect conditionals
    if (isMe(conversation.attributes)) {
      drop(runMegaphoneCheck());
    }
  } else {
    conversation.set({ badges: undefined });
  }
}

export function isProfilesV2Enabled(): boolean {
  return isFeaturedEnabledNoRedux({
    betaKey: 'desktop.profilesV2.beta',
    prodKey: 'desktop.profilesV2.prod',
  });
}

/** Whether to re-upload our own profile as v2 */
function isProfilesV2MigrationEnabled(): boolean {
  return (
    isProfilesV2Enabled() &&
    isFeaturedEnabledNoRedux({
      betaKey: 'desktop.profilesV2.migration.beta',
      prodKey: 'desktop.profilesV2.migration.prod',
    })
  );
}

let ownProfileReupload: Promise<void> | null = null;

/**
 * Once a fetch shows our profile has no v2 data, write it again so it's
 * stored as v2. Contacts only get etags for v2 profiles.
 */
function maybeReuploadOwnProfileAsV2(
  conversation: ConversationModel,
  fetched: FetchedProfile,
  logId: string
): void {
  if (
    fetched.v2DataHash != null ||
    ownProfileReupload != null ||
    !isProfilesV2MigrationEnabled()
  ) {
    return;
  }

  log.info(`${logId}: our profile has no v2 data, writing it again`);
  ownProfileReupload = (async () => {
    try {
      await writeProfile(getConversation(conversation), {
        keepAvatar: true,
        reupload: false,
      });
    } catch (error) {
      log.warn(
        `${logId}: failed to write our profile as v2`,
        Errors.toLogFormat(error)
      );
    } finally {
      ownProfileReupload = null;
    }
  })();
}

function toCapabilities(
  capabilities: ReadonlySet<DeviceCapability>
): CapabilitiesType {
  return {
    attachmentBackfill: capabilities.has('attachmentBackfill'),
    replyPrivately: capabilities.has('replyPrivately'),
    usernameChangeSyncMessage: capabilities.has('usernameChangeSyncMessage'),
    adminRemoveAndDelete: capabilities.has('adminRemoveAndDelete'),
  };
}

function mapProfileV2Error(error: unknown): unknown {
  if (
    error instanceof LibSignalErrorBase &&
    (error.is(ErrorCode.IoError) || error.is(ErrorCode.ChatServiceInactive))
  ) {
    // HTTPError turns code 0 into -1, which makes the queue stop when offline
    return new HTTPError(`getProfileV2: ${error.message}`, {
      code: 0,
      headers: {},
    });
  }
  if (
    error instanceof LibSignalErrorBase &&
    error.is(ErrorCode.RateLimitedError)
  ) {
    return new HTTPError('getProfileV2: libsignal threw RateLimitedError', {
      code: 429,
      headers: { 'retry-after': error.retryAfterSecs.toString() },
    });
  }
  return error;
}

async function getGroupSendToken(
  groupId: string,
  serviceId: ServiceIdString,
  logId: string
): Promise<GroupSendToken | null> {
  log.info(`${logId}: fetching group endorsements`);
  let result = await maybeCreateGroupSendEndorsementState(groupId, false);

  if (result.state == null && result.didRefreshGroupState) {
    result = await maybeCreateGroupSendEndorsementState(groupId, true);
  }

  return result.state?.buildToken(new Set([serviceId])) ?? null;
}

/** Access key or unrestricted access, else a group send token, as REST fetches do */
async function getCapabilitiesAuth(
  unrestrictedUnidentifiedAccess: boolean,
  accessKey: string | null,
  groupId: string | null,
  ignoreGroupSendToken: boolean,
  aci: AciString,
  logId: string
): Promise<PublicCapabilitiesAuth | null> {
  if (unrestrictedUnidentifiedAccess) {
    return 'unrestricted';
  }
  if (accessKey != null) {
    return { accessKey: Bytes.fromBase64(accessKey) };
  }
  if (groupId == null || ignoreGroupSendToken) {
    return null;
  }
  const groupSendToken = await getGroupSendToken(groupId, aci, logId);
  if (groupSendToken == null) {
    return null;
  }
  return new GroupSendFullToken(groupSendToken);
}

function getProfileStateHash(
  conversation: ConversationModel
): Uint8Array<ArrayBuffer> {
  const state = ProfileEtagState.fromAttributes(
    conversation.attributes,
    getAvatarCdnUrlPrefixes()
  );
  return sha256(ProfileEtagState.encode(state));
}

async function getUsableProfileEtag(
  conversation: ConversationModel,
  profileKeyVersion: string
): Promise<Uint8Array<ArrayBuffer> | null> {
  const profileEtag = await DataReader.getProfileEtag(conversation.id);
  if (
    profileEtag == null ||
    !ProfileEtagState.isEtagUsable(
      profileEtag,
      profileKeyVersion,
      getProfileStateHash(conversation)
    )
  ) {
    return null;
  }
  return profileEtag.etag;
}

async function updateOwnCapabilitiesAndBadges(
  conversation: ConversationModel,
  updatesUrl: string,
  logId: string
): Promise<void> {
  try {
    const capabilities = await getAccountCapabilities();
    await updateCapabilities(
      conversation,
      { capabilities: toCapabilities(capabilities) },
      logId
    );
  } catch (error) {
    log.warn(
      `${logId}: Failed to fetch our capabilities`,
      Errors.toLogFormat(error)
    );
  }

  try {
    const entitlements = await getAccountEntitlements();
    const badges = await getBadgesFromConfiguration(
      entitlements.badges.map(entitlement => entitlement.badgeId),
      entitlements.badges,
      updatesUrl
    );
    if (badges != null) {
      updateBadges(conversation, badges);
    }
  } catch (error) {
    log.warn(`${logId}: Failed to fetch our badges`, Errors.toLogFormat(error));
  }
}

async function updatePublicCapabilities(
  conversation: ConversationModel,
  aci: AciString,
  capabilitiesAuth: PublicCapabilitiesAuth | null,
  logId: string
): Promise<void> {
  if (capabilitiesAuth == null) {
    return;
  }
  try {
    const capabilities = await getPublicCapabilities(aci, capabilitiesAuth);
    await updateCapabilities(
      conversation,
      { capabilities: toCapabilities(capabilities) },
      logId
    );
  } catch (error) {
    log.warn(
      `${logId}: Failed to fetch capabilities`,
      Errors.toLogFormat(error)
    );
  }
}

/** Only for requests with a profile key and an ACI; everything else stays on REST */
async function doGetProfileV2(
  conversation: ConversationModel,
  groupId: string | null,
  {
    aci,
    profileKey: profileKeyBase64,
    profileKeyVersion,
    accessKey,
  }: {
    aci: AciString;
    profileKey: string;
    profileKeyVersion: string;
    accessKey: string | null;
  },
  {
    ignoreProfileKey,
    ignoreGroupSendToken,
  }: { ignoreProfileKey: boolean; ignoreGroupSendToken: boolean },
  logId: string
): Promise<void> {
  const { updatesUrl } = window.SignalContext.config;
  strictAssert(
    typeof updatesUrl === 'string',
    `${logId}: expected updatesUrl to be a defined string`
  );

  const profileKeyBytes = Bytes.fromBase64(profileKeyBase64);
  const lastProfile = conversation.get('lastProfile');

  let result: ProfileV2Result;
  try {
    result = await getProfileV2IfChanged({
      aci,
      profileKey: new ProfileKey(profileKeyBytes),
      auth:
        accessKey != null ? { accessKey: Bytes.fromBase64(accessKey) } : null,
      etag: await getUsableProfileEtag(conversation, profileKeyVersion),
    });
  } catch (error) {
    if (
      error instanceof LibSignalErrorBase &&
      error.is(ErrorCode.RequestUnauthorized)
    ) {
      log.warn(`${logId}: Unauthorized (v2)`);
      if (accessKey != null && !isMe(conversation.attributes)) {
        if (conversation.get('sealedSender') !== SEALED_SENDER.DISABLED) {
          conversation.set({ sealedSender: SEALED_SENDER.DISABLED });
        }
        return doGetProfile(conversation, groupId, {
          ignoreProfileKey: true,
          ignoreGroupSendToken,
        });
      }
      return;
    }

    if (
      error instanceof LibSignalErrorBase &&
      error.is(ErrorCode.ProfileNotFound)
    ) {
      // Covers both a missing account and a missing version (stale key).
      log.info(`${logId}: Profile not found (v2); checking account existence`);
      const doesAccountExist = await checkAccountExistence(aci);
      if (!doesAccountExist) {
        conversation.setUnregistered();
        conversation.set({ profileLastFetchedAt: Date.now() });
        return;
      }
      conversation.set({ profileLastFetchedAt: Date.now() });
      if (isMe(conversation.attributes)) {
        return;
      }
      if (ignoreProfileKey) {
        // Versions are only deleted when the account re-registers, so the last
        // working key won't work again.
        conversation.set({ lastProfile: undefined });
      }
      // An older key or an unversioned fetch still refreshes the identity key
      return doGetProfile(conversation, groupId, {
        ignoreProfileKey: true,
        ignoreGroupSendToken,
      });
    }

    if (
      error instanceof LibSignalErrorBase &&
      error.is(ErrorCode.ProfileCantBeDecoded)
    ) {
      if (isMe(conversation.attributes)) {
        throw new ProfileDecryptError(error.message);
      }
      // A malformed field fails the whole profile, but an unversioned fetch
      // still refreshes the identity key and sealed sender
      log.warn(`${logId}: Profile can't be decoded (v2)`);
      return doGetProfile(conversation, groupId, {
        ignoreProfileKey: true,
        ignoreGroupSendToken,
        ignoreLastProfile: true,
      });
    }

    throw mapProfileV2Error(error);
  }

  let isSuccessfullyDecrypted: boolean;
  if (result.type === 'unchanged') {
    log.info(`${logId}: Profile unchanged (v2)`);
    // Retries a deferred or failed avatar download
    const remoteAvatarUrl = conversation.get('remoteAvatarUrl');
    isSuccessfullyDecrypted =
      remoteAvatarUrl == null ||
      (await updateProfileAvatarV2(
        conversation,
        remoteAvatarUrl,
        profileKeyBytes,
        logId
      ));
  } else {
    isSuccessfullyDecrypted = await updateFromFetchedProfileV2(
      conversation,
      aci,
      result.profile,
      profileKeyBytes,
      updatesUrl,
      logId
    );
  }

  // Step #: Capabilities come from their own APIs, since v2 profiles don't
  // carry them. Our badges also need expiration and visibility.
  if (isMe(conversation.attributes)) {
    await updateOwnCapabilitiesAndBadges(conversation, updatesUrl, logId);
  } else {
    const capabilitiesAuth = await getCapabilitiesAuth(
      conversation.get('sealedSender') === SEALED_SENDER.UNRESTRICTED,
      accessKey,
      groupId,
      ignoreGroupSendToken,
      aci,
      logId
    );
    await updatePublicCapabilities(conversation, aci, capabilitiesAuth, logId);
  }

  conversation.set({ profileLastFetchedAt: Date.now() });

  if (isSuccessfullyDecrypted) {
    await conversation.updateLastProfile(lastProfile, {
      profileKey: profileKeyBase64,
      profileKeyVersion,
    });
  }

  await DataWriter.updateConversation(conversation.attributes);

  if (result.type === 'unchanged') {
    return;
  }

  const { etag } = result.profile;
  await DataWriter.setProfileEtag(
    conversation.id,
    etag != null
      ? {
          etag,
          profileKeyVersion,
          stateHash: getProfileStateHash(conversation),
        }
      : null
  );

  if (isMe(conversation.attributes)) {
    maybeReuploadOwnProfileAsV2(conversation, result.profile, logId);
  }
}

/** Returns false if the avatar couldn't be decrypted */
async function updateFromFetchedProfileV2(
  conversation: ConversationModel,
  aci: AciString,
  fetched: FetchedProfile,
  profileKeyBytes: Uint8Array<ArrayBuffer>,
  updatesUrl: string,
  logId: string
): Promise<boolean> {
  const { profile } = fetched;

  // Step #: Save `identityKey` to SignalProtocolStore
  await updateIdentityKey(fetched.identityKey.serialize(), aci);

  // Step #: Updating `sealedSender` based on the successful response
  const fingerprint = fetched.unidentifiedAccessKeyFingerprint;
  updateSealedSender(
    conversation,
    {
      unidentifiedAccess:
        fingerprint != null ? Bytes.toBase64(fingerprint) : undefined,
      unrestrictedUnidentifiedAccess: fetched.unrestrictedUnidentifiedAccess,
    },
    logId
  );

  // Step #: Save `about`, `aboutEmoji` and `phoneNumberSharing`. libsignal
  // decrypted them with the request's key, as it did the name and avatar.
  conversation.set({
    about: profile.about !== '' ? profile.about : undefined,
    aboutEmoji:
      profile.aboutEmoji !== ''
        ? Emoji.unsafeCastMaybeInvalidStringToVariant(profile.aboutEmoji)
        : undefined,
    sharingPhoneNumber: profile.phoneNumberSharing ?? undefined,
  });

  // Step #: Our own badges come from our entitlements instead
  if (!isMe(conversation.attributes)) {
    const badges = await getBadgesFromConfiguration(
      profile.badgeIds,
      null,
      updatesUrl
    );
    if (badges != null) {
      updateBadges(conversation, badges);
    }
  }

  // Step #: Save profile name. An empty given name was either never set or
  // failed validation, so it keeps the name we have. v1 allowed family names
  // over the v2 limit, which libsignal blanks, so we keep one of those too.
  const storedFamilyName = conversation.get('profileFamilyName') ?? '';
  const isFamilyNameBlanked =
    fetched.v2DataHash == null &&
    profile.familyName === '' &&
    isProfileFieldTooLong('familyName', storedFamilyName);
  const familyName = isFamilyNameBlanked
    ? storedFamilyName
    : profile.familyName;
  if (profile.givenName !== '') {
    await conversation.setProfileName(
      profile.givenName,
      familyName !== '' ? familyName : undefined
    );
  }

  // Step #: Save avatar
  return updateProfileAvatarV2(
    conversation,
    profile.avatar,
    profileKeyBytes,
    logId
  );
}

/** Returns false if the avatar couldn't be decrypted */
async function updateProfileAvatarV2(
  conversation: ConversationModel,
  avatarUrl: string | null,
  profileKeyBytes: Uint8Array<ArrayBuffer>,
  logId: string
): Promise<boolean> {
  try {
    await conversation.setAndMaybeFetchProfileAvatar({
      avatarUrl,
      decryptionKey: profileKeyBytes,
    });
  } catch (error) {
    if (error instanceof HTTPError) {
      if (error.code === 403 || error.code === 404) {
        log.warn(`${logId}: Profile avatar is missing (${error.code})`);
      } else {
        log.warn(`${logId}: Failed to fetch profile avatar (${error.code})`);
      }
      return true;
    }
    log.warn(
      `${logId}: Failed to decrypt profile avatar`,
      Errors.toLogFormat(error)
    );
    return false;
  }
  return true;
}

export type UpdateIdentityKeyOptionsType = Readonly<{
  noOverwrite?: boolean;
}>;

export async function updateIdentityKey(
  identityKey: Uint8Array<ArrayBuffer>,
  serviceId: ServiceIdString,
  { noOverwrite = false }: UpdateIdentityKeyOptionsType = {}
): Promise<boolean> {
  if (!Bytes.isNotEmpty(identityKey)) {
    return false;
  }

  // Saving an unchanged key would record it as received, and emit a key change
  // after a message under a retired key.
  const existingKey = await signalProtocolStore.loadIdentityKey(serviceId);
  if (existingKey && constantTimeEqual(existingKey, identityKey)) {
    return false;
  }

  const saveOutcome = await signalProtocolStore.saveIdentity(
    new Address(serviceId, 1),
    identityKey,
    false,
    { noOverwrite }
  );
  const changed = saveOutcome === IdentityChange.ReplacedExisting;
  if (changed) {
    log.info(`updateIdentityKey(${serviceId}): changed`);
    // save identity will close all sessions except for .1, so we
    // must close that one manually.
    const ourAci = itemStorage.user.getCheckedAci();
    await signalProtocolStore.archiveSession(
      new QualifiedAddress(ourAci, new Address(serviceId, 1))
    );
  }

  return changed;
}
