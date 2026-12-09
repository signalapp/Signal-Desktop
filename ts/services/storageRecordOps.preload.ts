// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import lodash, { isNumber, omit, partition, without } from 'lodash';

import { ServiceId } from '@signalapp/libsignal-client';
import { MuteExpiration } from '@signalapp/types';

import { uuidToBytes, bytesToUuid } from '../util/uuidToBytes.std.ts';
import {
  constantTimeEqual,
  deriveMasterKeyFromGroupV1,
} from '../Crypto.node.ts';
import * as Bytes from '../Bytes.std.ts';
import {
  deriveGroupFields,
  waitThenMaybeUpdateGroup,
  waitThenRespondToGroupV2Migration,
} from '../groups.preload.ts';
import { assertDev, strictAssert } from '../util/assert.std.ts';
import { dropNull } from '../util/dropNull.std.ts';
import { normalizeProfileName } from '../util/normalizeProfileName.std.ts';
import { missingCaseError } from '../util/missingCaseError.std.ts';
import { resolveLegacyNotifyForMentionsIfMuted } from '../util/notifyWhileMuted.std.ts';
import { isNotNil } from '../util/isNotNil.std.ts';
import {
  PhoneNumberSharingMode,
  parsePhoneNumberSharingMode,
} from '../types/PhoneNumberSharingMode.std.ts';
import type { UnreadCountBadgeType } from '../types/StorageKeys.std.ts';
import { STORAGE_KEY_DEFAULTS } from '../types/StorageKeys.std.ts';
import {
  PhoneNumberDiscoverability,
  parsePhoneNumberDiscoverability,
} from '../util/phoneNumberDiscoverability.std.ts';
import { arePinnedConversationsEqual } from '../util/arePinnedConversationsEqual.node.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import {
  getSafeLongFromTimestamp,
  getTimestampFromLong,
} from '../util/timestampLongUtils.std.ts';
import { canHaveUsername } from '../util/getTitle.dom.ts';
import {
  get as getUniversalExpireTimer,
  set as setUniversalExpireTimer,
} from '../util/universalExpireTimer.dom.ts';
import {
  isDirectConversation,
  isGroupV1,
  isGroupV2,
} from '../util/whatTypeOfConversation.dom.ts';
import { DurationInSeconds } from '../util/durations/index.std.ts';
import * as preferredReactionEmoji from '../reactions/preferredReactionEmoji.std.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { normalizeStoryDistributionId } from '../types/StoryDistributionId.std.ts';
import type { StoryDistributionIdString } from '../types/StoryDistributionId.std.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';
import { ServiceIdKind, normalizeServiceId } from '../types/ServiceId.std.ts';
import { isAciString } from '../util/isAciString.std.ts';
import { isReservedServiceId } from '../types/ReservedConversations.std.ts';
import * as Stickers from '../types/Stickers.preload.ts';
import type {
  StoryDistributionWithMembersType,
  StickerPackInfoType,
} from '../sql/Interface.std.ts';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import { MY_STORY_ID, StorySendMode } from '../types/Stories.std.ts';
import { findAndDeleteOnboardingStoryIfExists } from '../util/findAndDeleteOnboardingStoryIfExists.preload.ts';
import { downloadOnboardingStory } from '../util/downloadOnboardingStory.preload.ts';
import { drop } from '../util/drop.std.ts';
import { redactExtendedStorageID } from '../util/privacy.node.ts';
import type {
  CallLinkRecord,
  DefunctCallLinkType,
  PendingCallLinkType,
} from '../types/CallLink.std.ts';
import {
  callLinkFromRecord,
  fromRootKeyBytes,
  getRoomIdFromRootKeyString,
  toRootKeyBytes,
} from '../util/callLinksRingrtc.node.ts';
import { fromAdminKeyBytes, toAdminKeyBytes } from '../util/callLinks.std.ts';
import { isOlderThan } from '../util/timestamp.std.ts';
import { getMessageQueueTime } from '../util/getMessageQueueTime.std.ts';
import { callLinkRefreshJobQueue } from '../jobs/callLinkRefreshJobQueue.preload.ts';
import {
  generateBackupsSubscriberData,
  saveBackupsSubscriberData,
  saveBackupTier,
} from '../util/backupSubscriptionData.preload.ts';
import {
  toAciObject,
  toPniObject,
  toServiceIdObject,
  fromServiceIdBinaryOrString,
  fromAciUuidBytesOrString,
  fromPniUuidBytesOrUntaggedString,
} from '../util/ServiceId.node.ts';
import {
  getLinkPreviewSetting,
  getReadReceiptSetting,
  getSealedSenderIndicatorSetting,
  getTypingIndicatorSetting,
} from '../util/Settings.dom.ts';
import { MessageRequestResponseSource } from '../types/MessageRequestResponseEvent.std.ts';
import type { ChatFolder, ChatFolderId } from '../types/ChatFolder.std.ts';
import {
  CHAT_FOLDER_DELETED_POSITION,
  ChatFolderType,
} from '../types/ChatFolder.std.ts';
import {
  deriveGroupID,
  deriveGroupSecretParams,
} from '../util/zkgroup.node.ts';
import { chatFolderCleanupService } from './expiring/chatFolderCleanupService.dom.ts';
import { signalProtocolStore } from '../SignalProtocolStore.preload.ts';
import type {
  NotificationProfileOverride,
  NotificationProfileType,
} from '../types/NotificationProfile.std.ts';
import {
  DEFAULT_PROFILE_COLOR,
  fromDayOfWeekArray,
  redactNotificationProfileId,
  toDayOfWeekArray,
} from '../types/NotificationProfile.std.ts';
import {
  generateNotificationProfileId,
  normalizeNotificationProfileId,
} from '../types/NotificationProfile-node.node.ts';
import * as Errors from '../types/errors.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { onHasStoriesDisabledChange } from '../textsecure/WebAPI.preload.ts';
import {
  getProfileAvatarPath,
  getProfileAvatarUrl,
  getProfileAvatarUrlFromRecord,
} from '../util/profileAvatarUrl.preload.ts';
import { keyTransparency } from './keyTransparency.preload.ts';
import { toNumber } from '../util/toNumber.std.ts';
import { isKnownProtoEnumMember } from '../util/isKnownProtoEnumMember.std.ts';
import { Emoji } from '@signalapp/emoji';
import { getOurAddress } from '../util/sendToGroup.preload.ts';
import { QualifiedAddress } from '../types/QualifiedAddress.std.ts';
import { callLinkCleanupService } from './expiring/callLinkCleanupService.dom.ts';
import { defunctCallLinkCleanupService } from './expiring/defunctCallLinkCleanupService.dom.ts';
import {
  installFavoriteSticker,
  uninstallFavoriteSticker,
} from '../util/stickers.preload.ts';

const { isEqual } = lodash;

const log = createLogger('storageRecordOps');

const MY_STORY_BYTES = uuidToBytes(MY_STORY_ID);

type RecordClass =
  | Proto.AccountRecord.Params
  | Proto.ContactRecord.Params
  | Proto.GroupV1Record.Params
  | Proto.GroupV2Record.Params;

export type MergeResultType = Readonly<{
  shouldDrop?: boolean;
  conversation?: ConversationModel;
  needsProfileFetch?: boolean;
  updatedConversations?: ReadonlyArray<ConversationModel>;
  oldStorageID?: string | null;
  oldStorageVersion?: number | null;
  details: ReadonlyArray<string>;
}>;

function makeBigInt(value: number | undefined): bigint | undefined {
  if (!isNumber(value)) {
    return undefined;
  }

  return BigInt(value);
}
function toRecordVerified(verified: number): Proto.ContactRecord.IdentityState {
  const VERIFIED_ENUM = signalProtocolStore.VerifiedStatus;
  const STATE_ENUM = Proto.ContactRecord.IdentityState;

  switch (verified) {
    case VERIFIED_ENUM.VERIFIED:
      return STATE_ENUM.VERIFIED;
    case VERIFIED_ENUM.UNVERIFIED:
      return STATE_ENUM.UNVERIFIED;
    default:
      return STATE_ENUM.DEFAULT;
  }
}

function fromRecordVerified(
  verified: Proto.ContactRecord['identityState']
): number {
  const VERIFIED_ENUM = signalProtocolStore.VerifiedStatus;
  const STATE_ENUM = Proto.ContactRecord.IdentityState;

  switch (verified) {
    case STATE_ENUM.VERIFIED:
      return VERIFIED_ENUM.VERIFIED;
    case STATE_ENUM.UNVERIFIED:
      return VERIFIED_ENUM.UNVERIFIED;
    default:
      return VERIFIED_ENUM.DEFAULT;
  }
}

function toOptionalBool(value: boolean | undefined): Proto.OptionalBool {
  if (value === true) {
    return Proto.OptionalBool.ENABLED;
  }
  if (value === false) {
    return Proto.OptionalBool.DISABLED;
  }
  return Proto.OptionalBool.UNSET;
}

function fromOptionalBool(
  value: Proto.$NullableOptionalBool | null | undefined
): boolean | undefined {
  switch (value) {
    case Proto.OptionalBool.ENABLED:
      return true;
    case Proto.OptionalBool.DISABLED:
      return false;
    default:
      return undefined;
  }
}

function fromAvatarColor(
  color: (
    | Proto.ContactRecord
    | Proto.GroupV2Record
    | Proto.AccountRecord
  )['avatarColor']
): string | undefined {
  switch (color) {
    case Proto.AvatarColor.A100:
      return 'A100';
    case Proto.AvatarColor.A110:
      return 'A110';
    case Proto.AvatarColor.A120:
      return 'A120';
    case Proto.AvatarColor.A130:
      return 'A130';
    case Proto.AvatarColor.A140:
      return 'A140';
    case Proto.AvatarColor.A150:
      return 'A150';
    case Proto.AvatarColor.A160:
      return 'A160';
    case Proto.AvatarColor.A170:
      return 'A170';
    case Proto.AvatarColor.A180:
      return 'A180';
    case Proto.AvatarColor.A190:
      return 'A190';
    case Proto.AvatarColor.A200:
      return 'A200';
    case Proto.AvatarColor.A210:
      return 'A210';
    case undefined:
    case null:
      return undefined;
    default:
      // Default value for proto
      return 'A100';
  }
}

function applyAvatarColor(
  conversation: ConversationModel,
  protoColor: (
    | Proto.ContactRecord
    | Proto.GroupV2Record
    | Proto.AccountRecord
  )['avatarColor']
): void {
  conversation.set({
    colorFromPrimary: dropNull(protoColor as number),
    color: fromAvatarColor(protoColor) ?? conversation.get('color'),
  });
}

// Conversation stores a base64-encoded storageUnknownFields field
function addUnknownFieldsToConversation(
  record: RecordClass,
  conversation: ConversationModel,
  details: Array<string>
): void {
  if (record.$unknown) {
    details.push('adding unknown fields');
    conversation.set({
      storageUnknownFields: Bytes.toBase64(Bytes.concatenate(record.$unknown)),
    });
  } else if (conversation.get('storageUnknownFields')) {
    // If the record doesn't have unknown fields attached but we have them
    // saved locally then we need to clear it out
    details.push('clearing unknown fields');
    conversation.set({ storageUnknownFields: undefined });
  }
}

function conversationUnknownFieldsToRecord(
  conversation: ConversationModel
): Array<Uint8Array<ArrayBuffer>> | null {
  const storageUnknownFields = conversation.get('storageUnknownFields');
  if (storageUnknownFields == null) {
    return null;
  }
  log.info(
    'storageService.applyUnknownFields: Applying unknown fields for',
    conversation.idForLogging()
  );
  return [Bytes.fromBase64(storageUnknownFields)];
}

// Other records save a UInt8Array to the database
function toStorageUnknownFields(
  unknownFields: ReadonlyArray<Uint8Array<ArrayBuffer>> | undefined
): Uint8Array<ArrayBuffer> | null {
  if (!unknownFields) {
    return null;
  }

  return Bytes.concatenate(unknownFields);
}
function fromStorageUnknownFields(
  storageUnknownFields: Uint8Array<ArrayBuffer> | null | undefined
): Array<Uint8Array<ArrayBuffer>> | null {
  if (storageUnknownFields == null) {
    return null;
  }

  return [storageUnknownFields];
}

export async function toContactRecord(
  conversation: ConversationModel
): Promise<Proto.ContactRecord.Params> {
  const aci = conversation.getAci();
  const username = conversation.get('username');
  const ourID = window.ConversationController.getOurConversationId();
  // If we don't have an ACI, then serviceId might be a PNI.
  const pni = conversation.getPni() ?? conversation.getServiceIdAsPni();
  const e164 = conversation.get('e164');

  const profileKey = conversation.get('profileKey');
  const serviceId = aci ?? pni;
  const nicknameGivenName = conversation.get('nicknameGivenName');
  const nicknameFamilyName = conversation.get('nicknameFamilyName');
  const sharedGivenName = conversation.get('sharedGivenName');
  const sharedFamilyName = conversation.get('sharedFamilyName');
  const hideStory = conversation.get('hideStory');

  let identityKey: Uint8Array<ArrayBuffer> | null = null;
  let identityState: Proto.ContactRecord.IdentityState | null = null;
  if (serviceId != null) {
    const identityRecord =
      await signalProtocolStore.getOrMigrateIdentityRecord(serviceId);
    if (identityRecord != null) {
      identityKey = identityRecord.publicKey;
      if (identityRecord.verified) {
        identityState = toRecordVerified(identityRecord.verified);
      }
    }
  }

  const blockedServiceId = serviceId
    ? itemStorage.blocked.getBlockedServiceIds().get(serviceId)
    : undefined;
  const blockedE164 = e164
    ? itemStorage.blocked.getBlockedNumbers().get(e164)
    : undefined;

  return {
    e164: e164 ?? null,
    aciBinary: aci ? toAciObject(aci).getRawUuidBytes() : null,
    aci: null,
    pniBinary: pni ? toPniObject(pni).getRawUuidBytes() : null,
    pni: null,
    username:
      username && canHaveUsername(conversation.attributes, ourID)
        ? username
        : null,
    identityKey,
    identityState,
    pniSignatureVerified: conversation.get('pniSignatureVerified') ?? false,
    profileKey: profileKey ? Bytes.fromBase64(profileKey) : null,
    givenName: conversation.get('profileName') || null,
    familyName: conversation.get('profileFamilyName') || null,
    sharedName:
      sharedGivenName || sharedFamilyName
        ? { given: sharedGivenName || null, family: sharedFamilyName || null }
        : null,
    nickname:
      nicknameGivenName || nicknameFamilyName
        ? {
            given: nicknameGivenName || null,
            family: nicknameFamilyName || null,
          }
        : null,
    note: conversation.get('note') || null,
    systemGivenName: conversation.get('systemGivenName') || null,
    systemFamilyName: conversation.get('systemFamilyName') || null,
    systemNickname: conversation.get('systemNickname') || null,
    blocked: Boolean(blockedServiceId || blockedE164),
    blockedAtTimestamp:
      makeBigInt(blockedServiceId?.blockedAt) ??
      makeBigInt(blockedE164?.blockedAt) ??
      null,
    hidden: conversation.get('removalStage') !== undefined,
    whitelisted: Boolean(conversation.get('profileSharing')),
    archived: Boolean(conversation.get('isArchived')),
    markedUnread: Boolean(conversation.get('markedUnread')),
    mutedUntilTimestamp: MuteExpiration.toProto(
      conversation.get('muteExpiresAt')
    ),
    notifyForCallsIfMuted: toOptionalBool(
      conversation.get('notifyForCallsIfMuted')
    ),
    showUnreadReminders: toOptionalBool(
      conversation.get('showUnreadReminders')
    ),
    avatarColor: conversation.get('colorFromPrimary') ?? null,
    hideStory: hideStory ?? null,
    unregisteredAtTimestamp: getSafeLongFromTimestamp(
      conversation.get('firstUnregisteredAt')
    ),
    $unknown: conversationUnknownFieldsToRecord(conversation),
  };
}

export function toAccountRecord({
  ourConversation,
  signalConversation,
  notificationProfileSyncDisabled,
}: {
  ourConversation: ConversationModel;
  signalConversation: ConversationModel;
  notificationProfileSyncDisabled: boolean;
}): Proto.AccountRecord.Params {
  const PHONE_NUMBER_SHARING_MODE_ENUM =
    Proto.AccountRecord.PhoneNumberSharingMode;
  const localPhoneNumberSharingMode = parsePhoneNumberSharingMode(
    itemStorage.get('phoneNumberSharingMode')
  );
  let phoneNumberSharingMode: Proto.AccountRecord.PhoneNumberSharingMode;
  switch (localPhoneNumberSharingMode) {
    case PhoneNumberSharingMode.Everybody:
      phoneNumberSharingMode = PHONE_NUMBER_SHARING_MODE_ENUM.EVERYBODY;
      break;
    case PhoneNumberSharingMode.ContactsOnly:
    case PhoneNumberSharingMode.Nobody:
      phoneNumberSharingMode = PHONE_NUMBER_SHARING_MODE_ENUM.NOBODY;
      break;
    default:
      throw missingCaseError(localPhoneNumberSharingMode);
  }

  const localUnreadCountBadgeType = itemStorage.get(
    'unreadCountBadgeType',
    STORAGE_KEY_DEFAULTS.unreadCountBadgeType
  );
  let unreadBadgeType: Proto.AccountRecord.UnreadBadgeType;
  switch (localUnreadCountBadgeType) {
    case 'unread-messages':
      unreadBadgeType = Proto.AccountRecord.UnreadBadgeType.UNREAD_MESSAGES;
      break;
    case 'unread-chats':
      unreadBadgeType = Proto.AccountRecord.UnreadBadgeType.UNREAD_CHATS;
      break;
    default:
      throw missingCaseError(localUnreadCountBadgeType);
  }

  const phoneNumberDiscoverability = parsePhoneNumberDiscoverability(
    itemStorage.get('phoneNumberDiscoverability')
  );
  let unlistedPhoneNumber: boolean;
  switch (phoneNumberDiscoverability) {
    case PhoneNumberDiscoverability.Discoverable:
      unlistedPhoneNumber = false;
      break;
    case PhoneNumberDiscoverability.NotDiscoverable:
      unlistedPhoneNumber = true;
      break;
    default:
      throw missingCaseError(phoneNumberDiscoverability);
  }

  const pinnedConversations = itemStorage
    .get('pinnedConversationIds', new Array<string>())
    .map((id): Proto.AccountRecord.PinnedConversation.Params | undefined => {
      const pinnedConversation = window.ConversationController.get(id);

      if (!pinnedConversation) {
        return undefined;
      }

      if (pinnedConversation.id === signalConversation.id) {
        return {
          identifier: {
            releaseNotes: {},
          },
        };
      }

      if (pinnedConversation.get('type') === 'private') {
        const serviceId = pinnedConversation.getServiceId();
        return {
          identifier: {
            contact: {
              serviceIdBinary:
                serviceId == null
                  ? null
                  : toServiceIdObject(serviceId).getServiceIdBinary(),
              serviceId: null,
              e164: pinnedConversation.get('e164') ?? null,
            },
          },
        };
      }
      if (isGroupV1(pinnedConversation.attributes)) {
        const groupId = pinnedConversation.get('groupId');
        if (!groupId) {
          throw new Error(
            'toAccountRecord: trying to pin a v1 Group without groupId'
          );
        }
        return {
          identifier: {
            legacyGroupId: Bytes.fromBinary(groupId),
          },
        };
      }
      if (isGroupV2(pinnedConversation.attributes)) {
        const masterKey = pinnedConversation.get('masterKey');
        if (!masterKey) {
          throw new Error(
            'toAccountRecord: trying to pin a v2 Group without masterKey'
          );
        }
        return {
          identifier: {
            groupMasterKey: Bytes.fromBase64(masterKey),
          },
        };
      }
      return undefined;
    })
    .filter(isNotNil);

  // Username link
  let usernameLink: Proto.AccountRecord.UsernameLink.Params | null = null;
  {
    const color = itemStorage.get('usernameLinkColor');
    const linkData = itemStorage.get('usernameLink');

    if (linkData?.entropy.length && linkData?.serverId.length) {
      usernameLink = {
        color: color ?? null,
        entropy: linkData.entropy,
        serverId: linkData.serverId,
      };
    }
  }

  const areWePrimaryDevice = window.ConversationController.areWePrimaryDevice();
  const override =
    notificationProfileSyncDisabled && !areWePrimaryDevice
      ? itemStorage.get('notificationProfileOverrideFromPrimary')
      : itemStorage.get('notificationProfileOverride');

  let notificationProfileManualOverride: Proto.AccountRecord.NotificationProfileManualOverride.Params | null =
    null;
  if (override?.disabledAtMs && override?.disabledAtMs > 0) {
    notificationProfileManualOverride = {
      override: {
        disabledAtTimestampMs: BigInt(override.disabledAtMs),
      },
    };
  } else if (override?.enabled) {
    const { profileId, endsAtMs } = override.enabled;

    notificationProfileManualOverride = {
      override: {
        enabled: {
          id: Bytes.fromHex(profileId),
          endAtTimestampMs: endsAtMs && endsAtMs > 0 ? BigInt(endsAtMs) : null,
        },
      },
    };
  }

  const profileKey = ourConversation.get('profileKey');
  const storyViewReceiptsEnabled = itemStorage.get('storyViewReceiptsEnabled');
  const backupTier = itemStorage.get('backupTier');

  const subscriberId = itemStorage.get('subscriberId');
  const subscriberCurrencyCode = itemStorage.get('subscriberCurrencyCode');
  const donorSubscriptionManuallyCanceled = itemStorage.get(
    'donorSubscriptionManuallyCancelled'
  );

  const preferContactAvatars = itemStorage.get('preferContactAvatars');
  const rawPreferredReactionEmoji = itemStorage.get('preferredReactionEmoji');
  const universalExpireTimer = getUniversalExpireTimer();

  let storyViewReceiptsEnabledValue: Proto.AccountRecord.Params['storyViewReceiptsEnabled'];

  if (storyViewReceiptsEnabled !== undefined) {
    if (storyViewReceiptsEnabled) {
      storyViewReceiptsEnabledValue = Proto.OptionalBool.ENABLED;
    } else {
      storyViewReceiptsEnabledValue = Proto.OptionalBool.DISABLED;
    }
  } else {
    storyViewReceiptsEnabledValue = Proto.OptionalBool.UNSET;
  }

  const releaseNotesChatBlocked = signalConversation?.isBlocked() ?? null;
  const releaseNotesChatBlockedAt = releaseNotesChatBlocked
    ? itemStorage.blocked.whenWasReleaseNotesChatBlocked()
    : undefined;

  const avatar = itemStorage.get('avatarUrl') || null;
  const avatarUrl = avatar != null ? getProfileAvatarUrl(avatar) : null;
  const avatarUrlPath = avatar != null ? getProfileAvatarPath(avatar) : null;

  return {
    profileKey: profileKey ? Bytes.fromBase64(profileKey) : null,
    givenName: ourConversation.get('profileName') || null,
    familyName: ourConversation.get('profileFamilyName') || null,
    avatarUrlPath,
    avatarUrl,
    username: ourConversation.get('username') || null,
    noteToSelfArchived: Boolean(ourConversation.get('isArchived')),
    noteToSelfMarkedUnread: Boolean(ourConversation.get('markedUnread')),
    readReceipts: getReadReceiptSetting(),
    sealedSenderIndicators: getSealedSenderIndicatorSetting(),
    typingIndicators: getTypingIndicatorSetting(),
    linkPreviews: getLinkPreviewSetting(),
    payments: itemStorage.get('payments') ?? null,

    preferContactAvatars: preferContactAvatars ?? null,
    preferredReactionEmoji: preferredReactionEmoji.canBeSynced(
      rawPreferredReactionEmoji
    )
      ? rawPreferredReactionEmoji
      : null,

    universalExpireTimer: universalExpireTimer
      ? Number(universalExpireTimer)
      : null,

    phoneNumberSharingMode,
    unlistedPhoneNumber,
    pinnedConversations,

    donorSubscriberId: Bytes.isNotEmpty(subscriberId) ? subscriberId : null,
    donorSubscriberCurrencyCode:
      typeof subscriberCurrencyCode === 'string'
        ? subscriberCurrencyCode
        : null,
    donorSubscriptionManuallyCancelled:
      typeof donorSubscriptionManuallyCanceled === 'boolean'
        ? donorSubscriptionManuallyCanceled
        : null,

    backupSubscriberData: generateBackupsSubscriberData(),
    backupTier: backupTier != null ? BigInt(backupTier) : null,

    displayBadgesOnProfile: itemStorage.get('displayBadgesOnProfile') ?? null,
    keepMutedChatsArchived: itemStorage.get('keepMutedChatsArchived') ?? null,
    unreadBadgeType,

    notifyForCallsIfMuted: toOptionalBool(
      itemStorage.get('notifyForCallsIfMuted')
    ),
    notifyForMentionsIfMuted: toOptionalBool(
      itemStorage.get('notifyForMentionsIfMuted')
    ),
    notifyForRepliesIfMuted: toOptionalBool(
      itemStorage.get('notifyForRepliesIfMuted')
    ),
    notifyWhenContactJoins: toOptionalBool(
      itemStorage.get('notifyWhenContactJoins')
    ),
    showUnreadReminders: toOptionalBool(itemStorage.get('showUnreadReminders')),

    hasSetMyStoriesPrivacy: itemStorage.get('hasSetMyStoriesPrivacy') ?? null,
    hasViewedOnboardingStory:
      itemStorage.get('hasViewedOnboardingStory') ?? null,

    hasCompletedUsernameOnboarding:
      itemStorage.get('hasCompletedUsernameOnboarding') ?? null,

    hasSeenGroupStoryEducationSheet:
      itemStorage.get('hasSeenGroupStoryEducationSheet') ?? null,

    hasSeenAdminDeleteEducationDialog:
      itemStorage.get('hasSeenAdminDeleteEducationDialog') ?? null,

    includeMutedChatsInBadge: toOptionalBool(
      itemStorage.get('badge-count-muted-conversations')
    ),
    reactionNotifications: toOptionalBool(
      itemStorage.get('reaction-notification')
    ),

    avatarColor: ourConversation.get('colorFromPrimary') ?? null,
    automaticKeyVerificationDisabled:
      itemStorage.get('hasKeyTransparencyDisabled') === true,
    storiesDisabled: itemStorage.get('hasStoriesDisabled') === true,

    storyViewReceiptsEnabled: storyViewReceiptsEnabledValue,
    usernameLink,
    notificationProfileManualOverride,
    notificationProfileSyncDisabled,
    releaseNotesChatArchived: Boolean(signalConversation?.get('isArchived')),
    releaseNotesChatMarkedUnread: Boolean(
      signalConversation?.get('markedUnread')
    ),
    releaseNotesChatMutedUntilTimestamp: MuteExpiration.toProto(
      signalConversation?.get('muteExpiresAt')
    ),
    releaseNotesChatBlocked,
    releaseNotesChatBlockedAt: releaseNotesChatBlockedAt
      ? BigInt(releaseNotesChatBlockedAt)
      : null,

    $unknown: conversationUnknownFieldsToRecord(ourConversation),
  };
}

export function toGroupV1Record(
  conversation: ConversationModel
): Proto.GroupV1Record.Params {
  return {
    id: Bytes.fromBinary(String(conversation.get('groupId'))),
    $unknown: conversationUnknownFieldsToRecord(conversation),
  };
}

export function toGroupV2Record(
  conversation: ConversationModel
): Proto.GroupV2Record.Params {
  const localStorySendMode = conversation.get('storySendMode');
  let storySendMode: Proto.GroupV2Record.StorySendMode;
  if (
    localStorySendMode === StorySendMode.IfActive ||
    localStorySendMode == null
  ) {
    storySendMode = Proto.GroupV2Record.StorySendMode.DEFAULT;
  } else if (localStorySendMode === StorySendMode.Never) {
    storySendMode = Proto.GroupV2Record.StorySendMode.DISABLED;
  } else if (localStorySendMode === StorySendMode.Always) {
    storySendMode = Proto.GroupV2Record.StorySendMode.ENABLED;
  } else {
    throw missingCaseError(localStorySendMode);
  }

  const groupId = conversation.get('groupId');
  const avatarColor = conversation.get('colorFromPrimary');
  const masterKey = conversation.get('masterKey');
  const verifiedNameHash = conversation.get('groupVerifiedNameHash');

  const blockedItem = groupId
    ? itemStorage.blocked.getBlockedGroups().get(groupId)
    : undefined;

  return {
    masterKey: masterKey != null ? Bytes.fromBase64(masterKey) : null,
    blocked: Boolean(blockedItem),
    blockedAtTimestamp: makeBigInt(blockedItem?.blockedAt) ?? null,
    whitelisted: Boolean(conversation.get('profileSharing')),
    archived: Boolean(conversation.get('isArchived')),
    markedUnread: Boolean(conversation.get('markedUnread')),
    mutedUntilTimestamp: MuteExpiration.toProto(
      conversation.get('muteExpiresAt')
    ),
    // Deprecated, but still derived from its replacement so that older clients keep
    // honoring the setting.
    dontNotifyForMentionsIfMuted:
      conversation.get('notifyForMentionsIfMuted') === false,
    notifyForCallsIfMuted: toOptionalBool(
      conversation.get('notifyForCallsIfMuted')
    ),
    notifyForMentionsIfMuted: toOptionalBool(
      conversation.get('notifyForMentionsIfMuted')
    ),
    notifyForRepliesIfMuted: toOptionalBool(
      conversation.get('notifyForRepliesIfMuted')
    ),
    showUnreadReminders: toOptionalBool(
      conversation.get('showUnreadReminders')
    ),
    hideStory: Boolean(conversation.get('hideStory')),
    avatarColor: avatarColor ?? null,
    storySendMode,
    verifiedNameHash: verifiedNameHash
      ? Bytes.fromBase64(verifiedNameHash)
      : null,
    $unknown: conversationUnknownFieldsToRecord(conversation),
  };
}

export function toStoryDistributionListRecord(
  storyDistributionList: StoryDistributionWithMembersType
): Proto.StoryDistributionListRecord.Params {
  return {
    identifier: uuidToBytes(storyDistributionList.id),
    name: storyDistributionList.name,
    deletedAtTimestamp: getSafeLongFromTimestamp(
      storyDistributionList.deletedAtTimestamp
    ),
    allowsReplies: storyDistributionList.allowsReplies,
    isBlockList: storyDistributionList.isBlockList,
    recipientServiceIdsBinary: storyDistributionList.members.map(serviceId => {
      return toServiceIdObject(serviceId).getServiceIdBinary();
    }),
    recipientServiceIds: null,

    $unknown: fromStorageUnknownFields(
      storyDistributionList.storageUnknownFields
    ),
  };
}

export function toInstalledStickerPackRecord(
  stickerPack: StickerPackInfoType
): Proto.InstalledStickerPackRecord.Params {
  const $unknown = fromStorageUnknownFields(stickerPack.storageUnknownFields);

  if (stickerPack.uninstalledAt !== undefined) {
    return {
      packId: Bytes.fromHex(stickerPack.id),
      packKey: null,
      position: null,
      deletedAtTimestamp: BigInt(stickerPack.uninstalledAt),
      $unknown,
    };
  }

  return {
    packId: Bytes.fromHex(stickerPack.id),
    packKey: Bytes.fromBase64(stickerPack.key),
    position: stickerPack.position ?? null,
    deletedAtTimestamp: null,
    $unknown,
  };
}

export function toFavoriteStickerPackRecord(
  favoriteSticker: Stickers.FavoriteStickerType
): Proto.FavoriteStickerRecord.Params {
  const {
    packId: packIdString,
    packKey: packKeyString,
    stickerId,
    deletedAtTimestampMs,
    favoritedAtTimestampMs,
    storageUnknownFields,
  } = favoriteSticker;
  const packId = Bytes.fromHex(packIdString);
  const $unknown = fromStorageUnknownFields(storageUnknownFields);

  if (deletedAtTimestampMs !== undefined) {
    return {
      packId,
      packKey: null,
      stickerId,
      favoritedAtTimestamp: null,
      deletedAtTimestamp: BigInt(deletedAtTimestampMs),
      $unknown,
    };
  }

  return {
    packId,
    packKey: packKeyString ? Bytes.fromBase64(packKeyString) : null,
    stickerId,
    favoritedAtTimestamp: BigInt(favoritedAtTimestampMs ?? 0),
    deletedAtTimestamp: null,
    $unknown,
  };
}

export function toHiddenStickerPackRecord(
  hiddenPack: Stickers.HiddenStickerPackType
): Proto.HiddenStickerPackRecord.Params {
  const {
    packId: packIdString,
    packKey: packKeyString,
    unhiddenAtTimestampMs,
    storageUnknownFields,
  } = hiddenPack;
  const packId = Bytes.fromHex(packIdString);
  const $unknown = fromStorageUnknownFields(storageUnknownFields);

  if (unhiddenAtTimestampMs !== undefined) {
    return {
      packId,
      packKey: null,
      unhiddenAtTimestamp: BigInt(unhiddenAtTimestampMs),
      $unknown,
    };
  }

  return {
    packId,
    packKey: packKeyString ? Bytes.fromBase64(packKeyString) : null,
    unhiddenAtTimestamp: BigInt(unhiddenAtTimestampMs ?? 0),
    $unknown,
  };
}

// callLinkDbRecord exposes additional fields not available on CallLinkType
export function toCallLinkRecord(
  callLinkDbRecord: CallLinkRecord
): Proto.CallLinkRecord.Params {
  strictAssert(callLinkDbRecord.rootKey, 'toCallLinkRecord: no rootKey');

  const $unknown = fromStorageUnknownFields(
    callLinkDbRecord.storageUnknownFields
  );

  if (callLinkDbRecord.deleted === 1) {
    // adminKey is intentionally omitted for deleted call links.
    return {
      rootKey: callLinkDbRecord.rootKey,
      adminPasskey: null,
      deletedAtTimestampMs: BigInt(
        callLinkDbRecord.deletedAt || new Date().getTime()
      ),
      $unknown,
    };
  }

  return {
    rootKey: callLinkDbRecord.rootKey,
    adminPasskey: callLinkDbRecord.adminKey,
    deletedAtTimestampMs: null,
    $unknown,
  };
}

export function toPendingCallLinkRecord(
  callLink: PendingCallLinkType
): Proto.CallLinkRecord.Params {
  const rootKey = toRootKeyBytes(callLink.rootKey);
  const adminPasskey = callLink.adminKey
    ? toAdminKeyBytes(callLink.adminKey)
    : null;

  strictAssert(rootKey, 'toPendingCallLinkRecord: no rootKey');
  strictAssert(adminPasskey, 'toPendingCallLinkRecord: no adminPasskey');

  return {
    rootKey,
    adminPasskey,
    deletedAtTimestampMs: null,
    $unknown: fromStorageUnknownFields(callLink.storageUnknownFields),
  };
}

export function toDefunctCallLinkRecord(
  callLink: DefunctCallLinkType
): Proto.CallLinkRecord.Params {
  const rootKey = toRootKeyBytes(callLink.rootKey);
  const deletedAtTimestampMs = BigInt(callLink.addedAt);

  strictAssert(rootKey, 'toDefunctCallLinkRecord: no rootKey');

  return {
    rootKey,
    adminPasskey: null,
    deletedAtTimestampMs,
    $unknown: fromStorageUnknownFields(callLink.storageUnknownFields),
  };
}

function toRecipient(
  conversationId: string,
  logPrefix: string
): Proto.Recipient.Params | undefined {
  const conversation = window.ConversationController.get(conversationId);

  if (conversation == null) {
    log.error(
      `${logPrefix}/toRecipient: Missing conversation with id ${conversationId}`
    );
    return undefined;
  }

  const logId = `${logPrefix}/toRecipient(${conversation.idForLogging()})`;

  if (isDirectConversation(conversation.attributes)) {
    const serviceId = conversation.getServiceId();
    strictAssert(
      serviceId,
      `${logId}: Missing serviceId on direct conversation`
    );
    const serviceIdBinary =
      ServiceId.parseFromServiceIdString(serviceId).getServiceIdBinary();
    return {
      identifier: {
        contact: {
          serviceId,
          e164: conversation.get('e164') ?? null,
          serviceIdBinary,
        },
      },
    };
  }

  if (isGroupV2(conversation.attributes)) {
    const masterKey = conversation.get('masterKey');
    strictAssert(
      masterKey,
      `${logId}: Missing masterKey on groupV2 conversation`
    );
    return {
      identifier: {
        groupMasterKey: Bytes.fromBase64(masterKey),
      },
    };
  }

  if (isGroupV1(conversation.attributes)) {
    const legacyGroupId = conversation.getGroupIdBuffer();
    strictAssert(legacyGroupId, 'GroupV1 must have an id');
    return {
      identifier: {
        legacyGroupId,
      },
    };
  }

  throw new Error(`${logPrefix}: Unexpected conversation type for recipient`);
}

function toRecipients(
  conversationIds: ReadonlyArray<string>,
  logPrefix: string
): Array<Proto.Recipient.Params> {
  return conversationIds
    .map(conversationId => {
      return toRecipient(conversationId, logPrefix);
    })
    .filter(isNotNil);
}

function toChatFolderRecordFolderType(
  folderType: ChatFolderType
): Proto.ChatFolderRecord.FolderType {
  if (folderType === ChatFolderType.ALL) {
    return Proto.ChatFolderRecord.FolderType.ALL;
  }
  if (folderType === ChatFolderType.CUSTOM) {
    return Proto.ChatFolderRecord.FolderType.CUSTOM;
  }
  return Proto.ChatFolderRecord.FolderType.UNKNOWN;
}

export function toChatFolderRecord(
  chatFolder: ChatFolder
): Proto.ChatFolderRecord.Params {
  const logId = `toChatFolderRecord(${chatFolder.id})`;

  return {
    id: uuidToBytes(chatFolder.id),
    name: chatFolder.name,
    position: chatFolder.position,
    showOnlyUnread: chatFolder.showOnlyUnread,
    showMutedChats: chatFolder.showMutedChats,
    includeAllIndividualChats: chatFolder.includeAllIndividualChats,
    includeAllGroupChats: chatFolder.includeAllGroupChats,
    folderType: toChatFolderRecordFolderType(chatFolder.folderType),
    includedRecipients: toRecipients(chatFolder.includedConversationIds, logId),
    excludedRecipients: toRecipients(chatFolder.excludedConversationIds, logId),
    deletedAtTimestampMs: BigInt(chatFolder.deletedAtTimestampMs),
    $unknown: fromStorageUnknownFields(chatFolder.storageUnknownFields),
  };
}

export function toNotificationProfileRecord(
  profile: NotificationProfileType
): Proto.NotificationProfile.Params {
  const {
    id,
    name,
    emoji,
    color,
    createdAtMs,
    deletedAtTimestampMs,
    allowAllCalls,
    allowAllMentions,
    allowedMembers,
    scheduleEnabled,
    scheduleStartTime,
    scheduleEndTime,
    scheduleDaysEnabled,
    storageUnknownFields,
  } = profile;
  const logId = `toNotificationProfileRecord(${redactNotificationProfileId(id)})`;

  return {
    id: Bytes.fromHex(id),
    name,
    emoji: emoji ?? null,
    color,
    createdAtMs: BigInt(createdAtMs),
    deletedAtTimestampMs:
      deletedAtTimestampMs == null ? null : BigInt(deletedAtTimestampMs),
    allowAllCalls,
    allowAllMentions,
    scheduleEnabled,
    scheduleStartTime: scheduleStartTime ?? null,
    scheduleEndTime: scheduleEndTime ?? null,
    scheduleDaysEnabled: toDayOfWeekArray(scheduleDaysEnabled) ?? [],
    allowedMembers: toRecipients(Array.from(allowedMembers), logId),
    $unknown: fromStorageUnknownFields(storageUnknownFields),
  };
}

async function applyMessageRequestState(
  record: {
    blocked: boolean;
    blockedAtTimestamp: bigint | undefined;
    whitelisted: boolean;
  },
  conversation: ConversationModel
): Promise<void> {
  const messageRequestEnum = Proto.SyncMessage.MessageRequestResponse.Type;

  if (record.blocked) {
    await conversation.applyMessageRequestResponse(
      messageRequestEnum.BLOCK,
      {
        source: MessageRequestResponseSource.STORAGE_SERVICE,
        learnedAtMs: Date.now(),
        blockedAt: dropNull(toNumber(record.blockedAtTimestamp)),
      },
      { shouldSave: false }
    );
  } else if (record.whitelisted) {
    // unblocking is also handled by this function which is why the next
    // condition is part of the else-if and not separate
    await conversation.applyMessageRequestResponse(
      messageRequestEnum.ACCEPT,
      {
        source: MessageRequestResponseSource.STORAGE_SERVICE,
        learnedAtMs: Date.now(),
        blockedAt: undefined,
      },
      { shouldSave: false }
    );
  } else if (!record.blocked) {
    // if the condition above failed the state could still be blocked=false
    // in which case we should unblock the conversation
    conversation.unblock({ viaStorageServiceSync: true });
  }

  if (!record.whitelisted) {
    conversation.disableProfileSharing({
      reason: 'storage record not whitelisted',
      viaStorageServiceSync: true,
    });
  }
}

type RecordClassObject = {
  // oxlint-disable-next-line typescript/no-explicit-any
  [key: string]: any;
};

function areNamesEqual(
  local: Proto.ContactRecord.Name.Params | undefined | null,
  remote: Proto.ContactRecord.Name.Params | undefined | null
): boolean {
  return local?.given === remote?.given && local?.family === remote?.family;
}

function logRecordChanges(
  localRecord: RecordClassObject | undefined,
  remoteRecord: RecordClassObject
): Array<string> {
  const details = new Array<string>();
  if (localRecord == null) {
    details.push('no local');
    return details;
  }

  const allKeys = new Set([
    ...Object.keys(remoteRecord),
    ...Object.keys(localRecord),
  ]);

  for (const key of allKeys) {
    const localValue = localRecord[key];
    const remoteValue = remoteRecord[key];

    // Sometimes we have a ByteBuffer and an Uint8Array, this ensures that we
    // are comparing them both equally by converting them into base64 string.
    if (Bytes.isNonSharedUint8Array(localValue)) {
      const areEqual = Bytes.areEqual(localValue, remoteValue);
      if (!areEqual) {
        details.push(`key=${key}: different bytes`);
      }
      continue;
    }

    // If both types are Long we can use Long's equals to compare them
    if (typeof localValue === 'bigint' || typeof localValue === 'number') {
      if (
        !(typeof remoteValue === 'bigint') &&
        typeof remoteValue !== 'number'
      ) {
        details.push(`key=${key}: type mismatch`);
        continue;
      }

      const areEqual = BigInt(localValue) === BigInt(remoteValue);
      if (!areEqual) {
        details.push(`key=${key}: different integers`);
      }
      continue;
    }

    if (key === 'pinnedConversations') {
      const areEqual = arePinnedConversationsEqual(localValue, remoteValue);
      if (!areEqual) {
        details.push('pinnedConversations');
      }
      continue;
    }

    if (key === 'nickname' || key === 'sharedName') {
      const areEqual = areNamesEqual(localValue, remoteValue);
      if (!areEqual) {
        details.push(key);
      }
      continue;
    }

    if (localValue === remoteValue) {
      continue;
    }

    const isRemoteNullish = !remoteValue;
    const isLocalNullish = !localValue;

    // Sometimes we get `null` values from Protobuf and they should default to
    // false, empty string, or 0 for these records we do not count them as
    // conflicting.
    if (isRemoteNullish && isLocalNullish) {
      continue;
    }

    const areEqual = isEqual(localValue, remoteValue);

    if (!areEqual) {
      if (isRemoteNullish) {
        details.push(`key=${key}: removed`);
      } else if (isLocalNullish) {
        details.push(`key=${key}: added`);
      } else {
        details.push(`key=${key}: different values`);
      }
    }
  }
  return details;
}

export async function mergeGroupV1Record(
  storageID: string,
  storageVersion: number,
  groupV1Record: Proto.GroupV1Record
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  if (!groupV1Record.id) {
    throw new Error(`No ID for ${redactedStorageID}`);
  }

  const groupId = Bytes.toBinary(groupV1Record.id);

  // Attempt to fetch an existing group pertaining to the `groupId` or create
  // a new group and populate it with the attributes from the record.
  let conversation = window.ConversationController.get(groupId);

  // Because ConversationController.get retrieves all types of records we
  // may sometimes have a situation where we get a record of groupv1 type
  // where the binary representation of its ID matches a v2 record in memory.
  // Here we ensure that the record we're about to process is GV1 otherwise
  // we drop the update.
  if (conversation && !isGroupV1(conversation.attributes)) {
    throw new Error(
      `Record has group type mismatch ${conversation.idForLogging()}`
    );
  }

  const details = logRecordChanges(
    conversation == null ? undefined : toGroupV1Record(conversation),
    groupV1Record
  );

  if (!conversation) {
    // It's possible this group was migrated to a GV2 if so we attempt to
    // retrieve the master key and find the conversation locally. If we
    // are successful then we continue setting and applying state.
    const masterKeyBuffer = deriveMasterKeyFromGroupV1(groupV1Record.id);
    const fields = deriveGroupFields(masterKeyBuffer);
    const derivedGroupV2Id = Bytes.toBase64(fields.id);

    details.push(
      'failed to find group by v1 id ' +
        `attempting lookup by v2 groupv2(${derivedGroupV2Id})`
    );
    conversation = window.ConversationController.get(derivedGroupV2Id);
  }
  if (!conversation) {
    if (groupV1Record.id.byteLength !== 16) {
      throw new Error('Not a valid gv1');
    }

    conversation = await window.ConversationController.getOrCreateAndWait(
      groupId,
      'group'
    );
    details.push('created a new group locally');
  }

  const oldStorageID = conversation.get('storageID');
  const oldStorageVersion = conversation.get('storageVersion');

  if (!isGroupV1(conversation.attributes)) {
    details.push('GV1 record for GV2 group, dropping');

    return {
      shouldDrop: true,
      conversation,
      oldStorageID,
      oldStorageVersion,
      details,
    };
  }

  conversation.set({
    storageID,
    storageVersion,
    needsStorageServiceSync: false,
  });

  if (isGroupV1(conversation.attributes)) {
    addUnknownFieldsToConversation(groupV1Record, conversation, details);
  } else {
    // We cannot preserve unknown fields if local group is V2 and the remote is
    // still V1, because the storageItem that we'll put into manifest will have
    // a different record type.

    // We want to upgrade group in the storage after merging it.
    conversation.set({ needsStorageServiceSync: true });
    details.push('marking v1 group for an update to v2');
  }

  return {
    conversation,
    oldStorageID,
    oldStorageVersion,
    details,
    updatedConversations: [conversation],
  };
}

function getGroupV2Conversation(
  masterKeyBuffer: Uint8Array<ArrayBuffer>
): ConversationModel {
  const groupFields = deriveGroupFields(masterKeyBuffer);

  const groupId = Bytes.toBase64(groupFields.id);
  const masterKey = Bytes.toBase64(masterKeyBuffer);
  const secretParams = Bytes.toBase64(groupFields.secretParams);
  const publicParams = Bytes.toBase64(groupFields.publicParams);

  // First we check for an existing GroupV2 group
  const groupV2 = window.ConversationController.get(groupId);
  if (groupV2) {
    groupV2.maybeRepairGroupV2({
      masterKey,
      secretParams,
      publicParams,
    });

    return groupV2;
  }

  // Then check for V1 group with matching derived GV2 id
  const groupV1 = window.ConversationController.getByDerivedGroupV2Id(groupId);
  if (groupV1) {
    return groupV1;
  }

  const conversationId = window.ConversationController.ensureGroup(groupId, {
    // Note: We don't set active_at, because we don't want the group to show until
    //   we have information about it beyond these initial details.
    //   see maybeUpdateGroup().
    groupVersion: 2,
    masterKey,
    secretParams,
    publicParams,
  });
  const conversation = window.ConversationController.get(conversationId);
  if (!conversation) {
    throw new Error(
      `getGroupV2Conversation: Failed to create conversation for groupv2(${groupId})`
    );
  }

  return conversation;
}

export async function mergeGroupV2Record(
  storageID: string,
  storageVersion: number,
  groupV2Record: Proto.GroupV2Record
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  if (!groupV2Record.masterKey) {
    throw new Error(`No master key for ${redactedStorageID}`);
  }

  const masterKeyBuffer = groupV2Record.masterKey;
  const conversation = getGroupV2Conversation(masterKeyBuffer);

  const oldStorageID = conversation.get('storageID');
  const oldStorageVersion = conversation.get('storageVersion');

  const recordStorySendMode =
    groupV2Record.storySendMode ?? Proto.GroupV2Record.StorySendMode.DEFAULT;
  let storySendMode: StorySendMode;
  if (recordStorySendMode === Proto.GroupV2Record.StorySendMode.DEFAULT) {
    storySendMode = StorySendMode.IfActive;
  } else if (
    recordStorySendMode === Proto.GroupV2Record.StorySendMode.DISABLED
  ) {
    storySendMode = StorySendMode.Never;
  } else if (
    recordStorySendMode === Proto.GroupV2Record.StorySendMode.ENABLED
  ) {
    storySendMode = StorySendMode.Always;
  } else {
    throw new Error(`Unsupported story send mode: ${recordStorySendMode}`);
  }

  const details = logRecordChanges(
    toGroupV2Record(conversation),
    groupV2Record
  );

  conversation.set({
    hideStory: groupV2Record.hideStory,
    isArchived: groupV2Record.archived,
    markedUnread: groupV2Record.markedUnread,
    notifyForCallsIfMuted: fromOptionalBool(
      groupV2Record.notifyForCallsIfMuted
    ),
    notifyForMentionsIfMuted: resolveLegacyNotifyForMentionsIfMuted(
      groupV2Record.dontNotifyForMentionsIfMuted,
      fromOptionalBool(groupV2Record.notifyForMentionsIfMuted)
    ).notifyForMentionsIfMuted,
    notifyForRepliesIfMuted: fromOptionalBool(
      groupV2Record.notifyForRepliesIfMuted
    ),
    showUnreadReminders: fromOptionalBool(groupV2Record.showUnreadReminders),
    storageID,
    storageVersion,
    storySendMode,

    needsStorageServiceSync: false,
    needsGroupUpdate: undefined,
  });

  // We only update verified name hash if it is truthy, to avoid races where a linked
  // device creates the GroupV2Record (with nullish hash) before the creating device
  // updates storage service with the verified name hash.
  if (Bytes.isNotEmpty(groupV2Record.verifiedNameHash)) {
    conversation.set({
      groupVerifiedNameHash: Bytes.toBase64(groupV2Record.verifiedNameHash),
    });
  }

  conversation.setMuteExpiration(
    MuteExpiration.fromProto(groupV2Record.mutedUntilTimestamp),
    {
      viaStorageServiceSync: true,
    }
  );

  await applyMessageRequestState(groupV2Record, conversation);

  applyAvatarColor(conversation, groupV2Record.avatarColor);

  addUnknownFieldsToConversation(groupV2Record, conversation, details);

  const deletedAndTerminated =
    conversation.get('messagesDeleted') && conversation.get('terminated');

  if (isGroupV1(conversation.attributes)) {
    // If we found a GroupV1 conversation from this incoming GroupV2 record, we need to
    //   migrate it!

    // We don't await this because this could take a very long time, waiting for queues to
    //   empty, etc.
    drop(
      waitThenRespondToGroupV2Migration({
        conversation,
      })
    );
  } else if (!deletedAndTerminated) {
    const isFirstSync = !itemStorage.get('storageFetchComplete');
    const dropInitialJoinMessage = isFirstSync;

    // We don't await this because this could take a very long time, waiting for queues to
    //   empty, etc.
    drop(
      waitThenMaybeUpdateGroup(
        {
          conversation,
          dropInitialJoinMessage,
        },
        { viaFirstStorageSync: isFirstSync }
      )
    );
  }

  return {
    conversation,
    updatedConversations: [conversation],
    oldStorageID,
    oldStorageVersion,
    details,
  };
}

export async function mergeContactRecord(
  storageID: string,
  storageVersion: number,
  originalContactRecord: Proto.ContactRecord
): Promise<MergeResultType> {
  const contactRecord = {
    ...originalContactRecord,

    aci:
      fromAciUuidBytesOrString(
        originalContactRecord.aciBinary,
        originalContactRecord.aci,
        'ContactRecord.aci'
      ) ?? null,
    pni:
      fromPniUuidBytesOrUntaggedString(
        originalContactRecord.pniBinary,
        originalContactRecord.pni,
        'ContactRecord.pni'
      ) ?? null,
  } satisfies Proto.ContactRecord.Params;

  const e164 = dropNull(contactRecord.e164 || null);
  const { aci } = contactRecord;
  const pni = dropNull(contactRecord.pni);
  const pniSignatureVerified = contactRecord.pniSignatureVerified || false;
  const serviceId = aci || pni;
  const details: Array<string> = [];

  // All contacts must have UUID
  if (!serviceId) {
    return { shouldDrop: true, details: ['no uuid'] };
  }

  // Contacts should not have PNI as ACI
  if (aci && !isAciString(aci)) {
    return { shouldDrop: true, details: ['invalid aci'] };
  }

  if (
    itemStorage.user.getOurServiceIdKind(serviceId) !== ServiceIdKind.Unknown
  ) {
    return { shouldDrop: true, details: ['our own uuid'] };
  }

  // Release notes chat state is synced via AccountRecord, not ContactRecord
  if (isReservedServiceId(serviceId)) {
    return { shouldDrop: true, details: ['reserved aci'] };
  }

  const { conversation } = window.ConversationController.maybeMergeContacts({
    aci,
    e164,
    pni,
    fromPniSignature: pniSignatureVerified,
    reason: 'mergeContactRecord',
    // If we create a contact from scratch, ensure we know it came from storage service
    additionalInitialProps: {
      storageID,
      storageVersion,
    },
  });

  // We're going to ignore this; it's likely a PNI-only contact we've already merged
  if (conversation.getServiceId() !== serviceId) {
    const previousStorageID = conversation.get('storageID');
    const redactedpreviousStorageID = previousStorageID
      ? redactExtendedStorageID({
          storageID: previousStorageID,
          storageVersion: conversation.get('storageVersion'),
        })
      : '<none>';
    log.warn(
      `mergeContactRecord: ${conversation.idForLogging()} ` +
        `with storageId ${redactedpreviousStorageID} ` +
        `had serviceId that didn't match provided serviceId ${serviceId}`
    );
    return {
      shouldDrop: true,
      details,
    };
  }

  const remoteUsername = dropNull(contactRecord.username || null);
  await conversation.updateUsername(remoteUsername, {
    shouldSave: false,
    fromStorageService: true,
  });

  let needsProfileFetch = false;
  let needsStorageServiceSync = false;
  const isFirstSync = !itemStorage.get('storageFetchComplete');

  const localProfileKey = conversation.get('profileKey');
  const haveRemoteProfileKey = contactRecord.profileKey.length > 0;
  if ((isFirstSync || !localProfileKey) && haveRemoteProfileKey) {
    if (!localProfileKey) {
      details.push('updated profile key, had nothing local');
    } else {
      details.push(`updated profile key, isFirstSync=${isFirstSync}`);
    }
    needsProfileFetch = await conversation.setProfileKey(
      Bytes.toBase64(contactRecord.profileKey),
      { viaStorageServiceSync: true, reason: 'mergeContactRecord' }
    );
  } else if (
    localProfileKey &&
    haveRemoteProfileKey &&
    localProfileKey !== Bytes.toBase64(contactRecord.profileKey)
  ) {
    needsStorageServiceSync = true;
  }

  const remoteName = normalizeProfileName(contactRecord.givenName);
  const remoteFamilyName = normalizeProfileName(contactRecord.familyName);
  const localName = conversation.get('profileName');
  const localFamilyName = conversation.get('profileFamilyName');
  const noLocalProfileName = !localName && !localFamilyName;
  if (remoteName && (isFirstSync || noLocalProfileName)) {
    if (noLocalProfileName) {
      details.push('updated profile name, had nothing local');
    } else {
      details.push(`updated profile name, isFirstSync=${isFirstSync}`);
    }

    conversation.set({
      profileName: remoteName,
      profileFamilyName: remoteFamilyName,
    });

    needsProfileFetch = true;
  } else if (
    (remoteName && localName && remoteName !== localName) ||
    (remoteFamilyName &&
      localFamilyName &&
      remoteFamilyName !== localFamilyName)
  ) {
    needsProfileFetch = true;
    needsStorageServiceSync = true;
  }

  const weArePrimary = window.ConversationController.areWePrimaryDevice();
  const existingSystemGivenName = conversation.get('systemGivenName');
  const existingSystemFamilyName = conversation.get('systemFamilyName');
  const existingSystemNickname = conversation.get('systemNickname');
  const remoteSystemGivenName = contactRecord.systemGivenName || undefined;
  const remoteSystemFamilyName = contactRecord.systemFamilyName || undefined;
  const remoteSystemNickname = contactRecord.systemNickname || undefined;
  const haveAnySystemData = Boolean(
    existingSystemGivenName ||
    existingSystemFamilyName ||
    existingSystemNickname
  );
  const hasSystemNameChanged =
    existingSystemGivenName !== remoteSystemGivenName ||
    existingSystemFamilyName !== remoteSystemFamilyName ||
    existingSystemNickname !== remoteSystemNickname;
  if (
    (!weArePrimary || isFirstSync || !haveAnySystemData) &&
    hasSystemNameChanged
  ) {
    details.push(`system name changed, isFirstSync=${isFirstSync}`);
    conversation.set({
      systemGivenName: remoteSystemGivenName,
      systemFamilyName: remoteSystemFamilyName,
      systemNickname: remoteSystemNickname,
    });
  } else if (weArePrimary && haveAnySystemData && hasSystemNameChanged) {
    needsStorageServiceSync = true;
  }
  conversation.set({
    nicknameGivenName: dropNull(contactRecord.nickname?.given || null),
    nicknameFamilyName: dropNull(contactRecord.nickname?.family || null),
    sharedGivenName: dropNull(contactRecord.sharedName?.given || null),
    sharedFamilyName: dropNull(contactRecord.sharedName?.family || null),
    note: dropNull(contactRecord.note),
  });

  // https://github.com/signalapp/Signal-Android/blob/fc3db538bcaa38dc149712a483d3032c9c1f3998/app/src/main/java/org/thoughtcrime/securesms/database/RecipientDatabase.kt#L921-L936
  const haveRemoteKey = Boolean(contactRecord.identityKey.length);
  const identityRecord = signalProtocolStore.getIdentityRecord(serviceId);
  const haveLocalKey = Boolean(identityRecord);
  const keysMatch =
    haveRemoteKey &&
    identityRecord &&
    contactRecord.identityKey.length === identityRecord.publicKey.length &&
    constantTimeEqual(contactRecord.identityKey, identityRecord.publicKey);

  if ((isFirstSync || !haveLocalKey || keysMatch) && haveRemoteKey) {
    log.info(
      `mergeContactRecord: Updating identity/verified for ${conversation.idForLogging()} ` +
        `(isFirstSync=${isFirstSync}, haveLocalKey=${haveLocalKey}, keysMatch=${keysMatch})`
    );

    const verified = await conversation.safeGetVerified();
    let { identityState } = contactRecord;
    if (identityState == null) {
      identityState = Proto.ContactRecord.IdentityState.DEFAULT;
    }
    const newVerified = fromRecordVerified(identityState);

    const { shouldAddVerifiedChangedMessage } =
      await signalProtocolStore.updateIdentityAfterSync(
        serviceId,
        newVerified,
        contactRecord.identityKey
      );

    if (verified !== newVerified) {
      details.push(
        `updating verified state from=${verified} ` +
          `is_null=${identityState == null} to=${newVerified}`
      );

      conversation.set({ verified: newVerified });
    }

    const VERIFIED_ENUM = signalProtocolStore.VerifiedStatus;
    if (shouldAddVerifiedChangedMessage) {
      details.push('adding a verified notification');
      await conversation.addVerifiedChange(
        conversation.id,
        newVerified === VERIFIED_ENUM.VERIFIED,
        { local: false }
      );
    }
  } else if (haveRemoteKey && haveLocalKey && !keysMatch && aci) {
    needsProfileFetch = true;
    needsStorageServiceSync = true;
  }

  // A new name drops the username, which the remote record still has
  if (
    remoteUsername != null &&
    !canHaveUsername(
      conversation.attributes,
      window.ConversationController.getOurConversationId()
    )
  ) {
    details.push('dropping username');
    needsStorageServiceSync = true;
  }

  await applyMessageRequestState(contactRecord, conversation);

  addUnknownFieldsToConversation(contactRecord, conversation, details);

  const oldStorageID = conversation.get('storageID');
  const oldStorageVersion = conversation.get('storageVersion');

  conversation.set({
    hideStory: contactRecord.hideStory,
    isArchived: contactRecord.archived,
    markedUnread: contactRecord.markedUnread,
    notifyForCallsIfMuted: fromOptionalBool(
      contactRecord.notifyForCallsIfMuted
    ),
    showUnreadReminders: fromOptionalBool(contactRecord.showUnreadReminders),
    storageID,
    storageVersion,
    needsStorageServiceSync,
  });

  if (contactRecord.hidden) {
    await conversation.removeContact({
      viaStorageServiceSync: true,
      shouldSave: false,
    });
  } else {
    await conversation.restoreContact({
      viaStorageServiceSync: true,
      shouldSave: false,
    });
  }

  conversation.setMuteExpiration(
    MuteExpiration.fromProto(contactRecord.mutedUntilTimestamp),
    {
      viaStorageServiceSync: true,
    }
  );

  if (
    !contactRecord.unregisteredAtTimestamp ||
    contactRecord.unregisteredAtTimestamp === 0n
  ) {
    conversation.setRegistered({ fromStorageService: true, shouldSave: false });
  } else {
    conversation.setUnregistered({
      timestamp: getTimestampFromLong(contactRecord.unregisteredAtTimestamp),
      fromStorageService: true,
      shouldSave: false,
    });
  }

  applyAvatarColor(conversation, contactRecord.avatarColor);

  const fullDetails = details.concat(
    logRecordChanges(await toContactRecord(conversation), originalContactRecord)
  );

  return {
    conversation,
    updatedConversations: [conversation],
    needsProfileFetch,
    oldStorageID,
    oldStorageVersion,
    details: fullDetails,
  };
}

export async function mergeAccountRecord(
  storageID: string,
  storageVersion: number,
  accountRecord: Proto.AccountRecord
): Promise<MergeResultType> {
  const {
    linkPreviews,
    unlistedPhoneNumber,
    noteToSelfArchived,
    noteToSelfMarkedUnread,
    phoneNumberSharingMode,
    pinnedConversations,
    profileKey,
    readReceipts,
    sealedSenderIndicators,
    typingIndicators,
    preferContactAvatars,
    universalExpireTimer,
    preferredReactionEmoji: rawPreferredReactionEmoji,
    donorSubscriberId,
    donorSubscriberCurrencyCode,
    donorSubscriptionManuallyCancelled,
    backupSubscriberData,
    backupTier,
    displayBadgesOnProfile,
    keepMutedChatsArchived,
    notifyForCallsIfMuted,
    notifyForMentionsIfMuted,
    notifyForRepliesIfMuted,
    notifyWhenContactJoins,
    showUnreadReminders,
    unreadBadgeType,
    hasCompletedUsernameOnboarding,
    hasSeenGroupStoryEducationSheet,
    hasSeenAdminDeleteEducationDialog,
    hasSetMyStoriesPrivacy,
    hasViewedOnboardingStory,
    includeMutedChatsInBadge,
    reactionNotifications,
    storiesDisabled,
    storyViewReceiptsEnabled,
    username,
    usernameLink,
    payments,
    notificationProfileManualOverride,
    notificationProfileSyncDisabled,
    automaticKeyVerificationDisabled,
    releaseNotesChatArchived,
    releaseNotesChatBlocked,
    releaseNotesChatBlockedAt,
    releaseNotesChatMarkedUnread,
    releaseNotesChatMutedUntilTimestamp,
  } = accountRecord;

  const ourConversation =
    window.ConversationController.getOurConversationOrThrow();
  const signalConversation =
    await window.ConversationController.getOrCreateSignalConversation();

  const details = logRecordChanges(
    toAccountRecord({
      ourConversation,
      signalConversation,
      notificationProfileSyncDisabled,
    }),
    accountRecord
  );

  const updatedConversations = new Array<ConversationModel>();

  await itemStorage.put('read-receipt-setting', readReceipts);

  if (typeof sealedSenderIndicators === 'boolean') {
    await itemStorage.put('sealedSenderIndicators', sealedSenderIndicators);
  }

  if (typeof typingIndicators === 'boolean') {
    await itemStorage.put('typingIndicators', typingIndicators);
  }

  if (typeof linkPreviews === 'boolean') {
    await itemStorage.put('linkPreviews', linkPreviews);
  }

  if (typeof preferContactAvatars === 'boolean') {
    const previous = itemStorage.get('preferContactAvatars');
    await itemStorage.put('preferContactAvatars', preferContactAvatars);

    const postRegistrationSyncsComplete =
      itemStorage.get('postRegistrationSyncsStatus') !== 'incomplete';

    if (previous !== preferContactAvatars && postRegistrationSyncsComplete) {
      await window.ConversationController.rerenderAfterAvatarChange();
    }
  }

  if (preferredReactionEmoji.canBeSynced(rawPreferredReactionEmoji)) {
    const localPreferredReactionEmoji =
      itemStorage.get('preferredReactionEmoji') || [];
    if (!isEqual(localPreferredReactionEmoji, rawPreferredReactionEmoji)) {
      log.warn(
        'mergeAccountRecord: remote and local preferredReactionEmoji do not match',
        localPreferredReactionEmoji.length,
        rawPreferredReactionEmoji.length
      );
    }
    await itemStorage.put(
      'preferredReactionEmoji',
      rawPreferredReactionEmoji?.map(emoji => {
        return Emoji.unsafeCastMaybeInvalidStringToVariant(emoji);
      })
    );
  }

  void setUniversalExpireTimer(
    DurationInSeconds.fromSeconds(universalExpireTimer || 0)
  );

  const PHONE_NUMBER_SHARING_MODE_ENUM =
    Proto.AccountRecord.PhoneNumberSharingMode;
  let phoneNumberSharingModeToStore: PhoneNumberSharingMode;
  switch (phoneNumberSharingMode) {
    case undefined:
    case null:
    case PHONE_NUMBER_SHARING_MODE_ENUM.EVERYBODY:
      phoneNumberSharingModeToStore = PhoneNumberSharingMode.Everybody;
      break;
    case PHONE_NUMBER_SHARING_MODE_ENUM.UNKNOWN:
    case PHONE_NUMBER_SHARING_MODE_ENUM.NOBODY:
      phoneNumberSharingModeToStore = PhoneNumberSharingMode.Nobody;
      break;
    default:
      assertDev(
        false,
        `mergeAccountRecord: Got an unexpected phone number sharing mode: ${phoneNumberSharingMode}. Falling back to default`
      );
      phoneNumberSharingModeToStore = PhoneNumberSharingMode.Everybody;
      break;
  }
  await itemStorage.put(
    'phoneNumberSharingMode',
    phoneNumberSharingModeToStore
  );

  const discoverability = unlistedPhoneNumber
    ? PhoneNumberDiscoverability.NotDiscoverable
    : PhoneNumberDiscoverability.Discoverable;

  // Key Transparancy parameters for self request change whenever
  // discoverability changes. Make sure we don't do self check prematurely
  if (discoverability !== itemStorage.get('phoneNumberDiscoverability')) {
    drop(keyTransparency.onKnownIdentifierChange('phoneNumberDiscoverability'));
  }
  await itemStorage.put('phoneNumberDiscoverability', discoverability);

  if (pinnedConversations) {
    const modelPinnedConversations =
      window.ConversationController.getAll().filter(convo =>
        Boolean(convo.get('isPinned'))
      );

    const modelPinnedConversationIds = modelPinnedConversations.map(convo =>
      convo.get('id')
    );

    const missingStoragePinnedConversationIds = itemStorage
      .get('pinnedConversationIds', new Array<string>())
      .filter(id => !modelPinnedConversationIds.includes(id));

    if (missingStoragePinnedConversationIds.length !== 0) {
      log.warn(
        'mergeAccountRecord: pinnedConversationIds in storage does not match pinned Conversation models'
      );
    }

    const locallyPinnedConversations = modelPinnedConversations.concat(
      missingStoragePinnedConversationIds
        .map(conversationId =>
          window.ConversationController.get(conversationId)
        )
        .filter((convo): convo is ConversationModel => convo !== undefined)
    );

    details.push(
      `local pinned=${locallyPinnedConversations.length}`,
      `remote pinned=${pinnedConversations.length}`
    );

    const remotelyPinnedConversations = pinnedConversations
      .map(({ identifier }) => {
        if (identifier == null) {
          return undefined;
        }

        const { contact, legacyGroupId, groupMasterKey, releaseNotes } =
          identifier;
        let convo: ConversationModel | undefined;

        if (contact) {
          if (
            !contact.serviceId &&
            !Bytes.isNotEmpty(contact.serviceIdBinary) &&
            !contact.e164
          ) {
            log.error('mergeAccountRecord: No serviceId or e164 on contact');
            return undefined;
          }
          convo = window.ConversationController.lookupOrCreate({
            serviceId: fromServiceIdBinaryOrString(
              contact.serviceIdBinary,
              contact.serviceId,
              'AccountRecord.pin.serviceId'
            ),
            e164: contact.e164,
            reason: 'mergeAccountRecord',
          });
        } else if (releaseNotes) {
          convo = signalConversation;
        } else if (legacyGroupId && legacyGroupId.length) {
          const groupId = Bytes.toBinary(legacyGroupId);
          convo = window.ConversationController.get(groupId);
        } else if (groupMasterKey && groupMasterKey.length) {
          const groupFields = deriveGroupFields(groupMasterKey);
          const groupId = Bytes.toBase64(groupFields.id);

          convo = window.ConversationController.get(groupId);
        } else {
          log.error('mergeAccountRecord: Invalid identifier received');
        }

        if (!convo) {
          log.error('mergeAccountRecord: missing conversation id.');
          return undefined;
        }

        return convo;
      })
      .filter(isNotNil);

    const remotelyPinnedConversationIds = remotelyPinnedConversations.map(
      ({ id }) => id
    );

    const conversationsToUnpin = locallyPinnedConversations.filter(
      ({ id }) => !remotelyPinnedConversationIds.includes(id)
    );

    details.push(
      `unpinning=${conversationsToUnpin.length}`,
      `pinning=${remotelyPinnedConversations.length}`
    );

    conversationsToUnpin.forEach(convo => {
      convo.set({ isPinned: false });
      updatedConversations.push(convo);
    });

    remotelyPinnedConversations.forEach(convo => {
      convo.set({ isPinned: true, isArchived: false });
      updatedConversations.push(convo);
    });

    await itemStorage.put(
      'pinnedConversationIds',
      remotelyPinnedConversationIds
    );
  }

  if (Bytes.isNotEmpty(donorSubscriberId)) {
    await itemStorage.put('subscriberId', donorSubscriberId);
  }
  if (donorSubscriberCurrencyCode) {
    await itemStorage.put(
      'subscriberCurrencyCode',
      donorSubscriberCurrencyCode
    );
  }
  if (donorSubscriptionManuallyCancelled != null) {
    await itemStorage.put(
      'donorSubscriptionManuallyCancelled',
      donorSubscriptionManuallyCancelled
    );
  }

  await saveBackupsSubscriberData(backupSubscriberData);
  await saveBackupTier(toNumber(backupTier) ?? undefined);

  await itemStorage.put(
    'payments',
    payments
      ? {
          enabled: payments.enabled,
          entropy: payments.entropy,
        }
      : null
  );

  await itemStorage.put('displayBadgesOnProfile', displayBadgesOnProfile);
  await itemStorage.put('keepMutedChatsArchived', keepMutedChatsArchived);
  await itemStorage.put(
    'notifyForCallsIfMuted',
    fromOptionalBool(notifyForCallsIfMuted) ?? undefined
  );
  await itemStorage.put(
    'notifyForMentionsIfMuted',
    fromOptionalBool(notifyForMentionsIfMuted) ?? undefined
  );
  await itemStorage.put(
    'notifyForRepliesIfMuted',
    fromOptionalBool(notifyForRepliesIfMuted) ?? undefined
  );
  await itemStorage.put(
    'notifyWhenContactJoins',
    fromOptionalBool(notifyWhenContactJoins) ?? undefined
  );
  await itemStorage.put(
    'showUnreadReminders',
    fromOptionalBool(showUnreadReminders) ?? undefined
  );
  {
    let unreadCountBadgeType: UnreadCountBadgeType;
    switch (unreadBadgeType) {
      case Proto.AccountRecord.UnreadBadgeType.UNREAD_CHATS:
        unreadCountBadgeType = 'unread-chats';
        break;
      case Proto.AccountRecord.UnreadBadgeType.UNREAD_MESSAGES:
        unreadCountBadgeType = 'unread-messages';
        break;
      case Proto.AccountRecord.UnreadBadgeType.UNKNOWN_BADGE_TYPE:
      default:
        unreadCountBadgeType = STORAGE_KEY_DEFAULTS.unreadCountBadgeType;
    }

    const previousUnreadCountBadgeType = itemStorage.get(
      'unreadCountBadgeType'
    );
    await itemStorage.put('unreadCountBadgeType', unreadCountBadgeType);
    if (previousUnreadCountBadgeType !== unreadCountBadgeType) {
      window.ConversationController.queueUnreadCountUpdate();
    }
  }
  await itemStorage.put('hasSetMyStoriesPrivacy', hasSetMyStoriesPrivacy);
  {
    await itemStorage.put('hasViewedOnboardingStory', hasViewedOnboardingStory);
    if (hasViewedOnboardingStory) {
      drop(findAndDeleteOnboardingStoryIfExists());
    } else {
      drop(downloadOnboardingStory());
    }
  }
  await itemStorage.put(
    'hasCompletedUsernameOnboarding',
    hasCompletedUsernameOnboarding
  );
  await itemStorage.put(
    'hasSeenGroupStoryEducationSheet',
    hasSeenGroupStoryEducationSheet
  );
  await itemStorage.put(
    'hasSeenAdminDeleteEducationDialog',
    hasSeenAdminDeleteEducationDialog ?? false
  );
  {
    const countMutedConversations =
      fromOptionalBool(includeMutedChatsInBadge) ??
      STORAGE_KEY_DEFAULTS['badge-count-muted-conversations'];
    const previous = itemStorage.get('badge-count-muted-conversations', false);
    await itemStorage.put(
      'badge-count-muted-conversations',
      countMutedConversations
    );
    if (previous !== countMutedConversations) {
      window.ConversationController.queueUnreadCountUpdate();
    }
  }
  await itemStorage.put(
    'reaction-notification',
    fromOptionalBool(reactionNotifications) ??
      STORAGE_KEY_DEFAULTS['reaction-notification']
  );
  {
    await itemStorage.put(
      'hasKeyTransparencyDisabled',
      automaticKeyVerificationDisabled
    );
    if (automaticKeyVerificationDisabled) {
      await keyTransparency.disable();
    }
  }
  {
    const hasStoriesDisabled = storiesDisabled;
    await itemStorage.put('hasStoriesDisabled', hasStoriesDisabled);
    onHasStoriesDisabledChange(hasStoriesDisabled);
  }

  switch (storyViewReceiptsEnabled) {
    case Proto.OptionalBool.ENABLED:
      await itemStorage.put('storyViewReceiptsEnabled', true);
      break;
    case Proto.OptionalBool.DISABLED:
      await itemStorage.put('storyViewReceiptsEnabled', false);
      break;
    case Proto.OptionalBool.UNSET:
    default:
      // Do nothing
      break;
  }

  if (usernameLink?.entropy?.length && usernameLink?.serverId?.length) {
    const oldLink = itemStorage.get('usernameLink');
    if (
      itemStorage.get('usernameLinkCorrupted') &&
      (!oldLink ||
        !Bytes.areEqual(usernameLink.entropy, oldLink.entropy) ||
        !Bytes.areEqual(usernameLink.serverId, oldLink.serverId))
    ) {
      details.push('clearing username link corruption');
      await itemStorage.remove('usernameLinkCorrupted');
    }

    let { color: linkColor } = usernameLink;
    if (
      !isKnownProtoEnumMember(Proto.AccountRecord.UsernameLink.Color, linkColor)
    ) {
      linkColor = 0;
    }

    await Promise.all([
      itemStorage.put('usernameLinkColor', linkColor),
      itemStorage.put('usernameLink', {
        entropy: usernameLink.entropy,
        serverId: usernameLink.serverId,
      }),
    ]);
  } else {
    await Promise.all([
      itemStorage.remove('usernameLinkColor'),
      itemStorage.remove('usernameLink'),
    ]);
  }

  const previousSyncDisabled = itemStorage.get(
    'notificationProfileSyncDisabled',
    false
  );
  if (previousSyncDisabled !== notificationProfileSyncDisabled) {
    log.info(
      `mergeAccountRecord(${storageVersion}): Account just flipped from notificationProfileSyncDisabled=${previousSyncDisabled} to ${notificationProfileSyncDisabled}`
    );
    // oxlint-disable-next-line typescript/await-thenable
    await window.reduxActions.notificationProfiles.setIsSyncEnabled(
      !notificationProfileSyncDisabled,
      { fromStorageService: true }
    );
  }

  const override = notificationProfileManualOverride?.override;
  let overrideToSave: NotificationProfileOverride | undefined;
  if (override) {
    if (override.enabled?.id) {
      overrideToSave = {
        disabledAtMs: undefined,
        enabled: {
          profileId: normalizeNotificationProfileId(
            Bytes.toHex(override.enabled.id),
            'mergeAccountRecord'
          ),
          endsAtMs: toNumber(override.enabled.endAtTimestampMs),
        },
      };
    } else if (override.disabledAtTimestampMs) {
      overrideToSave = {
        disabledAtMs: toNumber(override.disabledAtTimestampMs),
        enabled: undefined,
      };
    } else {
      log.warn(
        'mergeAccountRecord: notificationProfileManualOverride had neither enabled nor disabledAtTimestamp. Clearing local override.'
      );
      overrideToSave = undefined;
    }
  } else {
    overrideToSave = undefined;
  }

  const areWePrimaryDevice = window.ConversationController.areWePrimaryDevice();
  if (notificationProfileSyncDisabled && !areWePrimaryDevice) {
    await itemStorage.put(
      'notificationProfileOverrideFromPrimary',
      overrideToSave
    );
  } else {
    const { updateOverride } = window.reduxActions.notificationProfiles;
    updateOverride(overrideToSave, { fromStorageService: true });
  }

  addUnknownFieldsToConversation(accountRecord, ourConversation, details);

  const oldStorageID = ourConversation.get('storageID');
  const oldStorageVersion = ourConversation.get('storageVersion');

  let needsStorageServiceSync = false;
  let needsProfileFetch = false;

  if (
    !window.ConversationController.areWePrimaryDevice() &&
    profileKey &&
    profileKey.byteLength > 0
  ) {
    const keyChanged = await ourConversation.setProfileKey(
      Bytes.toBase64(profileKey),
      { viaStorageServiceSync: true, reason: 'mergeAccountRecord' }
    );

    if (keyChanged) {
      // Access key is part of Key Transparency request and changing it must
      // delay self monitoring.
      drop(keyTransparency.onKnownIdentifierChange('accessKey'));
    }

    needsProfileFetch ||= keyChanged;
  }
  if (
    window.ConversationController.areWePrimaryDevice() &&
    profileKey &&
    profileKey.byteLength > 0
  ) {
    const ourProfileKeyBase64 = ourConversation.get('profileKey');
    const incomingProfileKeyBase64 = Bytes.toBase64(profileKey);

    if (
      ourProfileKeyBase64 &&
      ourProfileKeyBase64 !== incomingProfileKeyBase64
    ) {
      log.warn(
        'mergeAccountRecord: We are primary, and AccountRecord profileKey does not match.'
      );
      needsStorageServiceSync = true;
    }
  }

  ourConversation.set({
    isArchived: noteToSelfArchived,
    markedUnread: noteToSelfMarkedUnread,
    storageID,
    storageVersion,
    needsStorageServiceSync,
  });

  await ourConversation.updateUsername(dropNull(username || null), {
    shouldSave: false,
    fromStorageService: true,
  });

  const avatarUrl = getProfileAvatarUrlFromRecord(
    accountRecord.avatarUrl,
    accountRecord.avatarUrlPath
  );
  try {
    await ourConversation.setAndMaybeFetchProfileAvatar({
      avatarUrl,
      decryptionKey: profileKey,
    });
  } catch (error) {
    // e.g. a URL on a CDN this version doesn't know; keep the current avatar
    log.warn(
      'mergeAccountRecord: Failed to fetch avatar',
      Errors.toLogFormat(error)
    );
  }

  applyAvatarColor(ourConversation, accountRecord.avatarColor);

  if (releaseNotesChatArchived != null) {
    signalConversation.set({
      isArchived: releaseNotesChatArchived,
    });
  }
  if (releaseNotesChatMarkedUnread != null) {
    signalConversation.set({
      markedUnread: releaseNotesChatMarkedUnread,
    });
  }

  signalConversation.set({
    storageID,
    storageVersion,
    needsStorageServiceSync: false,
  });

  if (releaseNotesChatBlocked != null) {
    await applyMessageRequestState(
      {
        blocked: releaseNotesChatBlocked,
        whitelisted: !releaseNotesChatBlocked,
        blockedAtTimestamp: dropNull(releaseNotesChatBlockedAt),
      },
      signalConversation
    );
  }

  if (releaseNotesChatMutedUntilTimestamp != null) {
    signalConversation.setMuteExpiration(
      MuteExpiration.fromProto(releaseNotesChatMutedUntilTimestamp),
      {
        viaStorageServiceSync: true,
      }
    );
  }

  updatedConversations.push(ourConversation);
  updatedConversations.push(signalConversation);

  return {
    conversation: ourConversation,
    updatedConversations,
    needsProfileFetch,
    oldStorageID,
    oldStorageVersion,
    details,
  };
}

export async function mergeStoryDistributionListRecord(
  storageID: string,
  storageVersion: number,
  storyDistributionListRecord: Proto.StoryDistributionListRecord
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  if (!storyDistributionListRecord.identifier) {
    throw new Error(
      `No storyDistributionList identifier for ${redactedStorageID}`
    );
  }

  const isMyStory = Bytes.areEqual(
    MY_STORY_BYTES,
    storyDistributionListRecord.identifier
  );

  let listId: StoryDistributionIdString;
  if (isMyStory) {
    listId = MY_STORY_ID;
  } else {
    const uuid = bytesToUuid(storyDistributionListRecord.identifier);
    strictAssert(uuid, 'mergeStoryDistributionListRecord: no distribution id');
    listId = normalizeStoryDistributionId(
      uuid,
      'mergeStoryDistributionListRecord'
    );
  }

  const localStoryDistributionList =
    await DataReader.getStoryDistributionWithMembers(listId);
  let senderKeyInfo = localStoryDistributionList?.senderKeyInfo;

  const details = logRecordChanges(
    localStoryDistributionList == null
      ? undefined
      : toStoryDistributionListRecord(localStoryDistributionList),
    storyDistributionListRecord
  );

  let remoteListMembers: Array<ServiceIdString>;

  if (storyDistributionListRecord.recipientServiceIdsBinary?.length) {
    remoteListMembers =
      storyDistributionListRecord.recipientServiceIdsBinary.map(id =>
        fromServiceIdBinaryOrString(id, undefined, 'unused')
      );
  } else if (storyDistributionListRecord.recipientServiceIds?.length) {
    remoteListMembers = storyDistributionListRecord.recipientServiceIds.map(
      id => normalizeServiceId(id, 'mergeStoryDistributionListRecord')
    );
  } else {
    remoteListMembers = [];
  }

  const deletedAtTimestamp = getTimestampFromLong(
    storyDistributionListRecord.deletedAtTimestamp
  );

  if (senderKeyInfo?.distributionId && deletedAtTimestamp) {
    const ourAddress = getOurAddress();
    const ourAci = itemStorage.user.getCheckedAci();
    await signalProtocolStore.removeSenderKey(
      new QualifiedAddress(ourAci, ourAddress),
      senderKeyInfo.distributionId
    );
    senderKeyInfo = undefined;
  }

  if (storyDistributionListRecord.$unknown) {
    details.push('adding unknown fields');
  }

  const storyDistribution: StoryDistributionWithMembersType = {
    id: listId,
    name: storyDistributionListRecord.name,
    deletedAtTimestamp: isMyStory ? undefined : deletedAtTimestamp,
    allowsReplies: storyDistributionListRecord.allowsReplies,
    isBlockList: storyDistributionListRecord.isBlockList,
    members: remoteListMembers,
    senderKeyInfo,

    storageID,
    storageVersion,
    storageUnknownFields: toStorageUnknownFields(
      storyDistributionListRecord.$unknown
    ),
    storageNeedsSync: false,
  };

  if (!localStoryDistributionList) {
    await DataWriter.createNewStoryDistribution(storyDistribution);

    const shouldSave = false;
    window.reduxActions.storyDistributionLists.createDistributionList(
      storyDistribution.name,
      remoteListMembers,
      storyDistribution,
      shouldSave
    );

    return {
      details,
    };
  }

  const oldStorageID = localStoryDistributionList.storageID;
  const oldStorageVersion = localStoryDistributionList.storageVersion;

  const needsToClearUnknownFields =
    !storyDistributionListRecord.$unknown &&
    localStoryDistributionList.storageUnknownFields;

  if (needsToClearUnknownFields) {
    details.push('clearing unknown fields');
  }

  const isBadRemoteData = !deletedAtTimestamp && !storyDistribution.name;
  if (isBadRemoteData) {
    Object.assign(storyDistribution, {
      name: localStoryDistributionList.name,
      members: localStoryDistributionList.members,
    });
  }

  const localMembersListSet = new Set(localStoryDistributionList.members);
  const toAdd: Array<ServiceIdString> = remoteListMembers.filter(
    serviceId => !localMembersListSet.has(serviceId)
  );

  const remoteMemberListSet = new Set(remoteListMembers);
  const toRemove: Array<ServiceIdString> =
    localStoryDistributionList.members.filter(
      serviceId => !remoteMemberListSet.has(serviceId)
    );

  details.push('updated');
  await DataWriter.modifyStoryDistributionWithMembers(storyDistribution, {
    toAdd,
    toRemove,
  });
  window.reduxActions.storyDistributionLists.modifyDistributionList({
    allowsReplies: storyDistribution.allowsReplies,
    deletedAtTimestamp: storyDistribution.deletedAtTimestamp,
    id: storyDistribution.id,
    isBlockList: storyDistribution.isBlockList,
    membersToAdd: toAdd,
    membersToRemove: toRemove,
    name: storyDistribution.name,
  });

  return {
    details,
    oldStorageID,
    oldStorageVersion,
  };
}

export async function mergeInstalledStickerPackRecord(
  storageID: string,
  storageVersion: number,
  stickerPackRecord: Proto.InstalledStickerPackRecord
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  if (!stickerPackRecord.packId || Bytes.isEmpty(stickerPackRecord.packId)) {
    throw new Error(
      `No installedStickerPackRecord identifier for ${redactedStorageID}`
    );
  }

  const id = Bytes.toHex(stickerPackRecord.packId);

  const localStickerPack = await DataReader.getStickerPackInfo(id);

  const details = logRecordChanges(
    localStickerPack == null
      ? undefined
      : toInstalledStickerPackRecord(localStickerPack),
    stickerPackRecord
  );

  const remoteDeletedAtTimestamp = toNumber(
    stickerPackRecord.deletedAtTimestamp
  );

  if (stickerPackRecord.$unknown) {
    details.push('adding unknown fields');
  }
  const storageUnknownFields = toStorageUnknownFields(
    stickerPackRecord.$unknown
  );

  let stickerPack: StickerPackInfoType;
  if (remoteDeletedAtTimestamp) {
    stickerPack = {
      id,
      uninstalledAt: remoteDeletedAtTimestamp,
      storageID,
      storageVersion,
      storageUnknownFields,
      storageNeedsSync: false,
    };
  } else {
    if (
      !stickerPackRecord.packKey ||
      Bytes.isEmpty(stickerPackRecord.packKey)
    ) {
      throw new Error(
        `No installedStickerPackRecord key for ${redactedStorageID}`
      );
    }

    stickerPack = {
      id,
      key: Bytes.toBase64(stickerPackRecord.packKey),
      position:
        'position' in stickerPackRecord
          ? stickerPackRecord.position
          : (localStickerPack?.position ?? undefined),
      storageID,
      storageVersion,
      storageUnknownFields,
      storageNeedsSync: false,
    };
  }

  const oldStorageID = localStickerPack?.storageID;
  const oldStorageVersion = localStickerPack?.storageVersion;

  const needsToClearUnknownFields =
    !stickerPack.storageUnknownFields && localStickerPack?.storageUnknownFields;

  if (needsToClearUnknownFields) {
    details.push('clearing unknown fields');
  }

  const wasUninstalled = Boolean(localStickerPack?.uninstalledAt);
  const isUninstalled = Boolean(stickerPack.uninstalledAt);

  const newPosition = stickerPack.position ?? undefined;
  details.push(
    `wasUninstalled=${wasUninstalled}`,
    `isUninstalled=${isUninstalled}`,
    `oldPosition=${localStickerPack?.position ?? '?'}`,
    `newPosition=${newPosition ?? '?'}`
  );

  if (!wasUninstalled && isUninstalled) {
    if (localStickerPack != null) {
      assertDev(localStickerPack.key, 'Installed sticker pack has no key');
      window.reduxActions.stickers.uninstallStickerPack(
        localStickerPack.id,
        localStickerPack.key,
        {
          actionSource: 'storageService',
          uninstalledAt: stickerPack.uninstalledAt,
        }
      );
    } else {
      strictAssert(
        stickerPack.key == null && stickerPack.uninstalledAt != null,
        'Created sticker pack must be already uninstalled'
      );
      await DataWriter.addUninstalledStickerPack(stickerPack);
    }
  } else if ((!localStickerPack || wasUninstalled) && !isUninstalled) {
    assertDev(stickerPack.key, 'Sticker pack does not have key');

    const status = Stickers.getStickerPackStatus(stickerPack.id);
    if (status === 'downloaded') {
      window.reduxActions.stickers.installStickerPack(
        stickerPack.id,
        stickerPack.key,
        {
          actionSource: 'storageService',
          position: newPosition,
        }
      );
    } else {
      drop(
        Stickers.downloadStickerPack(stickerPack.id, stickerPack.key, {
          finalStatus: 'installed',
          actionSource: 'storageService',
          position: newPosition,
        })
      );
    }
  } else if (
    localStickerPack &&
    !isUninstalled &&
    newPosition &&
    newPosition !== localStickerPack?.position
  ) {
    window.reduxActions.stickers.stickerPackUpdated(localStickerPack.id, {
      position: newPosition,
    });
  }

  await DataWriter.updateStickerPackInfo(stickerPack);

  const shouldDrop =
    remoteDeletedAtTimestamp > 0 &&
    isOlderThan(remoteDeletedAtTimestamp, getMessageQueueTime());

  return {
    details,
    oldStorageID,
    oldStorageVersion,
    shouldDrop,
  };
}

export async function mergeFavoriteStickerRecord(
  storageID: string,
  storageVersion: number,
  storageRecord: Proto.FavoriteStickerRecord
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  const {
    packId: packIdRaw,
    packKey: packKeyRaw,
    stickerId,
    deletedAtTimestamp: deletedAtTimestampRaw,
    favoritedAtTimestamp: favoritedAtTimestampRaw,
  } = storageRecord;
  if (!packIdRaw || Bytes.isEmpty(packIdRaw)) {
    throw new Error(`No favoriteStickerRecord packId for ${redactedStorageID}`);
  }

  const packId = Bytes.toHex(packIdRaw);
  const remoteDeletedAtTimestamp = toNumber(deletedAtTimestampRaw);
  const remoteFavoritedAtTimestamp = toNumber(favoritedAtTimestampRaw);

  const localFavoriteSticker = await DataReader.getFavoriteSticker({
    packId,
    stickerId,
  });
  const oldStorageID = localFavoriteSticker?.storageID;
  const oldStorageVersion = localFavoriteSticker?.storageVersion;
  const wasDeletedLocally = Boolean(localFavoriteSticker?.deletedAtTimestampMs);

  const details = logRecordChanges(
    localFavoriteSticker == null
      ? undefined
      : toFavoriteStickerPackRecord(localFavoriteSticker),
    storageRecord
  );

  const storageUnknownFields =
    toStorageUnknownFields(storageRecord.$unknown) ?? undefined;
  const needsToClearUnknownFields =
    !storageRecord.$unknown && localFavoriteSticker?.storageUnknownFields;
  if (needsToClearUnknownFields) {
    details.push('clearing unknown fields');
  }

  const isDeleted = remoteDeletedAtTimestamp > 0;
  const shouldDrop =
    isDeleted && isOlderThan(remoteDeletedAtTimestamp, getMessageQueueTime());

  details.push(
    `wasDeletedLocally=${wasDeletedLocally}`,
    `isDeleted=${isDeleted}`
  );

  let favoriteSticker: Stickers.FavoriteStickerType | null;
  if (shouldDrop) {
    // Tombstone has aged out, so we can delete it.
    favoriteSticker = null;
    if (localFavoriteSticker) {
      await DataWriter.deleteFavoriteSticker({ packId, stickerId });
    }
  } else {
    if (isDeleted) {
      // Save tombstone
      favoriteSticker = {
        packId,
        packKey: undefined,
        stickerId,
        deletedAtTimestampMs: remoteDeletedAtTimestamp,
        favoritedAtTimestampMs: undefined,
        status: 'deleted',
        storageID,
        storageVersion,
        storageUnknownFields,
        storageNeedsSync: false,
      };
    } else {
      // Save current favorite
      if (!packKeyRaw || Bytes.isEmpty(packKeyRaw)) {
        throw new Error(
          `No favoriteSticker packKey for installed favorite ${redactedStorageID}`
        );
      }

      const packKey = Bytes.toBase64(packKeyRaw);

      const localStatus = localFavoriteSticker?.status;
      let status: Stickers.FavoriteStickerStatusType;
      if (localStatus === 'installed') {
        status = 'installed';
      } else {
        status = 'known';
      }

      favoriteSticker = {
        packId,
        packKey,
        stickerId,
        deletedAtTimestampMs: undefined,
        favoritedAtTimestampMs: remoteFavoritedAtTimestamp,
        status,
        storageID,
        storageVersion,
        storageUnknownFields,
        storageNeedsSync: false,
      };
    }

    if (localFavoriteSticker) {
      await DataWriter.updateFavoriteSticker(favoriteSticker);
    } else {
      await DataWriter.createFavoriteSticker(favoriteSticker);
    }
  }

  if (isDeleted || shouldDrop) {
    if (localFavoriteSticker && localFavoriteSticker.status !== 'deleted') {
      drop(uninstallFavoriteSticker({ packId, stickerId }));
    }
  } else if (favoriteSticker) {
    if (localFavoriteSticker?.status !== 'installed') {
      drop(installFavoriteSticker(favoriteSticker, 'storageService'));
    } else if (
      localFavoriteSticker.favoritedAtTimestampMs !==
      favoriteSticker.favoritedAtTimestampMs
    ) {
      window.reduxActions.stickers.reloadFavoriteStickers();
    }
  }

  return {
    details,
    oldStorageID,
    oldStorageVersion,
    shouldDrop,
  };
}

export async function mergeHiddenStickerPackRecord(
  storageID: string,
  storageVersion: number,
  storageRecord: Proto.HiddenStickerPackRecord
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  const {
    packId: packIdRaw,
    packKey: packKeyRaw,
    unhiddenAtTimestamp: unhiddenAtTimestampRaw,
  } = storageRecord;
  if (!packIdRaw || Bytes.isEmpty(packIdRaw)) {
    throw new Error(
      `No hiddenStickerPackRecord packId for ${redactedStorageID}`
    );
  }

  const packId = Bytes.toHex(packIdRaw);
  const remoteUnhiddenAtTimestamp = toNumber(unhiddenAtTimestampRaw);

  const localHiddenPack = await DataReader.getHiddenStickerPack(packId);
  const oldStorageID = localHiddenPack?.storageID;
  const oldStorageVersion = localHiddenPack?.storageVersion;
  const wasDeletedLocally = Boolean(localHiddenPack?.unhiddenAtTimestampMs);

  const details = logRecordChanges(
    localHiddenPack == null
      ? undefined
      : toHiddenStickerPackRecord(localHiddenPack),
    storageRecord
  );

  const storageUnknownFields =
    toStorageUnknownFields(storageRecord.$unknown) ?? undefined;
  const needsToClearUnknownFields =
    !storageRecord.$unknown && localHiddenPack?.storageUnknownFields;
  if (needsToClearUnknownFields) {
    details.push('clearing unknown fields');
  }

  const isDeleted = remoteUnhiddenAtTimestamp > 0;
  const shouldDrop =
    isDeleted && isOlderThan(remoteUnhiddenAtTimestamp, getMessageQueueTime());

  details.push(
    `wasDeletedLocally=${wasDeletedLocally}`,
    `isDeleted=${isDeleted}`
  );

  let hiddenPack: Stickers.HiddenStickerPackType | null;
  if (shouldDrop) {
    // Tombstone has aged out, so we can delete it.
    hiddenPack = null;
    if (localHiddenPack) {
      await DataWriter.deleteHiddenStickerPack(packId);
    }
  } else {
    if (isDeleted) {
      // Save tombstone
      hiddenPack = {
        packId,
        packKey: undefined,
        unhiddenAtTimestampMs: remoteUnhiddenAtTimestamp,
        storageID,
        storageVersion,
        storageUnknownFields,
        storageNeedsSync: false,
      };
    } else {
      // Save active hidden pack
      if (!packKeyRaw || Bytes.isEmpty(packKeyRaw)) {
        throw new Error(
          `No hiddenStickerPack packKey for active hidden pack ${redactedStorageID}`
        );
      }

      const packKey = Bytes.toBase64(packKeyRaw);

      hiddenPack = {
        packId,
        packKey,
        unhiddenAtTimestampMs: undefined,
        storageID,
        storageVersion,
        storageUnknownFields,
        storageNeedsSync: false,
      };
    }

    if (localHiddenPack) {
      await DataWriter.updateHiddenStickerPack(hiddenPack);
    } else {
      await DataWriter.createHiddenStickerPack(hiddenPack);
    }
  }

  const isPackHiddenLocally = Boolean(
    localHiddenPack && !localHiddenPack.unhiddenAtTimestampMs
  );
  if (isDeleted || shouldDrop) {
    // Unhiding a pack
    if (isPackHiddenLocally) {
      window.reduxActions.stickers.removeHiddenStickerPack(packId);
    }
  } else if (hiddenPack) {
    if (!isPackHiddenLocally) {
      window.reduxActions.stickers.addHiddenStickerPack(packId);
    }
  }

  return {
    details,
    oldStorageID,
    oldStorageVersion,
    shouldDrop,
  };
}

function getEarliestTimestamp(
  ...timestamps: Array<number | null | undefined>
): number | undefined {
  const normalized = timestamps.filter(
    (timestamp): timestamp is number => timestamp != null && timestamp > 0
  );
  if (normalized.length === 0) {
    return undefined;
  }

  return Math.min(...normalized);
}

export async function mergeCallLinkRecord(
  storageID: string,
  storageVersion: number,
  callLinkRecord: Proto.CallLinkRecord
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  // callLinkRecords must have rootKey
  if (!callLinkRecord.rootKey) {
    return { shouldDrop: true, details: ['no rootKey'] };
  }

  const rootKeyString = fromRootKeyBytes(callLinkRecord.rootKey);
  const adminKeyString = callLinkRecord.adminPasskey
    ? fromAdminKeyBytes(callLinkRecord.adminPasskey)
    : null;

  const roomId = getRoomIdFromRootKeyString(rootKeyString);
  const logId = `mergeCallLinkRecord(${redactedStorageID}, ${roomId})`;

  const localCallLinkDbRecord =
    await DataReader.getCallLinkRecordByRoomId(roomId);
  const defunctCallLink = await DataReader.getDefunctCallLinkByRoomId(roomId);

  const details = logRecordChanges(
    localCallLinkDbRecord == null
      ? undefined
      : toCallLinkRecord(localCallLinkDbRecord),
    callLinkRecord
  );

  const deletedAt =
    getEarliestTimestamp(
      toNumber(callLinkRecord.deletedAtTimestampMs),
      localCallLinkDbRecord?.deletedAt,
      defunctCallLink?.addedAt
    ) || null;
  const shouldDrop = Boolean(
    deletedAt && isOlderThan(deletedAt, getMessageQueueTime())
  );
  if (shouldDrop) {
    details.push(
      `expired deleted call link deletedAt=${deletedAt}; scheduling for removal`
    );
  }

  const callLinkDbRecord: CallLinkRecord = {
    roomId,
    rootKey: callLinkRecord.rootKey,
    adminKey: callLinkRecord.adminPasskey ?? null,
    name: localCallLinkDbRecord?.name ?? '',
    restrictions: localCallLinkDbRecord?.restrictions ?? 0,
    expiration: localCallLinkDbRecord?.expiration ?? null,
    revoked: localCallLinkDbRecord?.revoked === 1 ? 1 : 0,
    deleted: deletedAt ? 1 : 0,
    deletedAt,

    storageID,
    storageVersion,
    storageUnknownFields: toStorageUnknownFields(callLinkRecord.$unknown),
    storageNeedsSync: 0,
  };

  if (!localCallLinkDbRecord) {
    if (deletedAt) {
      if (defunctCallLink) {
        details.push(
          `updating known defunct call link; deletedAt=${deletedAt}`
        );
        await DataWriter.updateDefunctCallLink({
          roomId,
          rootKey: rootKeyString,
          adminKey: null,
          addedAt: deletedAt,
          storageID,
          storageVersion,
          storageUnknownFields: callLinkDbRecord.storageUnknownFields,
          storageNeedsSync: false,
        });
      } else {
        details.push(
          `creating defunct call link, given no matching local record; deletedAt=${deletedAt}`
        );
        await DataWriter.insertDefunctCallLink({
          roomId,
          rootKey: rootKeyString,
          adminKey: null,
          addedAt: deletedAt,
          storageID,
          storageVersion,
          storageUnknownFields: callLinkDbRecord.storageUnknownFields,
          storageNeedsSync: false,
        });
        drop(
          defunctCallLinkCleanupService.trigger('just added defunct call link')
        );
      }
    } else if (callLinkRefreshJobQueue.hasPendingCallLink(rootKeyString)) {
      details.push('pending call link refresh, updating storage fields');
      callLinkRefreshJobQueue.updatePendingCallLinkStorageFields(
        rootKeyString,
        {
          storageID,
          storageVersion,
          storageUnknownFields: callLinkDbRecord.storageUnknownFields,
          storageNeedsSync: false,
        }
      );
    } else {
      details.push('new call link, enqueueing call link refresh and create');

      // Queue a job to refresh the call link to confirm its existence.
      // Include the bundle of call link data so we can insert the call link
      // after confirmation.
      const callLink = callLinkFromRecord(callLinkDbRecord);
      drop(
        callLinkRefreshJobQueue.add({
          rootKey: callLink.rootKey,
          adminKey: callLink.adminKey,
          storageID: callLink.storageID,
          storageVersion: callLink.storageVersion,
          storageUnknownFields: callLink.storageUnknownFields,
          source: `storage.mergeCallLinkRecord(${redactedStorageID})`,
        })
      );
    }

    return {
      details,
      shouldDrop,
    };
  }

  const oldStorageID = localCallLinkDbRecord.storageID || undefined;
  const oldStorageVersion = localCallLinkDbRecord.storageVersion || undefined;

  const needsToClearUnknownFields =
    !callLinkRecord.$unknown && localCallLinkDbRecord.storageUnknownFields;
  if (needsToClearUnknownFields) {
    details.push('clearing unknown fields');
  }

  const isBadRemoteData = Boolean(deletedAt && adminKeyString);
  if (isBadRemoteData) {
    log.warn(
      `${logId}: Found bad remote data: deletedAtTimestampMs and adminPasskey were both present. Assuming deleted.`
    );
  }

  // First update local record
  details.push('updated');
  const callLink = callLinkFromRecord(callLinkDbRecord);
  await DataWriter.updateCallLink(callLink);

  // Deleted in storage but we have it locally: Delete locally too and update redux
  if (deletedAt && localCallLinkDbRecord.deleted !== 1) {
    // Another device deleted the link and uploaded to storage, and we learned about it
    log.info(`${logId}: Discovered deleted call link, marking deleted locally`);
    details.push('marking deleted locally');
    // No need to delete via RingRTC as we assume the originating device did that already
    await DataWriter.markCallLinkDeleted(roomId, deletedAt);
    window.reduxActions.calling.handleCallLinkDelete({ roomId });
    drop(callLinkCleanupService.trigger('marked call link deleted'));
  } else if (!deletedAt && localCallLinkDbRecord.deleted === 1) {
    // Not deleted in storage, but we've marked it as deleted locally.
    // Skip doing anything, we will update things locally after sync.
    log.warn(`${logId}: Found call link, but it was marked deleted locally.`);
  } else {
    window.reduxActions.calling.handleCallLinkUpdate({
      rootKey: rootKeyString,
      adminKey: adminKeyString,
    });
  }

  return {
    details,
    shouldDrop,
    oldStorageID,
    oldStorageVersion,
  };
}

function protoToChatFolderType(
  folderType: Proto.ChatFolderRecord['folderType']
) {
  if (folderType === Proto.ChatFolderRecord.FolderType.ALL) {
    return ChatFolderType.ALL;
  }
  if (folderType === Proto.ChatFolderRecord.FolderType.CUSTOM) {
    return ChatFolderType.CUSTOM;
  }
  return ChatFolderType.UNKNOWN;
}

function recipientToConversationId(
  recipient: Proto.Recipient,
  logPrefix: string
): string | undefined {
  let match: ConversationModel | undefined;
  if (recipient.identifier?.contact != null) {
    const serviceId = fromServiceIdBinaryOrString(
      recipient.identifier.contact.serviceIdBinary,
      recipient.identifier.contact.serviceId,
      `${logPrefix}.recipientToConversationId`
    );
    match = window.ConversationController.get(serviceId);
    match ??= window.ConversationController.get(
      recipient.identifier.contact.e164
    );
  } else if (
    recipient.identifier?.groupMasterKey != null &&
    recipient.identifier?.groupMasterKey.byteLength !== 0
  ) {
    const secretParams = deriveGroupSecretParams(
      recipient.identifier.groupMasterKey
    );
    const groupId = Bytes.toBase64(deriveGroupID(secretParams));
    match = window.ConversationController.get(groupId);
  } else if (
    recipient.identifier?.legacyGroupId != null &&
    recipient.identifier.legacyGroupId.byteLength !== 0
  ) {
    const groupId = Bytes.toBinary(recipient.identifier.legacyGroupId);
    match = window.ConversationController.get(groupId);
  } else {
    throw new Error('Unexpected type of recipient');
  }
  if (!match) {
    log.warn(`${logPrefix}: unknown recipient, dropping`);
    return undefined;
  }
  return match.id;
}

function recipientsToConversationIds(
  recipients: ReadonlyArray<Proto.Recipient>,
  logPrefix: string
): ReadonlyArray<string> {
  return recipients
    .map(recipient => {
      return recipientToConversationId(recipient, logPrefix);
    })
    .filter(isNotNil);
}

export async function mergeChatFolderRecord(
  storageID: string,
  storageVersion: number,
  remoteChatFolderRecord: Proto.ChatFolderRecord
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });

  if (remoteChatFolderRecord.id == null) {
    return { shouldDrop: true, details: ['no id'] };
  }

  const idString = bytesToUuid(remoteChatFolderRecord.id) as ChatFolderId;
  const logPrefix = `mergeChatFolderRecord(${redactedStorageID}, idString)`;
  const localChatFolder = await DataReader.getChatFolder(idString);

  const localDeletedAt = localChatFolder?.deletedAtTimestampMs ?? 0;
  const deletedAtTimestampMs: number =
    getEarliestTimestamp(
      toNumber(remoteChatFolderRecord.deletedAtTimestampMs),
      localChatFolder?.deletedAtTimestampMs
    ) || 0;

  const remoteChatFolder: ChatFolder = {
    id: idString,
    folderType: protoToChatFolderType(
      remoteChatFolderRecord.folderType ??
        Proto.ChatFolderRecord.FolderType.UNKNOWN
    ),
    name: remoteChatFolderRecord.name ?? '',
    position: remoteChatFolderRecord.position ?? CHAT_FOLDER_DELETED_POSITION,
    showOnlyUnread: remoteChatFolderRecord.showOnlyUnread ?? false,
    showMutedChats: remoteChatFolderRecord.showMutedChats ?? false,
    includeAllIndividualChats:
      remoteChatFolderRecord.includeAllIndividualChats ?? false,
    includeAllGroupChats: remoteChatFolderRecord.includeAllGroupChats ?? false,
    includedConversationIds: recipientsToConversationIds(
      remoteChatFolderRecord.includedRecipients ?? [],
      logPrefix
    ),
    excludedConversationIds: recipientsToConversationIds(
      remoteChatFolderRecord.excludedRecipients ?? [],
      logPrefix
    ),
    deletedAtTimestampMs,

    storageID,
    storageVersion,
    storageUnknownFields:
      remoteChatFolderRecord.$unknown != null
        ? Bytes.concatenate(remoteChatFolderRecord.$unknown)
        : null,
    storageNeedsSync: false,
  };

  if (remoteChatFolder.folderType === ChatFolderType.ALL) {
    log.info(`${logPrefix}: Updating or inserting all chats folder`);
    await DataWriter.upsertAllChatsChatFolderFromSync(remoteChatFolder);
  } else if (deletedAtTimestampMs > 0) {
    if (localChatFolder == null) {
      log.info(
        `${logPrefix}: creating deleted chat folder with deletedAtTimestampMs=${deletedAtTimestampMs}`
      );
      await DataWriter.createChatFolder(remoteChatFolder);
      drop(
        chatFolderCleanupService.trigger(
          'mergeChatFolderRecord: created deleted chat folder'
        )
      );
    } else if (localDeletedAt === deletedAtTimestampMs) {
      log.info(
        `${logPrefix}: skipping deleted chat folder, local record already deleted`
      );
    } else if (localDeletedAt > 0) {
      log.info(`${logPrefix}: updating deleted chat folder timestamp`);

      await DataWriter.updateChatFolderDeletedAtTimestampMsFromSync(
        remoteChatFolder.id,
        // `deletedAtTimestampMs` should already be the earlier delete timestamp
        deletedAtTimestampMs
      );
      drop(chatFolderCleanupService.trigger('storage: updated timestamp'));
    } else {
      log.info(`${logPrefix}: deleting chat folder`);
      await DataWriter.markChatFolderDeleted(
        remoteChatFolder.id,
        deletedAtTimestampMs,
        false
      );
      drop(chatFolderCleanupService.trigger('storage: deleted chat folder'));
    }
  } else if (localChatFolder == null) {
    log.info(`${logPrefix}: creating new chat folder`);
    await DataWriter.createChatFolder(remoteChatFolder);
  } else {
    log.info(`${logPrefix}: updating existing chat folder`);
    await DataWriter.updateChatFolder(remoteChatFolder);
  }

  window.reduxActions.chatFolders.refetchChatFolders();

  const details = logRecordChanges(
    localChatFolder != null ? toChatFolderRecord(localChatFolder) : undefined,
    remoteChatFolderRecord
  );

  const shouldDrop =
    remoteChatFolder.deletedAtTimestampMs > 0 &&
    isOlderThan(remoteChatFolder.deletedAtTimestampMs, getMessageQueueTime());

  return {
    details,
    shouldDrop,
    oldStorageID: localChatFolder?.storageID ?? undefined,
    oldStorageVersion: localChatFolder?.storageVersion ?? undefined,
  };
}

function cleanNotificationProfileForComparision(
  profile: NotificationProfileType
): Omit<NotificationProfileType, 'id'> & {
  id: null;
} {
  return {
    ...profile,
    // Color and id are randomly assigned; profiles made on different devices will differ
    id: null,
    color: 0,
    // If we really just care about structure, then we shouldn't consider this
    createdAtMs: 0,
    // Storage services details could easily get out of date
    storageID: null,
    storageNeedsSync: false,
    storageVersion: null,
    storageUnknownFields: undefined,
  };
}

export function prepareForDisabledNotificationProfileSync(): {
  toAdd: Array<NotificationProfileType>;
  newOverride: NotificationProfileOverride | undefined;
} {
  const logId = 'prepareForDisabledNotificationProfileSync';
  const state = window.reduxStore.getState();
  const { profiles } = state.notificationProfiles;
  let newOverride: NotificationProfileOverride | undefined = itemStorage.get(
    'notificationProfileOverride'
  );

  const notDeletedProfiles = profiles.filter(
    profile =>
      profile.storageID &&
      (profile.deletedAtTimestampMs == null ||
        profile.deletedAtTimestampMs === 0)
  );

  const toAdd: Array<NotificationProfileType> = [];

  notDeletedProfiles.forEach(profile => {
    const localId = generateNotificationProfileId();
    toAdd.push({
      ...omit(profile, 'storageID', 'storageVersion', 'storageUnknownFields'),
      id: localId,
      storageNeedsSync: true,
      // Note: we check for createdAtMs + 1 downfile for conflict detection
      createdAtMs: profile.createdAtMs + 1,
    });

    if (newOverride?.enabled?.profileId === profile.id) {
      log.info(
        `${logId}: Override referenced now-remote match; updating to local profile`
      );
      newOverride = {
        disabledAtMs: undefined,
        enabled: {
          endsAtMs: newOverride.enabled.endsAtMs,
          profileId: localId,
        },
      };
    }
  });

  log.info(`${logId}: Duplicated ${toAdd.length} profiles`);
  return {
    newOverride,
    toAdd,
  };
}

export function prepareForEnabledNotificationProfileSync(): {
  newOverride: NotificationProfileOverride | undefined;
  toAdd: Array<NotificationProfileType>;
  toRemove: Array<NotificationProfileType>;
} {
  const logId = 'prepareForEnabledNotificationProfileSync';
  const state = window.reduxStore.getState();
  const { profiles } = state.notificationProfiles;
  let newOverride: NotificationProfileOverride | undefined = itemStorage.get(
    'notificationProfileOverride'
  );

  const notDeletedProfiles = profiles.filter(
    profile =>
      profile.deletedAtTimestampMs == null || profile.deletedAtTimestampMs === 0
  );
  const withCleaned = notDeletedProfiles.map(profile => ({
    clean: cleanNotificationProfileForComparision(profile),
    profile,
  }));
  const result = partition(withCleaned, item => item.profile.storageID);
  const remoteProfiles = result[0];
  let localProfiles = result[1];

  const toRemove: Array<NotificationProfileType> = [];

  remoteProfiles.forEach(remote => {
    const localMatch = localProfiles.find(local =>
      isEqual(remote.clean, local.clean)
    );

    if (localMatch) {
      log.info(
        `${logId}: Found local record that matches. Dropping local in favor of remote`
      );
      toRemove.push(localMatch.profile);
      localProfiles = without(localProfiles, localMatch);

      if (newOverride?.enabled?.profileId === localMatch.profile.id) {
        log.info(
          `${logId}: Override referenced local match; updating to remote profile`
        );
        newOverride = {
          disabledAtMs: undefined,
          enabled: {
            endsAtMs: newOverride.enabled.endsAtMs,
            profileId: remote.profile.id,
          },
        };
      }
    }
  });

  const toAdd: Array<NotificationProfileType> = [];
  localProfiles.forEach(local => {
    if (
      remoteProfiles.some(
        remote =>
          remote.profile.name === local.profile.name &&
          // Note: when we create local copies above, we use original.createdAtMs + 1
          remote.profile.createdAtMs + 1 === local.profile.createdAtMs
      )
    ) {
      log.info(
        `${logId}: Found local record that indicates divergence; adding copy label`
      );
      toRemove.push(local.profile);
      toAdd.push({
        ...local.profile,
        name: window.SignalContext.i18n('icu:NotificationProfile--copy-label', {
          profileName: local.profile.name,
        }),
      });
    }
  });

  log.info(
    `${logId}: Removed ${toRemove.length} profiles, added ${toAdd.length} profiles`
  );
  return {
    newOverride,
    toAdd,
    toRemove,
  };
}

export async function mergeNotificationProfileRecord(
  storageID: string,
  storageVersion: number,
  profileRecord: Proto.NotificationProfile
): Promise<MergeResultType> {
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });
  const {
    id,
    name,
    color,
    emoji,
    createdAtMs,
    allowAllCalls,
    allowAllMentions,
    allowedMembers,
    scheduleEnabled,
    scheduleStartTime,
    scheduleEndTime,
    scheduleDaysEnabled,
    deletedAtTimestampMs,
  } = profileRecord;
  // NotificationProfile records must have id
  if (!id) {
    return { shouldDrop: true, details: ['no id'] };
  }
  // NotificationProfile records must have name
  if (!name) {
    return { shouldDrop: true, details: ['no name'] };
  }

  const details: Array<string> = [];

  const idString = normalizeNotificationProfileId(
    Bytes.toHex(id),
    'storage service merge',
    log
  );
  const logId = `mergeNotificationProfileRecord(${redactedStorageID}, ${redactNotificationProfileId(idString)})`;
  const localProfile = await DataReader.getNotificationProfileById(idString);

  // Note deletedAtTimestampMs can be 0
  const deletedAt = toNumber(deletedAtTimestampMs) || null;
  const shouldDrop = Boolean(
    deletedAt && isOlderThan(deletedAt, getMessageQueueTime())
  );
  if (shouldDrop) {
    details.push(
      `expired deleted notification profile deletedAt=${deletedAt}; scheduling for removal`
    );
  }

  const allowedMemberConversationIds = recipientsToConversationIds(
    allowedMembers || [],
    logId
  );

  if (localProfile?.storageNeedsSync) {
    log.warn(
      `${logId}: Local record had storageNeedsSync=true, but we're updating from remote`
    );
  }

  const localDeletedAt = localProfile?.deletedAtTimestampMs;
  const newProfile: NotificationProfileType = {
    id: idString,
    name,
    emoji:
      emoji != null
        ? Emoji.unsafeCastMaybeInvalidStringToVariant(emoji)
        : undefined,
    color: dropNull(color) ?? DEFAULT_PROFILE_COLOR,
    createdAtMs: toNumber(createdAtMs) ?? Date.now(),
    allowAllCalls,
    allowAllMentions,
    allowedMembers: new Set(allowedMemberConversationIds),
    scheduleEnabled,
    scheduleStartTime: dropNull(scheduleStartTime),
    scheduleEndTime: dropNull(scheduleEndTime),
    scheduleDaysEnabled: fromDayOfWeekArray(
      scheduleDaysEnabled.map(day => {
        return isKnownProtoEnumMember(Proto.NotificationProfile.DayOfWeek, day)
          ? day
          : Proto.NotificationProfile.DayOfWeek.UNKNOWN;
      })
    ),
    deletedAtTimestampMs: getEarliestTimestamp(localDeletedAt, deletedAt),
    storageID,
    storageVersion,
    storageUnknownFields:
      toStorageUnknownFields(profileRecord.$unknown) ?? undefined,
    storageNeedsSync: false,
  };

  const { profileWasCreated, profileWasUpdated } =
    window.reduxActions.notificationProfiles;

  if (!localProfile) {
    details.push(
      `created new notification profile; deletedAtTimestampMs=${newProfile.deletedAtTimestampMs}`
    );
    await DataWriter.createNotificationProfile(newProfile);
    profileWasCreated(newProfile);

    return {
      details,
      shouldDrop,
    };
  }

  const oldStorageID = localProfile.storageID || undefined;
  const oldStorageVersion = localProfile.storageVersion || undefined;

  const needsToClearUnknownFields =
    !profileRecord.$unknown && localProfile.storageUnknownFields;
  if (needsToClearUnknownFields) {
    details.push('clearing unknown fields');
  }

  const changeDetails = logRecordChanges(
    toNotificationProfileRecord(newProfile),
    profileRecord
  );

  // First update local record
  details.push('updated');
  await DataWriter.updateNotificationProfile(newProfile);
  profileWasUpdated(newProfile);

  if (deletedAt && !localProfile.deletedAtTimestampMs) {
    log.info(`${logId}: Discovered profile deleted remotely.`);
  } else if (!deletedAt && localProfile.deletedAtTimestampMs) {
    log.info(
      `${logId}: Notification profile deleted locally, but not remotely.`
    );
  } else if (deletedAt && localProfile.deletedAtTimestampMs) {
    // No need to do anything - deleted before, and deleted now
  }

  return {
    details: [...details, ...changeDetails],
    shouldDrop,
    oldStorageID,
    oldStorageVersion,
  };
}
