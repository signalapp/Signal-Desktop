// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import lodash from 'lodash';
import pMap from 'p-map';

import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import * as Bytes from '../Bytes.std.ts';
import {
  getRandomBytes,
  deriveStorageItemKey,
  deriveStorageManifestKey,
  encryptProfile,
  decryptProfile,
  deriveMasterKeyFromGroupV1,
  deriveStorageServiceKey,
} from '../Crypto.node.ts';
import {
  mergeAccountRecord,
  mergeContactRecord,
  mergeGroupV1Record,
  mergeGroupV2Record,
  mergeStoryDistributionListRecord,
  mergeInstalledStickerPackRecord,
  toAccountRecord,
  toContactRecord,
  toGroupV1Record,
  toGroupV2Record,
  toNotificationProfileRecord,
  toStoryDistributionListRecord,
  toInstalledStickerPackRecord,
  toCallLinkRecord,
  mergeCallLinkRecord,
  toChatFolderRecord,
  toDefunctCallLinkRecord,
  toPendingCallLinkRecord,
  mergeChatFolderRecord,
  mergeNotificationProfileRecord,
  mergeFavoriteStickerRecord,
  toFavoriteStickerPackRecord,
  toHiddenStickerPackRecord,
  mergeHiddenStickerPackRecord,
} from './storageRecordOps.preload.ts';
import type { MergeResultType } from './storageRecordOps.preload.ts';
import { MAX_READ_KEYS } from './storageConstants.std.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import { strictAssert } from '../util/assert.std.ts';
import { drop } from '../util/drop.std.ts';
import { dropNull } from '../util/dropNull.std.ts';
import * as durations from '../util/durations/index.std.ts';
import { BackOff } from '../util/BackOff.std.ts';
import { TaskDeduplicator } from '../util/TaskDeduplicator.std.ts';
import { storageJobQueue } from '../util/JobQueue.std.ts';
import { sleep } from '../util/sleep.std.ts';
import { isMoreRecentThan, isOlderThan } from '../util/timestamp.std.ts';
import { map, filter } from '../util/iterables.std.ts';
import { getMessageQueueTime } from '../util/getMessageQueueTime.std.ts';
import { ourProfileKeyService } from './ourProfileKey.std.ts';
import {
  ConversationTypes,
  isDirectConversation,
  typeofConversation,
} from '../util/whatTypeOfConversation.dom.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { singleProtoJobQueue } from '../jobs/singleProtoJobQueue.preload.ts';
import * as Errors from '../types/errors.std.ts';
import type {
  ExtendedStorageID,
  RemoteRecord,
  UnknownRecord,
} from '../types/StorageService.d.ts';
import {
  modifyStorageRecords,
  getStorageCredentials,
  getStorageManifest,
  getStorageRecords,
} from '../textsecure/WebAPI.preload.ts';
import { MessageSender } from '../textsecure/SendMessage.preload.ts';
import type {
  StoryDistributionWithMembersType,
  StorageServiceFieldsType,
  StickerPackType,
  UninstalledStickerPackType,
} from '../sql/Interface.std.ts';
import { MY_STORY_ID } from '../types/Stories.std.ts';
import { isNotNil } from '../util/isNotNil.std.ts';
import { isReservedConversation } from '../util/isReservedConversation.dom.ts';
import {
  redactExtendedStorageID,
  redactStorageID,
} from '../util/privacy.node.ts';
import type {
  CallLinkRecord,
  DefunctCallLinkType,
  PendingCallLinkType,
} from '../types/CallLink.std.ts';
import {
  callLinkFromRecord,
  getRoomIdFromRootKeyString,
} from '../util/callLinksRingrtc.node.ts';
import { fromPniUuidBytesOrUntaggedString } from '../util/ServiceId.node.ts';
import { isDone as isRegistrationDone } from '../util/registration.dom.ts';
import { callLinkRefreshJobQueue } from '../jobs/callLinkRefreshJobQueue.preload.ts';
import { isMockEnvironment } from '../environment.std.ts';
import { validateConversation } from '../util/validateConversation.dom.ts';
import type { ChatFolder } from '../types/ChatFolder.std.ts';
import { isCurrentAllChatFolder } from '../types/CurrentChatFolders.std.ts';
import type { NotificationProfileType } from '../types/NotificationProfile.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { toNumber } from '../util/toNumber.std.ts';
import type {
  FavoriteStickerType,
  HiddenStickerPackType,
} from '../types/Stickers.preload.ts';
import { redactPackId } from '../util/Stickers.std.ts';
import { explodePromise } from '../util/explodePromise.std.ts';

const { debounce, isNumber, chunk } = lodash;

const log = createLogger('storage');

type IManifestRecordIdentifier = Proto.ManifestRecord.Identifier.Params;

const { getItemById } = DataReader;

class CannotDecryptError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'CannotDecryptError';
  }
}

const {
  eraseStorageServiceState,
  flushUpdateConversationBatcher,
  updateConversation,
  updateConversations,
} = DataWriter;

const uploadBucket: Array<number> = [];

const ITEM_TYPE = Proto.ManifestRecord.Identifier.Type;
const RECORD_IKM_LENGTH = 32;

// Note: when updating this, update the switch downfile in mergeRecord()
const validRecordTypes = new Set([
  ITEM_TYPE.UNKNOWN,
  ITEM_TYPE.CONTACT,
  ITEM_TYPE.GROUPV1,
  ITEM_TYPE.GROUPV2,
  ITEM_TYPE.ACCOUNT,
  ITEM_TYPE.STORY_DISTRIBUTION_LIST,
  ITEM_TYPE.STICKER_PACK,
  ITEM_TYPE.CALL_LINK,
  ITEM_TYPE.CHAT_FOLDER,
  ITEM_TYPE.NOTIFICATION_PROFILE,
  ITEM_TYPE.HIDDEN_STICKER_PACK,
  ITEM_TYPE.FAVORITE_STICKER_PACK,
]);

const backOff = new BackOff([
  durations.SECOND,
  5 * durations.SECOND,
  30 * durations.SECOND,
  2 * durations.MINUTE,
  5 * durations.MINUTE,
]);

const conflictBackOff = new BackOff([
  durations.SECOND,
  5 * durations.SECOND,
  30 * durations.SECOND,
]);

function encryptRecord(
  storageID: string | undefined,
  recordIkm: Uint8Array<ArrayBuffer> | undefined,
  storageRecord: Proto.StorageRecord.Params
): Proto.StorageItem.Params {
  const storageKeyBuffer = storageID
    ? Bytes.fromBase64(storageID)
    : generateStorageID();

  const storageKeyBase64 = itemStorage.get('storageKey');
  if (!storageKeyBase64) {
    throw new Error('No storage key');
  }
  const storageServiceKey = Bytes.fromBase64(storageKeyBase64);
  const storageItemKey = deriveStorageItemKey({
    storageServiceKey,
    recordIkm,
    key: storageKeyBuffer,
  });

  const encryptedRecord = encryptProfile(
    Proto.StorageRecord.encode(storageRecord),
    storageItemKey
  );

  return {
    key: storageKeyBuffer,
    value: encryptedRecord,
  };
}

function generateStorageID(): Uint8Array<ArrayBuffer> {
  return getRandomBytes(16);
}

type GeneratedManifestType = {
  postUploadUpdateFunctions: Array<() => unknown>;
  recordIkm: Uint8Array<ArrayBuffer> | undefined;
  recordsByID: Map<string, GeneratedItemType | RemoteRecord>;
  insertKeys: Set<string>;
  deleteKeys: Set<string>;
  clearAll?: boolean;
};

async function generateManifest(
  version: number,
  previousManifest?: Proto.ManifestRecord,
  isNewManifest = false
): Promise<GeneratedManifestType> {
  const logId = `generateManifest(${version})`;
  log.info(`${logId}: generating manifest new=${isNewManifest}`);

  await window.ConversationController.checkForConflicts();

  // Load at the beginning, so we use this one value through the whole process
  const notificationProfileSyncDisabled = itemStorage.get(
    'notificationProfileSyncDisabled',
    false
  );

  const postUploadUpdateFunctions: Array<() => unknown> = [];
  const insertKeys = new Set<string>();
  const deleteKeys = new Set<string>();
  const recordsByID = new Map<string, GeneratedItemType | RemoteRecord>();

  function processStorageRecord({
    conversation,
    currentStorageID,
    currentStorageVersion,
    identifierType,
    storageNeedsSync,
    storageRecord,
  }: {
    conversation?: ConversationModel;
    currentStorageID?: string | null;
    currentStorageVersion?: number | null;
    identifierType: Proto.ManifestRecord.Identifier.Type;
    storageNeedsSync: boolean;
    storageRecord: Proto.StorageRecord.Params;
  }) {
    const currentRedactedID = currentStorageID
      ? redactStorageID(currentStorageID, currentStorageVersion)
      : undefined;

    const isNewItem = isNewManifest || storageNeedsSync || !currentStorageID;

    const storageID = isNewItem
      ? Bytes.toBase64(generateStorageID())
      : currentStorageID;

    recordsByID.set(storageID, {
      itemType: identifierType,
      storageID,
      storageRecord,
    });

    // When a client needs to update a given record it should create it
    // under a new key and delete the existing key.
    if (isNewItem) {
      insertKeys.add(storageID);
      const newRedactedID = redactStorageID(storageID, version, conversation);
      if (currentStorageID) {
        log.info(
          `${logId}: updating from=${currentRedactedID} ` +
            `to=${newRedactedID}`
        );
        deleteKeys.add(currentStorageID);
      } else {
        log.info(`${logId}: adding key=${newRedactedID}`);
      }
    }

    return {
      isNewItem,
      storageID,
    };
  }

  const ourConversation =
    window.ConversationController.getOurConversationOrThrow();
  const signalConversation =
    await window.ConversationController.getOrCreateSignalConversation();

  const accountRecord = {
    record: {
      account: toAccountRecord({
        ourConversation,
        signalConversation,
        notificationProfileSyncDisabled,
      }),
    },
  };

  const {
    isNewItem: isAccountRecordNewItem,
    storageID: accountRecordStorageID,
  } = processStorageRecord({
    conversation: ourConversation,
    currentStorageID: ourConversation.get('storageID'),
    currentStorageVersion: ourConversation.get('storageVersion'),
    identifierType: ITEM_TYPE.ACCOUNT,
    storageNeedsSync: Boolean(
      ourConversation.get('needsStorageServiceSync') ||
      signalConversation.get('needsStorageServiceSync')
    ),
    storageRecord: accountRecord,
  });

  if (isAccountRecordNewItem) {
    postUploadUpdateFunctions.push(() => {
      ourConversation.set({
        needsStorageServiceSync: false,
        storageVersion: version,
        storageID: accountRecordStorageID,
      });
      signalConversation.set({
        needsStorageServiceSync: false,
        storageVersion: version,
        storageID: accountRecordStorageID,
      });
      drop(updateConversation(ourConversation.attributes));
      drop(updateConversation(signalConversation.attributes));
    });
  }

  for (const conversation of window.ConversationController.getAll()) {
    let identifierType;
    let storageRecord: Proto.StorageRecord.Params | undefined;

    const conversationType = typeofConversation(conversation.attributes);

    // Metadata for the Signal (release notes) and self conversation is included in AccountRecord
    if (
      isReservedConversation(conversation.attributes) ||
      conversationType === ConversationTypes.Me
    ) {
      continue;
    }

    if (conversationType === ConversationTypes.Direct) {
      // Contacts must have UUID
      if (!conversation.getServiceId()) {
        continue;
      }

      let shouldDrop = false;
      let dropReason: string | undefined;

      const validationErrorString = validateConversation(
        conversation.attributes
      );
      if (validationErrorString) {
        shouldDrop = true;
        dropReason = `local validation error=${validationErrorString}`;
      } else if (conversation.isUnregisteredAndStale()) {
        shouldDrop = true;
        dropReason = 'unregistered and stale';
      }

      if (shouldDrop) {
        const droppedID = conversation.get('storageID');
        const droppedVersion = conversation.get('storageVersion');
        if (!droppedID) {
          continue;
        }

        const recordID = redactStorageID(
          droppedID,
          droppedVersion,
          conversation
        );

        log.warn(`${logId}: dropping contact=${recordID} due to ${dropReason}`);
        conversation.set({ storageID: undefined });
        deleteKeys.add(droppedID);
        continue;
      }

      storageRecord = {
        record: {
          // oxlint-disable-next-line no-await-in-loop
          contact: await toContactRecord(conversation),
        },
      };
      identifierType = ITEM_TYPE.CONTACT;
    } else if (conversationType === ConversationTypes.GroupV2) {
      // Group just added via an incoming message, get updates from the server
      // first before syncing it to storage service.
      if (conversation.get('needsGroupUpdate') === true) {
        log.warn(
          `${logId}: dropping group=${conversation.idForLogging()} until it is updated`
        );
        continue;
      }

      storageRecord = {
        record: {
          groupV2: toGroupV2Record(conversation),
        },
      };
      identifierType = ITEM_TYPE.GROUPV2;
    } else if (conversationType === ConversationTypes.GroupV1) {
      storageRecord = {
        record: {
          groupV1: toGroupV1Record(conversation),
        },
      };
      identifierType = ITEM_TYPE.GROUPV1;
    } else {
      log.warn(`${logId}: unknown conversation=${conversation.idForLogging()}`);
    }

    if (!storageRecord || !identifierType) {
      continue;
    }

    const { isNewItem, storageID } = processStorageRecord({
      conversation,
      currentStorageID: conversation.get('storageID'),
      currentStorageVersion: conversation.get('storageVersion'),
      identifierType,
      storageNeedsSync: Boolean(conversation.get('needsStorageServiceSync')),
      storageRecord,
    });

    if (isNewItem) {
      postUploadUpdateFunctions.push(() => {
        conversation.set({
          needsStorageServiceSync: false,
          storageVersion: version,
          storageID,
        });
        drop(updateConversation(conversation.attributes));
      });
    }
  }

  const {
    callLinkDbRecords,
    defunctCallLinks,
    notificationProfiles,
    pendingCallLinks,
    storyDistributionLists,
    installedStickerPacks,
    uninstalledStickerPacks,
    hiddenStickerPacks,
    favoriteStickers,
    chatFolders,
  } = await getNonConversationRecords();

  log.info(
    `${logId}: adding storyDistributionLists=${storyDistributionLists.length}`
  );

  for (const storyDistributionList of storyDistributionLists) {
    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        storyDistributionList: toStoryDistributionListRecord(
          storyDistributionList
        ),
      },
    };

    if (
      storyDistributionList.deletedAtTimestamp != null &&
      isOlderThan(
        storyDistributionList.deletedAtTimestamp,
        getMessageQueueTime()
      )
    ) {
      const droppedID = storyDistributionList.storageID;
      const droppedVersion = storyDistributionList.storageVersion;
      if (!droppedID) {
        continue;
      }

      const recordID = redactStorageID(droppedID, droppedVersion);

      log.warn(
        `${logId}: dropping storyDistributionList=${recordID} ` +
          `due to expired deleted timestamp=${storyDistributionList.deletedAtTimestamp}`
      );
      deleteKeys.add(droppedID);

      drop(DataWriter.deleteStoryDistribution(storyDistributionList.id));
      continue;
    }

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: storyDistributionList.storageID,
      currentStorageVersion: storyDistributionList.storageVersion,
      identifierType: ITEM_TYPE.STORY_DISTRIBUTION_LIST,
      storageNeedsSync: storyDistributionList.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      postUploadUpdateFunctions.push(() => {
        void DataWriter.modifyStoryDistribution({
          ...storyDistributionList,
          storageID,
          storageVersion: version,
          storageNeedsSync: false,
        });
      });
    }
  }

  const areWePrimaryDevice = window.ConversationController.areWePrimaryDevice();
  const shouldExclude = notificationProfileSyncDisabled && !areWePrimaryDevice;
  const notificationProfilesToUpload = shouldExclude
    ? notificationProfiles.filter(item => item.storageID)
    : notificationProfiles;
  if (shouldExclude) {
    const localOnlyCount =
      notificationProfiles.length - notificationProfilesToUpload.length;
    log.info(
      `${logId}: sync=OFF; adding notificationProfiles=${notificationProfilesToUpload.length}, excluding ${localOnlyCount} local profiles`
    );
  } else {
    log.info(
      `${logId}: sync=ON, adding notificationProfiles=${notificationProfilesToUpload.length}`
    );
  }
  for (const notificationProfile of notificationProfilesToUpload) {
    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        notificationProfile: toNotificationProfileRecord(notificationProfile),
      },
    };

    if (
      notificationProfile.deletedAtTimestampMs != null &&
      notificationProfile.deletedAtTimestampMs !== 0 &&
      isOlderThan(
        notificationProfile.deletedAtTimestampMs,
        getMessageQueueTime()
      )
    ) {
      const droppedID = notificationProfile.storageID;
      const droppedVersion = notificationProfile.storageVersion;
      if (!droppedID) {
        continue;
      }

      const recordID = redactStorageID(droppedID, droppedVersion);

      log.info(
        `${logId}: dropping notificationProfile=${recordID} ` +
          `due to expired deleted timestamp=${notificationProfile.deletedAtTimestampMs}`
      );
      deleteKeys.add(droppedID);

      const { id } = notificationProfile;
      drop(DataWriter.deleteNotificationProfileById(id));
      window.reduxActions.notificationProfiles.profileWasRemoved(id);
      continue;
    }

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: notificationProfile.storageID,
      currentStorageVersion: notificationProfile.storageVersion,
      identifierType: ITEM_TYPE.NOTIFICATION_PROFILE,
      storageNeedsSync: notificationProfile.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      postUploadUpdateFunctions.push(() => {
        const updated = {
          ...notificationProfile,
          storageID,
          storageVersion: version,
          storageNeedsSync: false,
        };
        drop(DataWriter.updateNotificationProfile(updated));
        window.reduxActions.notificationProfiles.profileWasUpdated(updated);
      });
    }
  }

  const uninstalledStickerPackIds = new Set<string>();

  let newlyUninstalledPacks = 0;
  uninstalledStickerPacks.forEach(stickerPack => {
    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        installedStickerPack: toInstalledStickerPackRecord(stickerPack),
      },
    };

    uninstalledStickerPackIds.add(stickerPack.id);

    if (
      stickerPack.uninstalledAt !== 0 &&
      isOlderThan(stickerPack.uninstalledAt, getMessageQueueTime())
    ) {
      const droppedID = stickerPack.storageID;
      const droppedVersion = stickerPack.storageVersion;
      if (droppedID) {
        const recordID = redactStorageID(droppedID, droppedVersion);

        log.info(
          `${logId}: dropping stickerPack=${recordID} ` +
            `due to expired deleted timestamp=${stickerPack.uninstalledAt}`
        );
        deleteKeys.add(droppedID);
      } else {
        log.info(
          `${logId}: dropping never uploaded stickerPack=${stickerPack.id}` +
            `due to expired deleted timestamp=${stickerPack.uninstalledAt}`
        );
      }

      const { id } = stickerPack;
      drop(DataWriter.removeUninstalledStickerPack(id));
      return;
    }

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: stickerPack.storageID,
      currentStorageVersion: stickerPack.storageVersion,
      identifierType: ITEM_TYPE.STICKER_PACK,
      storageNeedsSync: stickerPack.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      newlyUninstalledPacks += 1;
      postUploadUpdateFunctions.push(() =>
        DataWriter.addUninstalledStickerPack({
          ...stickerPack,
          storageID,
          storageVersion: version,
          storageNeedsSync: false,
        })
      );
    }
  });

  let newlyInstalledPacks = 0;
  installedStickerPacks.forEach(stickerPack => {
    if (uninstalledStickerPackIds.has(stickerPack.id)) {
      log.error(
        `${logId}: sticker pack ${stickerPack.id} is both installed and uninstalled`
      );
      window.reduxActions.stickers.uninstallStickerPack(
        stickerPack.id,
        stickerPack.key,
        { actionSource: 'storageService' }
      );
      return;
    }

    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        installedStickerPack: toInstalledStickerPackRecord(stickerPack),
      },
    };

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: stickerPack.storageID,
      currentStorageVersion: stickerPack.storageVersion,
      identifierType: ITEM_TYPE.STICKER_PACK,
      storageNeedsSync: stickerPack.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      newlyInstalledPacks += 1;
      postUploadUpdateFunctions.push(() =>
        DataWriter.updateStickerPackInfo({
          id: stickerPack.id,
          key: stickerPack.key,

          storageID,
          storageVersion: version,
          storageNeedsSync: false,
          position: stickerPack.position,
        })
      );
    }
  });

  log.info(
    `${logId}: stickerPacks ` +
      `installed=${newlyInstalledPacks}/${installedStickerPacks.length} ` +
      `uninstalled=${newlyUninstalledPacks}/${uninstalledStickerPacks.length}`
  );

  log.info(`${logId}: adding hiddenStickerPacks=${hiddenStickerPacks.length}`);

  let newHiddenStickerPacks = 0;
  hiddenStickerPacks.forEach(hiddenPack => {
    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        hiddenStickerPack: toHiddenStickerPackRecord(hiddenPack),
      },
    };

    const { unhiddenAtTimestampMs, packId } = hiddenPack;

    if (
      unhiddenAtTimestampMs &&
      unhiddenAtTimestampMs !== 0 &&
      isOlderThan(unhiddenAtTimestampMs, getMessageQueueTime())
    ) {
      const droppedID = hiddenPack.storageID;
      const droppedVersion = hiddenPack.storageVersion;
      if (droppedID) {
        const recordID = redactStorageID(droppedID, droppedVersion);

        log.info(
          `${logId}: dropping hiddenStickerPack=${recordID} ` +
            `due to expired deleted timestamp=${unhiddenAtTimestampMs}`
        );
        deleteKeys.add(droppedID);
      } else {
        const safePackId = redactPackId(hiddenPack.packId);
        log.info(
          `${logId}: dropping never uploaded hiddenStickerPack from pack=${safePackId}` +
            `due to expired deleted timestamp=${unhiddenAtTimestampMs}`
        );
      }

      drop(DataWriter.deleteHiddenStickerPack(packId));
      return;
    }

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: hiddenPack.storageID,
      currentStorageVersion: hiddenPack.storageVersion,
      identifierType: ITEM_TYPE.HIDDEN_STICKER_PACK,
      storageNeedsSync: hiddenPack.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      newHiddenStickerPacks += 1;
      postUploadUpdateFunctions.push(() =>
        DataWriter.updateHiddenStickerPack({
          ...hiddenPack,
          storageID,
          storageVersion: version,
          storageNeedsSync: false,
        })
      );
    }
  });

  log.info(`${logId}: adding favoriteStickers=${favoriteStickers.length}`);

  let newFavoriteStickers = 0;
  favoriteStickers.forEach(favoriteSticker => {
    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        sticker: toFavoriteStickerPackRecord(favoriteSticker),
      },
    };

    const { deletedAtTimestampMs, packId, stickerId } = favoriteSticker;

    if (
      deletedAtTimestampMs &&
      deletedAtTimestampMs !== 0 &&
      isOlderThan(deletedAtTimestampMs, getMessageQueueTime())
    ) {
      const droppedID = favoriteSticker.storageID;
      const droppedVersion = favoriteSticker.storageVersion;
      if (droppedID) {
        const recordID = redactStorageID(droppedID, droppedVersion);

        log.info(
          `${logId}: dropping favoriteSticker=${recordID} ` +
            `due to expired deleted timestamp=${deletedAtTimestampMs}`
        );
        deleteKeys.add(droppedID);
      } else {
        const safePackId = redactPackId(favoriteSticker.packId);
        log.info(
          `${logId}: dropping never uploaded favoriteSticker from pack=${safePackId}` +
            `due to expired deleted timestamp=${deletedAtTimestampMs}`
        );
      }

      drop(DataWriter.deleteFavoriteSticker({ packId, stickerId }));
      return;
    }

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: favoriteSticker.storageID,
      currentStorageVersion: favoriteSticker.storageVersion,
      identifierType: ITEM_TYPE.FAVORITE_STICKER_PACK,
      storageNeedsSync: favoriteSticker.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      newFavoriteStickers += 1;
      postUploadUpdateFunctions.push(() =>
        DataWriter.updateFavoriteSticker({
          ...favoriteSticker,
          storageID,
          storageVersion: version,
          storageNeedsSync: false,
        })
      );
    }
  });

  log.info(`${logId}: adding callLinks=${callLinkDbRecords.length}`);

  const callLinkRoomIds = new Set<string>();

  for (const callLinkDbRecord of callLinkDbRecords) {
    const { roomId } = callLinkDbRecord;
    if (callLinkDbRecord.adminKey == null || callLinkDbRecord.rootKey == null) {
      log.warn(`${logId}: call link ${roomId} has empty rootKey`);
      continue;
    }

    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        callLink: toCallLinkRecord(callLinkDbRecord),
      },
    };
    const callLink = callLinkFromRecord(callLinkDbRecord);

    callLinkRoomIds.add(callLink.roomId);

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: callLink.storageID,
      currentStorageVersion: callLink.storageVersion,
      identifierType: ITEM_TYPE.CALL_LINK,
      storageNeedsSync: callLink.storageNeedsSync,
      storageRecord,
    });

    const storageFields = {
      storageID,
      storageVersion: version,
      storageNeedsSync: false,
    };

    if (isNewItem) {
      postUploadUpdateFunctions.push(async () => {
        const freshCallLink = await DataReader.getCallLinkByRoomId(roomId);
        if (freshCallLink == null) {
          log.warn(
            `${logId}: call link ${roomId} removed locally from DB while we were uploading to storage`
          );
          return;
        }

        const callLinkToSave = { ...freshCallLink, ...storageFields };
        await DataWriter.updateCallLink(callLinkToSave);
        window.reduxActions.calling.handleCallLinkUpdateLocal(callLinkToSave);
      });
    }
  }

  log.info(`${logId}: adding defunctCallLinks=${defunctCallLinks.length}`);

  defunctCallLinks.forEach(defunctCallLink => {
    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        callLink: toDefunctCallLinkRecord(defunctCallLink),
      },
    };

    callLinkRoomIds.add(defunctCallLink.roomId);

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: defunctCallLink.storageID,
      currentStorageVersion: defunctCallLink.storageVersion,
      identifierType: ITEM_TYPE.CALL_LINK,
      storageNeedsSync: defunctCallLink.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      postUploadUpdateFunctions.push(() => {
        drop(
          DataWriter.updateDefunctCallLink({
            ...defunctCallLink,
            storageID,
            storageVersion: version,
            storageNeedsSync: false,
          })
        );
      });
    }
  });

  log.info(`${logId}: adding pendingCallLinks=${pendingCallLinks.length}`);

  pendingCallLinks.forEach(pendingCallLink => {
    const storageRecord: Proto.StorageRecord.Params = {
      record: {
        callLink: toPendingCallLinkRecord(pendingCallLink),
      },
    };

    const roomId = getRoomIdFromRootKeyString(pendingCallLink.rootKey);
    if (callLinkRoomIds.has(roomId)) {
      return;
    }

    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: pendingCallLink.storageID,
      currentStorageVersion: pendingCallLink.storageVersion,
      identifierType: ITEM_TYPE.CALL_LINK,
      storageNeedsSync: pendingCallLink.storageNeedsSync,
      storageRecord,
    });

    if (isNewItem) {
      postUploadUpdateFunctions.push(() => {
        callLinkRefreshJobQueue.updatePendingCallLinkStorageFields(
          pendingCallLink.rootKey,
          {
            ...pendingCallLink,
            storageID,
            storageVersion: version,
            storageNeedsSync: false,
          }
        );
      });
    }
  });

  log.info(`${logId}: adding chatFolders=${chatFolders.length}`);

  chatFolders.forEach(chatFolder => {
    const { isNewItem, storageID } = processStorageRecord({
      currentStorageID: chatFolder.storageID ?? undefined,
      currentStorageVersion: chatFolder.storageVersion ?? undefined,
      identifierType: ITEM_TYPE.CHAT_FOLDER,
      storageNeedsSync: chatFolder.storageNeedsSync,
      storageRecord: {
        record: {
          chatFolder: toChatFolderRecord(chatFolder),
        },
      },
    });

    if (isNewItem) {
      postUploadUpdateFunctions.push(() => {
        drop(
          DataWriter.updateChatFolder({
            ...chatFolder,
            storageID,
            storageVersion: version,
            storageNeedsSync: false,
          })
        );
      });
    }
  });

  const unknownRecordsArray: ReadonlyArray<UnknownRecord> = (
    itemStorage.get('storage-service-unknown-records') || []
  ).filter((record: UnknownRecord) => !validRecordTypes.has(record.itemType));

  const redactedUnknowns = unknownRecordsArray.map(redactExtendedStorageID);

  log.info(
    `${logId}: adding unknown ` +
      `records=${JSON.stringify(redactedUnknowns)} ` +
      `count=${redactedUnknowns.length}`
  );

  // When updating the manifest, ensure all "unknown" keys are added to the
  // new manifest, so we don't inadvertently delete something we don't understand
  unknownRecordsArray.forEach((record: UnknownRecord) => {
    recordsByID.set(record.storageID, record);
  });

  const recordsWithErrors: ReadonlyArray<UnknownRecord> = itemStorage.get(
    'storage-service-error-records',
    new Array<UnknownRecord>()
  );
  const redactedErrors = recordsWithErrors.map(redactExtendedStorageID);

  log.info(
    `${logId}: adding error ` +
      `records=${JSON.stringify(redactedErrors)} count=${redactedErrors.length}`
  );

  // These records failed to merge in the previous fetchManifest, but we still
  // need to include them so that the manifest is complete
  recordsWithErrors.forEach((record: UnknownRecord) => {
    recordsByID.set(record.storageID, record);
  });

  // Delete keys that we wanted to drop during the processing of the manifest.
  const storedPendingDeletes = itemStorage.get(
    'storage-service-pending-deletes',
    []
  );
  const redactedPendingDeletes = storedPendingDeletes.map(
    redactExtendedStorageID
  );
  log.info(
    `${logId}: deleting extra keys=${JSON.stringify(redactedPendingDeletes)} ` +
      `count=${redactedPendingDeletes.length}`
  );

  for (const { storageID } of storedPendingDeletes) {
    deleteKeys.add(storageID);
  }

  // Validate before writing

  const duplicates = new Set<string>();
  const typeDuplicates = new Set();
  let hasAccountType = false;
  for (const [storageID, { itemType }] of recordsByID) {
    // Ensure there are no duplicate StorageIdentifiers in your manifest
    //   This can be broken down into two parts:
    //     There are no duplicate type+raw pairs
    //     There are no duplicate raw bytes
    const typeAndID = `${itemType}+${storageID}`;
    if (duplicates.has(storageID) || typeDuplicates.has(typeAndID)) {
      log.warn(
        `${logId}: removing from duplicate item from the manifest`,
        redactStorageID(storageID),
        itemType
      );
      recordsByID.delete(storageID);
    }
    duplicates.add(storageID);
    typeDuplicates.add(typeAndID);

    // Ensure all deletes are not present in the manifest
    const hasDeleteKey = deleteKeys.has(storageID);
    if (hasDeleteKey) {
      log.warn(
        `${logId}: removing key which has been deleted`,
        redactStorageID(storageID),
        itemType
      );
      recordsByID.delete(storageID);
    }

    // Ensure that there is *exactly* one Account type in the manifest
    if (itemType === ITEM_TYPE.ACCOUNT) {
      if (hasAccountType) {
        log.warn(
          `${logId}: removing duplicate account`,
          redactStorageID(storageID)
        );
        recordsByID.delete(storageID);
      }
      hasAccountType = true;
    }
  }

  duplicates.clear();
  typeDuplicates.clear();

  const storageKeyDuplicates = new Set<string>();

  for (const storageID of insertKeys) {
    // Ensure there are no duplicate StorageIdentifiers in your list of inserts
    if (storageKeyDuplicates.has(storageID)) {
      log.warn(
        `${logId}: removing duplicate identifier from inserts`,
        redactStorageID(storageID)
      );
      insertKeys.delete(storageID);
    }
    storageKeyDuplicates.add(storageID);
  }

  storageKeyDuplicates.clear();

  // If we have a copy of what the current remote manifest is then we run these
  // additional validations comparing our pending manifest to the remote
  // manifest:
  let recordIkm: Uint8Array<ArrayBuffer> | undefined;
  if (previousManifest) {
    const expectedInserts = new Set<string>();
    const expectedDeletes = new Set<string>();

    const remoteKeys = new Set<string>();
    (previousManifest.identifiers ?? []).forEach(
      (identifier: IManifestRecordIdentifier) => {
        strictAssert(identifier.raw, `${logId}: Identifier without raw field`);
        const storageID = Bytes.toBase64(identifier.raw);
        remoteKeys.add(storageID);
      }
    );

    const localKeys = new Set<string>();
    for (const storageID of recordsByID.keys()) {
      localKeys.add(storageID);

      if (!remoteKeys.has(storageID)) {
        expectedInserts.add(storageID);
      }
    }

    remoteKeys.forEach(storageID => {
      if (!localKeys.has(storageID)) {
        expectedDeletes.add(storageID);
      }
    });

    // Save pending deletes until we have a confirmed upload
    await itemStorage.put(
      'storage-service-pending-deletes',
      // Note: `deleteKeys` already includes the prev value of
      // 'storage-service-pending-deletes'
      Array.from(deleteKeys, storageID => ({
        storageID,
        storageVersion: version,
      }))
    );

    if (insertKeys.size !== expectedInserts.size) {
      throw new Error(
        `${logId}: invalid write insert items length do not match`
      );
    }

    // Require every key removed from the remote manifest to be deleted, but allow
    // additional keys to be present (e.g. storage-service-pending-deletes may reference
    // keys that have already been deleted from the manifest)
    for (const storageID of expectedDeletes) {
      if (!deleteKeys.has(storageID)) {
        throw new Error(
          `${logId}: invalid write missing delete key ${redactStorageID(storageID)}`
        );
      }
    }

    if (deleteKeys.size !== expectedDeletes.size) {
      const localDeletes = Array.from(deleteKeys, key => {
        return redactStorageID(key);
      });
      const remoteDeletes = Array.from(expectedDeletes, id => {
        return redactStorageID(id);
      });
      log.warn(
        `${logId}: delete key sizes do not match. Could be due to local-generated pending delete`,
        'local',
        localDeletes.join(','),
        'remote',
        remoteDeletes.join(',')
      );
    }
    for (const storageID of insertKeys) {
      if (!expectedInserts.has(storageID)) {
        throw new Error(
          `${logId}: invalid write insert key missing from expected inserts`
        );
      }
    }

    if (Bytes.isNotEmpty(previousManifest.recordIkm)) {
      recordIkm = previousManifest.recordIkm;
    }
  } else {
    recordIkm = itemStorage.get('manifestRecordIkm');
  }

  if (!recordIkm && isNewManifest) {
    log.info(`${logId}: generating new recordIkm`);
    recordIkm = getRandomBytes(RECORD_IKM_LENGTH);
  }

  return {
    postUploadUpdateFunctions,
    recordsByID,
    recordIkm,
    insertKeys,
    deleteKeys,
  };
}

type EncryptManifestOptionsType = {
  recordsByID: Map<string, GeneratedItemType | RemoteRecord>;
  recordIkm: Uint8Array<ArrayBuffer> | undefined;
  insertKeys: Set<string>;
};

type EncryptedManifestType = {
  newItems: Set<Proto.StorageItem.Params>;
  storageManifest: Proto.StorageManifest.Params;
};

async function encryptManifest(
  version: number,
  { recordsByID, recordIkm, insertKeys }: EncryptManifestOptionsType
): Promise<EncryptedManifestType> {
  const manifestRecordKeys = new Set<IManifestRecordIdentifier>();
  const newItems = new Set<Proto.StorageItem.Params>();

  for (const [storageID, { itemType, storageRecord }] of recordsByID) {
    const identifier: Proto.ManifestRecord.Identifier.Params = {
      type: itemType,
      raw: Bytes.fromBase64(storageID),
    };

    manifestRecordKeys.add(identifier);

    if (insertKeys.has(storageID)) {
      strictAssert(
        storageRecord !== undefined,
        'Inserted items must have an associated record'
      );

      let storageItem;
      try {
        storageItem = encryptRecord(storageID, recordIkm, storageRecord);
      } catch (err) {
        log.error(
          `encryptManifest(${version}): encrypt record failed:`,
          Errors.toLogFormat(err)
        );
        throw err;
      }

      newItems.add(storageItem);
    }
  }

  const manifestRecord: Proto.ManifestRecord.Params = {
    version: BigInt(version),
    sourceDevice: itemStorage.user.getDeviceId() ?? 0,
    identifiers: Array.from(manifestRecordKeys),
    recordIkm: recordIkm ?? null,
  };

  const storageManifestKey = getStorageManifestKey(version);
  const encryptedManifest = encryptProfile(
    Proto.ManifestRecord.encode(manifestRecord),
    storageManifestKey
  );

  return {
    newItems,
    storageManifest: {
      version: manifestRecord.version,
      value: encryptedManifest,
    },
  };
}

function getStorageManifestKey(version: number) {
  const storageKeyBase64 = itemStorage.get('storageKey');
  if (!storageKeyBase64) {
    throw new Error('No storage key');
  }
  const storageKey = Bytes.fromBase64(storageKeyBase64);
  return deriveStorageManifestKey(storageKey, BigInt(version));
}

async function uploadManifest(
  version: number,
  {
    postUploadUpdateFunctions,
    deleteKeys,
    clearAll = false,
  }: GeneratedManifestType,
  { newItems, storageManifest }: EncryptedManifestType
): Promise<void> {
  const logId = `uploadManifest(${version})`;
  if (newItems.size === 0 && deleteKeys.size === 0) {
    log.warn(`${logId}: nothing to upload`);
  }

  const storageKeyBase64 = itemStorage.get('storageKey');
  const recordIkm = itemStorage.get('manifestRecordIkm');

  const credentials = itemStorage.get('storageCredentials');
  try {
    log.info(
      `${logId}: inserting=${newItems.size} deleting=${deleteKeys.size}`
    );

    const writeOperation = Proto.WriteOperation.encode({
      manifest: storageManifest,
      insertItem: Array.from(newItems),
      deleteKey: Array.from(deleteKeys).map(storageID =>
        Bytes.fromBase64(storageID)
      ),
      clearAll,
    });

    await modifyStorageRecords(writeOperation, {
      credentials,
    });

    window.SignalCI?.handleEvent('uploadManifest', {
      version,
      storageKeyBase64,
      recordIkmBase64: recordIkm ? Bytes.toBase64(recordIkm) : undefined,
    });

    log.info(
      `${logId}: upload complete, updating ` +
        `items=${postUploadUpdateFunctions.length}`
    );

    // update conversations with the new storageID
    postUploadUpdateFunctions.forEach(fn => fn());
  } catch (err) {
    if (err.code === 409) {
      if (conflictBackOff.isFull()) {
        log.error(`${logId}: exceeded maximum consecutive conflicts`);
        return;
      }

      log.info(
        `${logId}: conflict found with ` +
          `version=${version}, running sync job ` +
          `times=${conflictBackOff.getIndex()}`
      );

      throw err;
    }

    log.error(`${logId}: failed!`, Errors.toLogFormat(err));
    throw err;
  }

  log.info(`${logId}: setting new manifestVersion`);
  await itemStorage.put('manifestVersion', version);
  conflictBackOff.reset();
  backOff.reset();

  if (window.ConversationController.doWeHaveOtherDevices()) {
    await singleProtoJobQueue.add(MessageSender.getFetchManifestSyncMessage());
  }
}

// Several queued jobs can fail at once, but they only need one retry.
// Retrying for each one would use up the whole backOff at once.
const storageServiceStop = new TaskDeduplicator(
  'stopStorageServiceSync',
  runStopStorageServiceSync
);

async function stopStorageServiceSync(reason: Error): Promise<void> {
  log.warn('stopStorageServiceSync', Errors.toLogFormat(reason));
  await storageServiceStop.run();
}

async function runStopStorageServiceSync(): Promise<void> {
  const logId = 'stopStorageServiceSync';

  await sleep(backOff.getAndIncrement());

  if (window.ConversationController.areWePrimaryDevice()) {
    if (backOff.isFull()) {
      log.warn(`${logId}: too many consecutive stops`);
      return;
    }

    await resetWithNewKey();

    return;
  }

  log.warn(`${logId}: removing storageKey`);
  await itemStorage.remove('storageKey');

  if (backOff.isFull()) {
    log.warn(`${logId}: too many consecutive stops`);
    return;
  }

  log.info(`${logId}: requesting new keys`);
  setTimeout(async () => {
    await singleProtoJobQueue.add(MessageSender.getRequestKeySyncMessage());
  });
}

async function createNewManifest() {
  const version = itemStorage.get('manifestVersion', 0);

  log.info(`createNewManifest: creating new manifest with version ${version}`);

  const generatedManifest = await generateManifest(version, undefined, true);

  const encryptedManifest = await encryptManifest(version, generatedManifest);

  if (Bytes.isNotEmpty(generatedManifest.recordIkm)) {
    await itemStorage.put('manifestRecordIkm', generatedManifest.recordIkm);
  } else {
    await itemStorage.remove('manifestRecordIkm');
  }
  await uploadManifest(
    version,
    {
      ...generatedManifest,
      // we have created a new manifest, there should be no keys to delete
      deleteKeys: new Set(),
    },
    encryptedManifest
  );
}

export async function resetWithNewKey(): Promise<void> {
  const startingVersion = itemStorage.get('manifestVersion', 0);

  const logId = `resetWithNewManifest(startingVersion=${startingVersion})`;
  log.info(`${logId}: Queueing...`);

  await storageJobQueue(async () => {
    log.info(`${logId}: Starting...`);

    const temporaryKey = itemStorage.get('temporaryRegistrationMasterKey');
    if (!temporaryKey) {
      log.info(`${logId}: Starting without temporary key`);
    }

    let existingManifest: Proto.ManifestRecord | undefined;
    let currentVersion = itemStorage.get('manifestVersion', 0);

    const syncResult = await sync({ reason: logId });

    if (!syncResult.success && syncResult.error === 'cannotDecrypt') {
      currentVersion = syncResult.version;
    } else if (!syncResult.success && syncResult.error === 'sameManifest') {
      const fetchResult = await fetchManifest(Math.max(0, currentVersion - 1));

      if (fetchResult.type === 'newerManifest') {
        existingManifest = fetchResult.manifest;
        currentVersion = toNumber(existingManifest.version) ?? 0;
      } else {
        throw new Error(
          `${logId}: fetch after sameManifest failed with reason ${fetchResult.type}`
        );
      }
    } else if (!syncResult.success) {
      throw new Error(`${logId}: Sync failed with reason ${syncResult.error}`);
    } else {
      if (!syncResult.manifest) {
        if (temporaryKey) {
          log.warn(
            `${logId}: No existing data in storage service, clearing temporary master key and returning.`
          );
          await itemStorage.remove('temporaryRegistrationMasterKey');
        } else {
          log.warn(
            `${logId}: No existing data in storage service, no need to reset. Returning.`
          );
        }
        return;
      }

      existingManifest = syncResult.manifest;
      currentVersion = toNumber(existingManifest.version) ?? 0;
    }

    const newVersion = currentVersion + 1;

    log.info(
      `${logId}: Storage service is at version ${currentVersion}, got manifest: ${Boolean(existingManifest)}`
    );

    // if we have a recordIkm, we can just re-upload the existing manifest
    if (existingManifest && Bytes.isNotEmpty(existingManifest.recordIkm)) {
      log.info(
        `${logId}: We have recordIkm, we will re-upload existing manifest ${currentVersion}`
      );

      try {
        if (temporaryKey) {
          log.info(`${logId}: Clearing temporary master key`);
          await itemStorage.remove('temporaryRegistrationMasterKey');
        }

        await maybeFixStorageKey(logId);

        existingManifest.version = BigInt(newVersion);
        const storageManifestKey = getStorageManifestKey(newVersion);
        const encryptedManifest = encryptProfile(
          Proto.ManifestRecord.encode(existingManifest),
          storageManifestKey
        );

        log.info(
          `${logId}: Uploading copy of manifest with version ${newVersion}`
        );
        await uploadManifest(
          newVersion,
          {
            postUploadUpdateFunctions: [],
            recordIkm: existingManifest.recordIkm,
            recordsByID: new Map(),
            insertKeys: new Set(),
            deleteKeys: new Set(),
          },
          {
            newItems: new Set(),
            storageManifest: {
              version: BigInt(newVersion),
              value: encryptedManifest,
            },
          }
        );

        await itemStorage.put('manifestVersion', newVersion);

        log.info(`${logId}: Complete!`);
        return;
      } catch (error) {
        log.warn(`${logId}: Ran into error; restoring temporary master key`);

        await itemStorage.put('temporaryRegistrationMasterKey', temporaryKey);
        throw error;
      }
    }

    try {
      if (temporaryKey) {
        log.info(`${logId}: Clearing temporary master key`);
        await itemStorage.remove('temporaryRegistrationMasterKey');
      }

      await maybeFixStorageKey(logId);

      log.info(
        `${logId}: Generating fresh manifest with version ${newVersion}`
      );
      const generatedManifest = await generateManifest(
        newVersion,
        undefined,
        true
      );
      log.info(
        `${logId}: Generated manifest with ${generatedManifest.insertKeys.size} insertKeys`
      );

      const encryptedManifest = await encryptManifest(
        newVersion,
        generatedManifest
      );

      log.info(
        `${logId}: Uploading manifest with version ${newVersion} and clearAll=true`
      );

      if (Bytes.isNotEmpty(generatedManifest.recordIkm)) {
        await itemStorage.put('manifestRecordIkm', generatedManifest.recordIkm);
      } else {
        await itemStorage.remove('manifestRecordIkm');
      }
      await uploadManifest(
        newVersion,
        {
          ...generatedManifest,
          clearAll: true,
        },
        encryptedManifest
      );
      await itemStorage.put('manifestVersion', newVersion);
    } catch (error) {
      if (temporaryKey) {
        log.warn(`${logId}: Ran into error; restoring temporary master key`);
        await itemStorage.put('temporaryRegistrationMasterKey', temporaryKey);
      }

      throw error;
    }
  });
}

async function decryptManifest(
  encryptedManifest: Proto.StorageManifest
): Promise<Proto.ManifestRecord> {
  const { version, value } = encryptedManifest;

  const storageKeyBase64 = itemStorage.get('storageKey');
  if (!storageKeyBase64) {
    throw new Error('No storage key');
  }
  const storageKey = Bytes.fromBase64(storageKeyBase64);
  const storageManifestKey = deriveStorageManifestKey(
    storageKey,
    dropNull(version)
  );

  strictAssert(value, 'StorageManifest has no value field');
  const decryptedManifest = decryptProfile(value, storageManifestKey);

  return Proto.ManifestRecord.decode(decryptedManifest);
}

type FetchResult =
  | {
      type: 'newerManifest';
      manifest: Proto.ManifestRecord;
    }
  | {
      type: 'cannotDecrypt';
      version: number;
    }
  | {
      type: 'sameManifest';
    }
  | {
      type: 'noManifest';
    };

async function fetchManifest(manifestVersion: number): Promise<FetchResult> {
  const logId = `fetchManifest(${manifestVersion})`;
  log.info(`${logId}: fetch start`);

  try {
    const credentials = await getStorageCredentials();
    await itemStorage.put('storageCredentials', credentials);

    const manifestBinary = await getStorageManifest({
      credentials,
      greaterThanVersion: manifestVersion,
    });
    const encryptedManifest = Proto.StorageManifest.decode(manifestBinary);

    try {
      const decrypted = await decryptManifest(encryptedManifest);
      return {
        type: 'newerManifest',
        manifest: decrypted,
      };
    } catch (err) {
      return {
        type: 'cannotDecrypt',
        version: toNumber(encryptedManifest.version),
      };
    }
  } catch (err) {
    if (err.code === 204) {
      log.info(`${logId}: no newer manifest, ok`);
      return {
        type: 'sameManifest',
      };
    }

    if (err.code === 404) {
      log.info(`${logId}: missing`);
      await createNewManifest();
      return {
        type: 'noManifest',
      };
    }

    log.error(`${logId}: failed!`, err.code);
    throw err;
  }
}

type GeneratedItemType = {
  itemType: number;
  storageID: string;
  storageRecord: Proto.StorageRecord.Params;
};

type MergeableItemType = {
  itemType: number;
  storageID: string;
  storageRecord: Proto.StorageRecord;
};

type MergedRecordType = UnknownRecord & {
  shouldDrop: boolean;
  hasError: boolean;
  isUnsupported: boolean;
  updatedConversations: ReadonlyArray<ConversationModel>;
  needProfileFetch: ReadonlyArray<ConversationModel>;
};

async function mergeRecord(
  storageVersion: number,
  itemToMerge: MergeableItemType
): Promise<MergedRecordType> {
  const { itemType, storageID, storageRecord } = itemToMerge;
  const redactedStorageID = redactExtendedStorageID({
    storageID,
    storageVersion,
  });

  let mergeResult: MergeResultType = { details: [] };
  let isUnsupported = false;
  let hasError = false;
  let updatedConversations = new Array<ConversationModel>();
  const needProfileFetch = new Array<ConversationModel>();

  try {
    // Note: when updating this switch, update the validRecordTypes set upfile
    if (itemType === ITEM_TYPE.UNKNOWN) {
      log.warn('mergeRecord: Unknown item type', redactedStorageID);
    } else if (
      itemType === ITEM_TYPE.CONTACT &&
      storageRecord.record?.contact
    ) {
      mergeResult = await mergeContactRecord(
        storageID,
        storageVersion,
        storageRecord.record.contact
      );
    } else if (
      itemType === ITEM_TYPE.GROUPV1 &&
      storageRecord.record?.groupV1
    ) {
      mergeResult = await mergeGroupV1Record(
        storageID,
        storageVersion,
        storageRecord.record.groupV1
      );
    } else if (
      itemType === ITEM_TYPE.GROUPV2 &&
      storageRecord.record?.groupV2
    ) {
      mergeResult = await mergeGroupV2Record(
        storageID,
        storageVersion,
        storageRecord.record.groupV2
      );
    } else if (
      itemType === ITEM_TYPE.ACCOUNT &&
      storageRecord.record?.account
    ) {
      mergeResult = await mergeAccountRecord(
        storageID,
        storageVersion,
        storageRecord.record.account
      );
    } else if (
      itemType === ITEM_TYPE.STORY_DISTRIBUTION_LIST &&
      storageRecord.record?.storyDistributionList
    ) {
      mergeResult = await mergeStoryDistributionListRecord(
        storageID,
        storageVersion,
        storageRecord.record.storyDistributionList
      );
    } else if (
      itemType === ITEM_TYPE.STICKER_PACK &&
      storageRecord.record?.installedStickerPack
    ) {
      mergeResult = await mergeInstalledStickerPackRecord(
        storageID,
        storageVersion,
        storageRecord.record.installedStickerPack
      );
    } else if (
      itemType === ITEM_TYPE.HIDDEN_STICKER_PACK &&
      storageRecord.record?.hiddenStickerPack
    ) {
      mergeResult = await mergeHiddenStickerPackRecord(
        storageID,
        storageVersion,
        storageRecord.record.hiddenStickerPack
      );
    } else if (
      itemType === ITEM_TYPE.FAVORITE_STICKER_PACK &&
      storageRecord.record?.sticker
    ) {
      mergeResult = await mergeFavoriteStickerRecord(
        storageID,
        storageVersion,
        storageRecord.record.sticker
      );
    } else if (
      itemType === ITEM_TYPE.CALL_LINK &&
      storageRecord.record?.callLink
    ) {
      mergeResult = await mergeCallLinkRecord(
        storageID,
        storageVersion,
        storageRecord.record.callLink
      );
    } else if (
      itemType === ITEM_TYPE.CHAT_FOLDER &&
      storageRecord.record?.chatFolder
    ) {
      mergeResult = await mergeChatFolderRecord(
        storageID,
        storageVersion,
        storageRecord.record.chatFolder
      );
    } else if (
      itemType === ITEM_TYPE.NOTIFICATION_PROFILE &&
      storageRecord.record?.notificationProfile
    ) {
      mergeResult = await mergeNotificationProfileRecord(
        storageID,
        storageVersion,
        storageRecord.record.notificationProfile
      );
    } else {
      isUnsupported = true;
      log.warn(
        `mergeRecord(${redactedStorageID}): unknown item type=${itemType}`
      );
    }
    // Note: when updating this switch, update the validRecordTypes set upfile

    const redactedID = redactStorageID(
      storageID,
      storageVersion,
      mergeResult.conversation
    );
    const oldID = mergeResult.oldStorageID
      ? redactStorageID(mergeResult.oldStorageID, mergeResult.oldStorageVersion)
      : '?';
    updatedConversations = [
      ...updatedConversations,
      ...(mergeResult.updatedConversations ?? []),
    ];
    if (mergeResult.needsProfileFetch) {
      strictAssert(mergeResult.conversation, 'needsProfileFetch, but no convo');
      needProfileFetch.push(mergeResult.conversation);
    }

    log.info(
      `mergeRecord(${redactedID}): merged item type=${itemType} ` +
        `oldID=${oldID} ` +
        `shouldDrop=${Boolean(mergeResult.shouldDrop)} ` +
        `details=${JSON.stringify(mergeResult.details)}`
    );
  } catch (err) {
    hasError = true;
    const redactedID = redactStorageID(storageID, storageVersion);
    log.error(
      `mergeRecord(${redactedID}): error with ` +
        `item type=${itemType} ` +
        `details=${Errors.toLogFormat(err)}`
    );
  }

  return {
    shouldDrop: Boolean(mergeResult.shouldDrop),
    hasError,
    isUnsupported,
    itemType,
    storageID,
    updatedConversations,
    needProfileFetch,
  };
}

type NonConversationRecordsResultType = Readonly<{
  callLinkDbRecords: ReadonlyArray<CallLinkRecord>;
  chatFolders: ReadonlyArray<ChatFolder>;
  defunctCallLinks: ReadonlyArray<DefunctCallLinkType>;
  favoriteStickers: ReadonlyArray<FavoriteStickerType>;
  hiddenStickerPacks: ReadonlyArray<HiddenStickerPackType>;
  installedStickerPacks: ReadonlyArray<StickerPackType>;
  notificationProfiles: ReadonlyArray<NotificationProfileType>;
  pendingCallLinks: ReadonlyArray<PendingCallLinkType>;
  storyDistributionLists: ReadonlyArray<StoryDistributionWithMembersType>;
  uninstalledStickerPacks: ReadonlyArray<UninstalledStickerPackType>;
}>;

// TODO: DESKTOP-3929
async function getNonConversationRecords(): Promise<NonConversationRecordsResultType> {
  const [
    callLinkDbRecords,
    defunctCallLinks,
    notificationProfiles,
    pendingCallLinks,
    storyDistributionLists,
    uninstalledStickerPacks,
    installedStickerPacks,
    hiddenStickerPacks,
    favoriteStickers,
    chatFolders,
  ] = await Promise.all([
    DataReader.getAllCallLinkRecordsForStorageService(),
    DataReader.getAllDefunctCallLinksForStorageService(),
    DataReader.getAllNotificationProfiles(),
    // FIXME
    // oxlint-disable-next-line typescript/await-thenable
    callLinkRefreshJobQueue.getPendingAdminCallLinks(),
    DataReader.getAllStoryDistributionsWithMembers(),
    DataReader.getUninstalledStickerPacks(),
    DataReader.getInstalledStickerPacks(),
    DataReader.getAllHiddenStickerPacks(),
    DataReader.getAllFavoriteStickers(),
    DataReader.getAllChatFolders(),
  ]);

  return {
    callLinkDbRecords,
    chatFolders,
    defunctCallLinks,
    favoriteStickers,
    hiddenStickerPacks,
    installedStickerPacks,
    notificationProfiles,
    pendingCallLinks,
    storyDistributionLists,
    uninstalledStickerPacks,
  };
}

async function processManifest(
  manifest: Proto.ManifestRecord,
  version: number
): Promise<void> {
  const logId = `processManifest/${version}`;
  const remoteKeysTypeMap = new Map();
  (manifest.identifiers || []).forEach(
    ({ raw, type }: IManifestRecordIdentifier) => {
      strictAssert(raw, `${logId}: Identifier without raw field`);
      remoteKeysTypeMap.set(Bytes.toBase64(raw), type);
    }
  );

  const remoteKeys = new Set(remoteKeysTypeMap.keys());
  const localVersions = new Map<string, number | null | undefined>();
  let localRecordCount = 0;

  const conversations = window.ConversationController.getAll();
  conversations.forEach((conversation: ConversationModel) => {
    const storageID = conversation.get('storageID');
    if (storageID) {
      localVersions.set(storageID, conversation.get('storageVersion'));
    }
  });
  localRecordCount += conversations.length;

  {
    const {
      callLinkDbRecords,
      defunctCallLinks,
      notificationProfiles,
      pendingCallLinks,
      storyDistributionLists,
      installedStickerPacks,
      uninstalledStickerPacks,
      hiddenStickerPacks,
      favoriteStickers,
      chatFolders,
    } = await getNonConversationRecords();

    const collectLocalKeysFromFields = ({
      storageID,
      storageVersion,
    }: StorageServiceFieldsType): void => {
      if (storageID) {
        localVersions.set(storageID, storageVersion);
      }
    };

    callLinkDbRecords.forEach(dbRecord =>
      collectLocalKeysFromFields(callLinkFromRecord(dbRecord))
    );
    localRecordCount += callLinkDbRecords.length;

    defunctCallLinks.forEach(collectLocalKeysFromFields);
    localRecordCount += defunctCallLinks.length;

    notificationProfiles.forEach(collectLocalKeysFromFields);
    localRecordCount += notificationProfiles.length;

    pendingCallLinks.forEach(collectLocalKeysFromFields);
    localRecordCount += pendingCallLinks.length;

    storyDistributionLists.forEach(collectLocalKeysFromFields);
    localRecordCount += storyDistributionLists.length;

    uninstalledStickerPacks.forEach(collectLocalKeysFromFields);
    localRecordCount += uninstalledStickerPacks.length;

    installedStickerPacks.forEach(collectLocalKeysFromFields);
    localRecordCount += installedStickerPacks.length;

    hiddenStickerPacks.forEach(collectLocalKeysFromFields);
    localRecordCount += hiddenStickerPacks.length;

    favoriteStickers.forEach(collectLocalKeysFromFields);
    localRecordCount += favoriteStickers.length;

    chatFolders.forEach(collectLocalKeysFromFields);
    localRecordCount += chatFolders.length;
  }

  const unknownRecordsArray: ReadonlyArray<UnknownRecord> =
    itemStorage.get('storage-service-unknown-records') || [];

  const stillUnknown = unknownRecordsArray.filter((record: UnknownRecord) => {
    // Do not include any unknown records that we already support
    if (!validRecordTypes.has(record.itemType)) {
      localVersions.set(record.storageID, record.storageVersion);
      return false;
    }
    return true;
  });

  const remoteOnlySet = new Set<string>();
  for (const key of remoteKeys) {
    if (!localVersions.has(key)) {
      remoteOnlySet.add(key);
    }
  }

  const localOnlySet = new Set<string>();
  for (const key of localVersions.keys()) {
    if (!remoteKeys.has(key)) {
      localOnlySet.add(key);
    }
  }

  const redactedRemoteOnly = Array.from(remoteOnlySet).map(id =>
    redactStorageID(id, version)
  );
  const redactedLocalOnly = Array.from(localOnlySet).map(id =>
    redactStorageID(id, localVersions.get(id))
  );

  log.info(
    `${logId}: localRecords=${localRecordCount} ` +
      `localKeys=${localVersions.size} unknownKeys=${stillUnknown.length} ` +
      `remoteKeys=${remoteKeys.size}`
  );
  log.info(
    `${logId}: remoteOnlyCount=${remoteOnlySet.size} ` +
      `remoteOnlyKeys=${JSON.stringify(redactedRemoteOnly)}`
  );
  log.info(
    `${logId}: localOnlyCount=${localOnlySet.size} ` +
      `localOnlyKeys=${JSON.stringify(redactedLocalOnly)}`
  );

  const remoteOnlyRecords = new Map<string, RemoteRecord>();
  remoteOnlySet.forEach(storageID => {
    remoteOnlyRecords.set(storageID, {
      storageID,
      itemType: remoteKeysTypeMap.get(storageID),
    });
  });

  if (remoteOnlyRecords.size) {
    const fetchResult = await fetchRemoteRecords(
      version,
      Bytes.isNotEmpty(manifest.recordIkm) ? manifest.recordIkm : undefined,
      remoteOnlyRecords
    );
    await processRemoteRecords(version, fetchResult);
  }

  // Post-merge, if our local records contain any storage IDs that were not
  // present in the remote manifest then we'll need to clear it, generate a
  // new storageID for that record, and upload.
  // This might happen if a device pushes a manifest which doesn't contain
  // the keys that we have in our local database.
  window.ConversationController.getAll().forEach(
    (conversation: ConversationModel) => {
      const storageID = conversation.get('storageID');
      if (storageID && !remoteKeys.has(storageID)) {
        const storageVersion = conversation.get('storageVersion');
        const missingKey = redactStorageID(
          storageID,
          storageVersion,
          conversation
        );

        // Remote might have dropped this conversation already, but our value of
        // `firstUnregisteredAt` is too high for us to drop it. Don't reupload it!
        if (
          isDirectConversation(conversation.attributes) &&
          conversation.isUnregistered()
        ) {
          log.info(
            `${logId}/conversation: localKey=${missingKey} is unregistered and not in remote manifest`
          );
          conversation.setUnregistered({
            timestamp: Date.now() - getMessageQueueTime(),
            fromStorageService: true,

            // Saving below
            shouldSave: false,
          });
        } else {
          log.info(
            `${logId}/conversation: localKey=${missingKey} was not in remote manifest`
          );
        }
        conversation.set({ storageID: undefined, storageVersion: undefined });
        drop(updateConversation(conversation.attributes));
      }
    }
  );

  // Refetch various records post-merge
  {
    const {
      callLinkDbRecords,
      chatFolders,
      defunctCallLinks,
      installedStickerPacks,
      notificationProfiles,
      pendingCallLinks,
      storyDistributionLists,
      uninstalledStickerPacks,
      hiddenStickerPacks,
      favoriteStickers,
    } = await getNonConversationRecords();

    uninstalledStickerPacks.forEach(stickerPack => {
      const { id, storageID, storageVersion } = stickerPack;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      log.info(
        `${logId}/uninstalledStickerPack: localKey=${missingKey} was not in remote manifest. Removing.`
      );
      drop(DataWriter.removeUninstalledStickerPack(id));
    });

    installedStickerPacks.forEach(stickerPack => {
      const { storageID, storageVersion } = stickerPack;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      log.info(
        `${logId}/installedStickerPack: localKey=${missingKey} was not in remote manifest`
      );
      void DataWriter.updateStickerPackInfo({
        id: stickerPack.id,
        key: stickerPack.key,

        storageID: undefined,
        storageVersion: undefined,
        storageUnknownFields: undefined,
        storageNeedsSync: false,
        uninstalledAt: stickerPack.uninstalledAt,
      });
    });

    hiddenStickerPacks.forEach(hiddenPack => {
      const { unhiddenAtTimestampMs, packId, storageID, storageVersion } =
        hiddenPack;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      if (unhiddenAtTimestampMs) {
        log.info(
          `${logId}/hiddenStickerPack: localKey=${missingKey} was not in remote manifest. Removing.`
        );
        drop(DataWriter.deleteHiddenStickerPack(packId));
        return;
      }

      log.info(
        `${logId}/hiddenStickerPack: localKey=${missingKey} was not in remote manifest`
      );

      drop(
        DataWriter.updateHiddenStickerPack({
          ...hiddenPack,
          storageID: null,
          storageVersion: null,
        })
      );
    });

    favoriteStickers.forEach(favoriteSticker => {
      const {
        deletedAtTimestampMs,
        packId,
        stickerId,
        storageID,
        storageVersion,
      } = favoriteSticker;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      if (deletedAtTimestampMs) {
        log.info(
          `${logId}/favoriteSticker: localKey=${missingKey} was not in remote manifest. Removing.`
        );
        drop(DataWriter.deleteFavoriteSticker({ packId, stickerId }));
        return;
      }

      log.info(
        `${logId}/favoriteSticker: localKey=${missingKey} was not in remote manifest`
      );

      drop(
        DataWriter.updateFavoriteSticker({
          ...favoriteSticker,
          storageID: null,
          storageVersion: null,
        })
      );
    });

    storyDistributionLists.forEach(storyDistributionList => {
      const { id, deletedAtTimestamp, storageID, storageVersion } =
        storyDistributionList;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      if (deletedAtTimestamp) {
        log.info(
          `${logId}/storyDistributionList: localKey=${missingKey} was not in remote manifest, but deleted locally. Removing.`
        );
        drop(DataWriter.deleteStoryDistribution(id));
        window.reduxActions.storyDistributionLists.distributionListWasDeleted(
          id
        );
        return;
      }

      log.info(
        `${logId}/storyDistributionList: localKey=${missingKey} was not in remote manifest`
      );
      void DataWriter.modifyStoryDistribution({
        ...storyDistributionList,
        storageID: undefined,
        storageVersion: undefined,
      });
    });

    // Check to make sure we have a "My Stories" distribution list set up
    const myStories = storyDistributionLists.find(
      ({ id }) => id === MY_STORY_ID
    );

    if (!myStories) {
      log.info(`${logId}: creating my stories`);
      const storyDistribution: StoryDistributionWithMembersType = {
        allowsReplies: true,
        id: MY_STORY_ID,
        isBlockList: true,
        members: [],
        name: MY_STORY_ID,
        senderKeyInfo: undefined,
        storageNeedsSync: true,
      };

      await DataWriter.createNewStoryDistribution(storyDistribution);

      const shouldSave = false;
      window.reduxActions.storyDistributionLists.createDistributionList(
        storyDistribution.name,
        storyDistribution.members,
        storyDistribution,
        shouldSave
      );
    }

    callLinkDbRecords.forEach(callLinkDbRecord => {
      const { deletedAt, roomId, storageID, storageVersion } = callLinkDbRecord;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      if (deletedAt) {
        log.info(
          `${logId}/callLinkDbRecord: localKey=${missingKey} was not in remote manifest, but deleted locally. Removing.`
        );
        drop(DataWriter.deleteCallLink(roomId));
        return;
      }

      log.info(
        `${logId}/callLinkDbRecord: localKey=${missingKey} was not in remote manifest`
      );
      const callLink = callLinkFromRecord(callLinkDbRecord);
      drop(
        DataWriter.updateCallLink({
          ...callLink,
          storageID: undefined,
          storageVersion: undefined,
        })
      );
    });

    defunctCallLinks.forEach(defunctCallLink => {
      const { roomId, storageID, storageVersion } = defunctCallLink;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      log.info(
        `${logId}/defunctCallLink: localKey=${missingKey} was not in remote manifest. Removing.`
      );
      drop(DataWriter.deleteDefunctCallLink(roomId));
    });

    pendingCallLinks.forEach(pendingCallLink => {
      const { storageID, storageVersion } = pendingCallLink;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      log.info(
        `${logId}/pendingCallLink: localKey=${missingKey} was not in remote manifest`
      );
      callLinkRefreshJobQueue.updatePendingCallLinkStorageFields(
        pendingCallLink.rootKey,
        {
          ...pendingCallLink,
          storageID: undefined,
          storageVersion: undefined,
        }
      );
    });

    chatFolders.forEach(chatFolder => {
      const { deletedAtTimestampMs, id, storageID, storageVersion } =
        chatFolder;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);
      if (deletedAtTimestampMs) {
        log.info(
          `${logId}/chatFolder: localKey=${missingKey} was not in remote manifest, but deleted locally. Removing.`
        );
        drop(DataWriter.deleteChatFolderById(id));
        window.reduxActions.chatFolders.refetchChatFolders();
        return;
      }

      log.info(
        `${logId}/chatFolder: localKey=${missingKey} was not in remote manifest`
      );

      void DataWriter.updateChatFolder({
        ...chatFolder,
        storageID: null,
        storageVersion: null,
      });

      window.reduxActions.chatFolders.refetchChatFolders();
    });

    const hasCurrentAllChatFolder = chatFolders.some(chatFolder => {
      return isCurrentAllChatFolder(chatFolder);
    });

    if (!hasCurrentAllChatFolder) {
      log.info(`${logId}: creating all chats chat folder`);
      window.reduxActions.chatFolders.createAllChatsChatFolder();
    }

    const isNotificationProfileSyncDisabled = itemStorage.get(
      'notificationProfileSyncDisabled',
      false
    );
    const areWePrimaryDevice =
      window.ConversationController.areWePrimaryDevice();

    notificationProfiles.forEach(notificationProfile => {
      const { deletedAtTimestampMs, id, storageID, storageVersion } =
        notificationProfile;
      if (!storageID || remoteKeys.has(storageID)) {
        return;
      }

      const missingKey = redactStorageID(storageID, storageVersion);

      if (deletedAtTimestampMs) {
        log.info(
          `${logId}/notificationProfile: localKey=${missingKey} was not in remote manifest, but deleted locally. Removing.`
        );
        drop(DataWriter.deleteNotificationProfileById(id));
        window.reduxActions.notificationProfiles.profileWasRemoved(id);
        return;
      }
      if (isNotificationProfileSyncDisabled && !areWePrimaryDevice) {
        log.info(
          `${logId}/notificationProfile: localKey=${missingKey} was not in remote manifest, but sync=OFF. Removing.`
        );
        drop(DataWriter.deleteNotificationProfileById(id));
        window.reduxActions.notificationProfiles.profileWasRemoved(id);
        return;
      }

      log.info(
        `${logId}/notificationProfile: localKey=${missingKey} was not in remote manifest`
      );
      const update = {
        ...notificationProfile,
        storageID: undefined,
        storageVersion: undefined,
      };
      drop(DataWriter.updateNotificationProfile(update));
      window.reduxActions.notificationProfiles.profileWasUpdated(update);
    });
  }

  log.info(`${logId}: done`);
}

export type FetchRemoteRecordsResultType = Readonly<{
  keysWithoutRecords: Set<string>;
  decryptedItems: ReadonlyArray<MergeableItemType>;
}>;

async function fetchRemoteRecords(
  storageVersion: number,
  recordIkm: Uint8Array<ArrayBuffer> | undefined,
  remoteOnlyRecords: Map<string, RemoteRecord>
): Promise<FetchRemoteRecordsResultType> {
  const storageKeyBase64 = itemStorage.get('storageKey');
  if (!storageKeyBase64) {
    throw new Error('No storage key');
  }

  const storageKey = Bytes.fromBase64(storageKeyBase64);

  log.info(
    `fetchRemoteRecords(${storageVersion}): ` +
      `fetching remote keys count=${remoteOnlyRecords.size}`
  );

  const credentials = itemStorage.get('storageCredentials');
  const batches = chunk(Array.from(remoteOnlyRecords.keys()), MAX_READ_KEYS);

  const storageItems = (
    await pMap(
      batches,
      async (
        batch: ReadonlyArray<string>
      ): Promise<Array<Proto.StorageItem>> => {
        const storageItemsBuffer = await getStorageRecords(
          Proto.ReadOperation.encode({
            readKey: batch.map(Bytes.fromBase64),
          }),
          {
            credentials,
          }
        );

        return Proto.StorageItems.decode(storageItemsBuffer).items;
      },
      { concurrency: 5 }
    )
  ).flat();

  const keysWithoutRecords = new Set<string>(remoteOnlyRecords.keys());

  const decryptedItems = await pMap(
    storageItems,
    async (
      storageRecordWrapper: Proto.StorageItem
    ): Promise<MergeableItemType> => {
      const { key, value: storageItemCiphertext } = storageRecordWrapper;

      if (!key || !storageItemCiphertext) {
        throw new CannotDecryptError(
          `storageService.process(${storageVersion}): ` +
            'missing key and/or Ciphertext'
        );
      }

      const base64ItemID = Bytes.toBase64(key);
      keysWithoutRecords.delete(base64ItemID);

      const storageItemKey = deriveStorageItemKey({
        storageServiceKey: storageKey,
        recordIkm,
        key,
      });

      let storageItemPlaintext;
      try {
        storageItemPlaintext = decryptProfile(
          storageItemCiphertext,
          storageItemKey
        );
      } catch (err) {
        log.error(
          `process(${storageVersion}): Error decrypting storage item ${redactStorageID(base64ItemID)}`,
          Errors.toLogFormat(err)
        );
        throw new CannotDecryptError(
          `Error decrypting storage item ${redactStorageID(base64ItemID)}`
        );
      }

      const storageRecord = Proto.StorageRecord.decode(storageItemPlaintext);

      const remoteRecord = remoteOnlyRecords.get(base64ItemID);
      if (!remoteRecord) {
        const redactedStorageID = redactExtendedStorageID({
          storageID: base64ItemID,
          storageVersion,
        });
        throw new Error(
          "Got a remote record that wasn't requested with " +
            `storageID: ${redactedStorageID}`
        );
      }

      return {
        itemType: remoteRecord.itemType,
        storageID: base64ItemID,
        storageRecord,
      };
    },
    { concurrency: 5 }
  );

  const redactedKeysWithoutRecords = Array.from(keysWithoutRecords).map(id =>
    redactStorageID(id, storageVersion)
  );

  log.info(
    `fetchRemoteRecords(${storageVersion}): missing remote records for ` +
      `keys=${JSON.stringify(redactedKeysWithoutRecords)} ` +
      `count=${keysWithoutRecords.size}`
  );

  return { decryptedItems, keysWithoutRecords };
}

async function processRemoteRecords(
  storageVersion: number,
  { decryptedItems, keysWithoutRecords }: FetchRemoteRecordsResultType
): Promise<void> {
  const logId = `processRemoteRecords(${storageVersion})`;
  const keysToDrop = new Set<string>();

  // Drop all GV1 records for which we have GV2 record in the same manifest
  const masterKeys = new Map<string, string>();
  for (const { itemType, storageID, storageRecord } of decryptedItems) {
    if (
      itemType === ITEM_TYPE.GROUPV2 &&
      storageRecord.record?.groupV2?.masterKey
    ) {
      masterKeys.set(
        Bytes.toBase64(storageRecord.record.groupV2.masterKey),
        storageID
      );
    }
  }

  let accountItem: MergeableItemType | undefined;
  const recordsNeedingAllContacts: Array<MergeableItemType> = [];

  let prunedStorageItems = decryptedItems.filter(item => {
    const { itemType, storageID, storageRecord } = item;
    if (
      itemType === ITEM_TYPE.NOTIFICATION_PROFILE ||
      itemType === ITEM_TYPE.CHAT_FOLDER
    ) {
      recordsNeedingAllContacts.push(item);
      return false;
    }

    if (itemType === ITEM_TYPE.ACCOUNT) {
      if (accountItem !== undefined) {
        log.warn(
          `${logId}: duplicate account ` +
            `record=${redactStorageID(storageID, storageVersion)} ` +
            `previous=${redactStorageID(accountItem.storageID, storageVersion)}`
        );
        keysToDrop.add(accountItem.storageID);
      }

      accountItem = item;
      const record = accountItem?.storageRecord.record?.account;

      if (!record) {
        log.warn(
          `process(${storageVersion}): account record had no account data`
        );
        return false;
      }

      return false;
    }

    if (itemType !== ITEM_TYPE.GROUPV1 || !storageRecord.record?.groupV1?.id) {
      return true;
    }

    const masterKey = deriveMasterKeyFromGroupV1(
      storageRecord.record?.groupV1.id
    );
    const gv2StorageID = masterKeys.get(Bytes.toBase64(masterKey));
    if (!gv2StorageID) {
      return true;
    }

    log.warn(
      `${logId}: dropping GV1 record=${redactStorageID(storageID, storageVersion)}; ` +
        `GV2 record=${redactStorageID(gv2StorageID, storageVersion)} is in the same manifest`
    );
    keysToDrop.add(storageID);

    return false;
  });

  // Find remote contact records that:
  // - Have `remote.pni` and have `remote.e164`
  // - Match local contact that has `aci`.
  const splitPNIContacts = new Array<MergeableItemType>();
  prunedStorageItems = prunedStorageItems.filter(item => {
    const { itemType, storageRecord } = item;
    const contact = storageRecord.record?.contact;
    if (itemType !== ITEM_TYPE.CONTACT || !contact) {
      return true;
    }

    const pni = fromPniUuidBytesOrUntaggedString(
      contact.pniBinary,
      contact.pni,
      'splitPNIContacts'
    );
    if (!contact.e164 || !pni) {
      return true;
    }

    const localAci = window.ConversationController.get(pni)?.getAci();
    if (!localAci) {
      return true;
    }

    splitPNIContacts.push(item);
    return false;
  });

  try {
    log.info(
      `${logId}: attempting to merge records=${prunedStorageItems.length}`
    );
    if (accountItem !== undefined) {
      log.info(
        `${logId}: account record=${redactStorageID(accountItem.storageID, storageVersion)}`
      );
    }
    if (splitPNIContacts.length !== 0) {
      log.info(`${logId}: split pni contacts=${splitPNIContacts.length}`);
    }

    const mergeWithConcurrency = (
      items: ReadonlyArray<MergeableItemType>
    ): Promise<Array<MergedRecordType>> => {
      return pMap(
        items,
        (item: MergeableItemType) => mergeRecord(storageVersion, item),
        { concurrency: 32 }
      );
    };

    const mergedPrunedStorageItems =
      await mergeWithConcurrency(prunedStorageItems);

    // Merge split PNI contacts after processing remote records. If original
    // e164+ACI+PNI contact is unregistered - it is going to be split so we
    // have to make that happen first. Otherwise we will ignore ContactRecord
    // changes on these since there is already a parent "merged" contact.
    const mergedSplitPNIContacts = await mergeWithConcurrency(splitPNIContacts);

    // Merge records that need all contacts already processed beforehand. Records like
    // Chat Folders and Notification Profiles need all contacts in place since they might
    // refer to any contact.
    const mergedRecordsNeedingAllContacts = await mergeWithConcurrency(
      recordsNeedingAllContacts
    );

    // Merge Account record last since it contains references to records that need
    // to be processed first - things like pinned conversations or the user's notification
    // profile manual override.
    const mergedAccountRecord = accountItem
      ? await mergeRecord(storageVersion, accountItem)
      : undefined;

    const mergedRecords = [
      ...mergedPrunedStorageItems,
      ...mergedSplitPNIContacts,
      ...mergedRecordsNeedingAllContacts,
      ...(mergedAccountRecord ? [mergedAccountRecord] : []),
    ];

    log.info(`${logId}: processed records=${mergedRecords.length}`);

    const updatedConversations = mergedRecords
      .map(record => record.updatedConversations)
      .flat()
      .map(convo => convo.attributes);
    await updateConversations(updatedConversations);

    log.info(`${logId}: updated conversations=${updatedConversations.length}`);

    const needProfileFetch = mergedRecords
      .map(record => record.needProfileFetch)
      .flat();

    log.info(
      `${logId}: kicking off profile fetches=${needProfileFetch.length}`
    );

    // Intentionally not awaiting
    needProfileFetch.map(convo => drop(convo.getProfiles()));

    // Collect full map of previously and currently unknown records
    const unknownRecords = new Map<string, UnknownRecord>();

    const previousUnknownRecords: ReadonlyArray<UnknownRecord> =
      itemStorage.get(
        'storage-service-unknown-records',
        new Array<UnknownRecord>()
      );
    previousUnknownRecords.forEach((record: UnknownRecord) => {
      unknownRecords.set(record.storageID, record);
    });

    const newRecordsWithErrors: Array<UnknownRecord> = [];

    mergedRecords.forEach((mergedRecord: MergedRecordType) => {
      if (mergedRecord.isUnsupported) {
        unknownRecords.set(mergedRecord.storageID, {
          itemType: mergedRecord.itemType,
          storageID: mergedRecord.storageID,
          storageVersion,
        });
      } else if (mergedRecord.hasError) {
        newRecordsWithErrors.push({
          itemType: mergedRecord.itemType,
          storageID: mergedRecord.storageID,
          storageVersion,
        });
      }

      if (mergedRecord.shouldDrop) {
        keysToDrop.add(mergedRecord.storageID);
      }
    });

    const redactedKeysToDrop = Array.from(keysToDrop.values()).map(key =>
      redactStorageID(key, storageVersion)
    );
    log.info(
      `${logId} will drop keys=${JSON.stringify(redactedKeysToDrop)} ` +
        `count=${redactedKeysToDrop.length}`
    );

    // Filter out all the unknown records we're already supporting
    const newUnknownRecords = Array.from(unknownRecords.values()).filter(
      (record: UnknownRecord) => !validRecordTypes.has(record.itemType)
    );
    const redactedNewUnknowns = newUnknownRecords.map(redactExtendedStorageID);

    log.info(
      `${logId}: unknown records=${JSON.stringify(redactedNewUnknowns)} ` +
        `count=${redactedNewUnknowns.length}`
    );
    await itemStorage.put('storage-service-unknown-records', newUnknownRecords);

    const redactedErrorRecords = newRecordsWithErrors.map(
      redactExtendedStorageID
    );
    log.info(
      `${logId}: error records=${JSON.stringify(redactedErrorRecords)} ` +
        `count=${redactedErrorRecords.length}`
    );
    // Refresh the list of records that had errors with every push, that way
    // this list doesn't grow unbounded and we keep the list of storage keys
    // fresh.
    await itemStorage.put(
      'storage-service-error-records',
      newRecordsWithErrors
    );

    // Store keys pending deletion, but use them only when we have to upload a
    // new manifest to avoid oscillation
    const pendingDeletesByID = new Map<string, ExtendedStorageID>();

    const storageIdsToKeep = new Set();
    for (const record of mergedRecords) {
      if (!record.shouldDrop) {
        storageIdsToKeep.add(record.storageID);
      }
    }

    // Add all the stored records we intend to delete on next upload (e.g. from a previous
    // sync, or from addPendingDelete)
    for (const item of itemStorage.get('storage-service-pending-deletes', [])) {
      // But don't delete records whose data is now being used in the app
      // (e.g. if another device chose to keep a different version of a duplicate record, etc.)
      if (!storageIdsToKeep.has(item.storageID)) {
        pendingDeletesByID.set(item.storageID, item);
      }
    }
    for (const storageID of [...keysWithoutRecords, ...keysToDrop]) {
      pendingDeletesByID.set(storageID, { storageID, storageVersion });
    }
    const pendingDeletes = Array.from(pendingDeletesByID.values());
    const redactedPendingDeletes = pendingDeletes.map(redactExtendedStorageID);
    log.info(
      `${logId}: pending deletes=${JSON.stringify(redactedPendingDeletes)} ` +
        `count=${redactedPendingDeletes.length}`
    );
    await itemStorage.put('storage-service-pending-deletes', pendingDeletes);
  } catch (err) {
    log.error(
      `${logId}: failed to process remote records`,
      Errors.toLogFormat(err)
    );
  }
}

async function maybeFixStorageKey(reason: string) {
  const temporaryKey = itemStorage.get('temporaryRegistrationMasterKey');
  const masterKeyBase64 = temporaryKey || itemStorage.get('masterKey');
  const existingStorageKey = itemStorage.get('storageKey');

  const logId = `maybeFixStorageKey(${reason}, temporaryKey=${Boolean(temporaryKey)})`;

  if (!masterKeyBase64) {
    throw new Error(`${logId}: No masterKey, cannot sync!`);
  }

  const masterKey = Bytes.fromBase64(masterKeyBase64);
  const newStorageKeyBase64 = Bytes.toBase64(
    deriveStorageServiceKey(masterKey)
  );

  if (!existingStorageKey || newStorageKeyBase64 !== existingStorageKey) {
    await itemStorage.put('storageKey', newStorageKeyBase64);
    log.warn(`${logId}: fixed storage key`);
  }
}

type SyncResult =
  | {
      success: true;
      manifest: Proto.ManifestRecord | undefined;
    }
  | {
      success: false;
      error: 'missingKey' | 'sameManifest' | 'unregistered' | 'versionMismatch';
    }
  | {
      success: false;
      error: 'cannotDecrypt';
      version: number;
    };

async function sync({ reason }: { reason: string }): Promise<SyncResult> {
  const temporaryKey = itemStorage.get('temporaryRegistrationMasterKey');
  const logId = `sync(${reason}, temporaryKey=${Boolean(temporaryKey)})`;

  if (!isRegistrationDone()) {
    log.warn(`${logId}: unlinked; cancelling storage service sync`);
    return {
      success: false,
      error: 'unregistered',
    };
  }

  if (
    !itemStorage.get('storageKey') &&
    !window.ConversationController.areWePrimaryDevice()
  ) {
    // When we get new keys we'll re-run this sync.
    backOff.reset();

    log.info(`${logId}: no storageKey, requesting new keys`);
    await singleProtoJobQueue.add(MessageSender.getRequestKeySyncMessage());

    return { success: false, error: 'missingKey' };
  }

  log.info(`${logId}: starting...`);
  await maybeFixStorageKey(logId);

  let manifest: Proto.ManifestRecord;
  try {
    // If we've previously interacted with storage service, update 'fetchComplete' record
    const previousFetchComplete = itemStorage.get('storageFetchComplete');
    const manifestFromStorage = itemStorage.get('manifestVersion');
    if (!previousFetchComplete && isNumber(manifestFromStorage)) {
      await itemStorage.put('storageFetchComplete', true);
    }

    const localManifestVersion = manifestFromStorage || 0;

    log.info(`${logId}: fetching latest after version=${localManifestVersion}`);
    const fetchResult = await fetchManifest(localManifestVersion);
    log.info(`${logId}: fetch returned state '${fetchResult.type}'`);

    if (fetchResult.type === 'cannotDecrypt') {
      return {
        success: false,
        error: 'cannotDecrypt',
        version: fetchResult.version,
      };
    }
    if (fetchResult.type === 'noManifest') {
      log.info(
        `${logId}: no updates, version=${localManifestVersion}, marking storageFetchComplete=true`
      );
      await itemStorage.put('storageFetchComplete', true);
      return {
        success: true,
        manifest: undefined,
      };
    }
    if (fetchResult.type === 'sameManifest') {
      return { success: false, error: 'sameManifest' };
    }

    manifest = fetchResult.manifest;

    strictAssert(manifest.version != null, 'Manifest without version');
    const version = toNumber(manifest.version) ?? 0;
    if (
      version <= localManifestVersion &&
      (version !== 0 || localManifestVersion !== 0)
    ) {
      log.error(
        `${logId}: remote manifest version mismatch ` +
          `${version} <= ${localManifestVersion}`
      );
      return {
        success: false,
        error: 'versionMismatch',
      };
    }

    await window.waitForEmptyEventQueue();

    log.info(
      `${logId}: updating to remoteVersion=${version} ` +
        `sourceDevice=${manifest.sourceDevice ?? '?'} from ` +
        `version=${localManifestVersion}`
    );

    await processManifest(manifest, version);

    log.info(`${logId}: updated to version=${version}`);

    await itemStorage.put('manifestVersion', version);
    if (Bytes.isNotEmpty(manifest.recordIkm)) {
      await itemStorage.put('manifestRecordIkm', manifest.recordIkm);
    } else {
      await itemStorage.remove('manifestRecordIkm');
    }

    // We now know that we've successfully completed a storage service fetch
    await itemStorage.put('storageFetchComplete', true);

    if (window.SignalCI) {
      window.SignalCI.handleEvent('storageServiceComplete', {
        manifestVersion: BigInt(version),
      });
    }

    log.info(`${logId}: complete`);
    return { success: true, manifest };
  } catch (err) {
    log.error(`${logId}: error processing manifest`, Errors.toLogFormat(err));
    throw err;
  }
}

async function upload({
  fromSync = false,
  reason,
}: {
  fromSync?: boolean;
  reason: string;
}): Promise<void> {
  const temporaryKey = itemStorage.get('temporaryRegistrationMasterKey');
  const logId = `storageService.upload(${reason}, temporaryKey=${Boolean(temporaryKey)})`;

  if (!isRegistrationDone()) {
    log.warn(`${logId}: unlinked; cancelling storage service upload`);
    return;
  }

  if (
    !itemStorage.get('storageKey') &&
    !window.ConversationController.areWePrimaryDevice()
  ) {
    // When we get new keys we'll fix any remaining conflict and get up to date.
    backOff.reset();

    log.info(`${logId}: no storageKey, requesting new keys`);
    await singleProtoJobQueue.add(MessageSender.getRequestKeySyncMessage());

    return;
  }

  log.info(`${logId}: starting...`);
  await maybeFixStorageKey(logId);

  // Rate limit uploads coming from syncing
  if (fromSync) {
    uploadBucket.push(Date.now());
    if (uploadBucket.length >= 3) {
      const [firstMostRecentWrite] = uploadBucket;
      strictAssert(firstMostRecentWrite, 'Missing firstMostRecentWrite');

      if (isMoreRecentThan(5 * durations.MINUTE, firstMostRecentWrite)) {
        throw new Error(`${logId}: too many writes too soon.`);
      }

      uploadBucket.shift();
    }
  }

  let previousManifest: Proto.ManifestRecord | undefined;
  if (!fromSync) {
    // Syncing before we upload so that we repair any unknown records and
    // records with errors as well as ensure that we have the latest up to date
    // manifest.
    const result = await sync({
      reason: `upload/${reason}`,
    });
    if (result.success) {
      previousManifest = result.manifest;
    } else if (result.error === 'sameManifest') {
      // continue on with no previousManifest
    } else if (result.error === 'cannotDecrypt') {
      throw new CannotDecryptError(`sync, version ${result.version}`);
    } else {
      throw new Error(`${logId}: Sync failed with reason ${result.error}`);
    }
  }

  const localManifestVersion = itemStorage.get('manifestVersion', 0);
  const version = localManifestVersion + 1;

  log.info(`${logId}/${version}: will update to manifest version`);

  try {
    const generatedManifest = await generateManifest(
      version,
      previousManifest,
      false
    );
    const encryptedManifest = await encryptManifest(version, generatedManifest);

    const { insertKeys, deleteKeys } = generatedManifest;

    if (insertKeys.size > 0 || deleteKeys.size > 0) {
      await uploadManifest(version, generatedManifest, encryptedManifest);
    } else {
      log.info(`${logId}/${version}: no changes; skipping upload`);
    }

    // Clear pending delete keys after successful upload
    await itemStorage.put('storage-service-pending-deletes', []);
  } catch (err) {
    if (err.code === 409) {
      await sleep(conflictBackOff.getAndIncrement());
      log.info(`${logId}: pushing sync on the queue`);
      // The sync job will check for conflicts and as part of that conflict
      // check if an item needs sync and doesn't match with the remote record
      // it'll kick off another upload.
      setTimeout(() =>
        runStorageServiceSyncJob({ reason: `409 conflict backoff/${reason}` })
      );
      return;
    }
    log.error(`${logId}/${version}: error`, Errors.toLogFormat(err));
  }
}

let storageServiceEnabled = false;
let storageServiceNeedsUploadAfterEnabled = false;

export function enableStorageService(reason: string): void {
  if (storageServiceEnabled) {
    return;
  }

  storageServiceEnabled = true;
  log.info(`enableStorageService/${reason}`);

  if (storageServiceNeedsUploadAfterEnabled) {
    runStorageServiceUploadJob({
      reason: 'storageServiceNeedsUploadAfterEnabled',
    });
  }
}

export async function syncAfterNewKey(reason: string): Promise<void> {
  const logId = `syncAfterNewKey/${reason}`;

  const existingStorageKey = itemStorage.get('storageKey');
  await maybeFixStorageKey(logId);
  const newStorageKey = itemStorage.get('storageKey');

  if (existingStorageKey === newStorageKey) {
    log.info(
      `${logId}: storage service key didn't change, fetching manifest anyway`
    );
  } else {
    log.info(
      `${logId}: updated storage service key, erasing state and fetching`
    );
    try {
      await eraseAllStorageServiceState({
        keepUnknownFields: true,
      });
    } catch (error) {
      log.info(
        'syncAfterNewKey: Failed to erase storage service data, starting sync anyway',
        Errors.toLogFormat(error)
      );
    }
  }

  runStorageServiceSyncJob({ reason });
}

export function disableStorageService(reason: string): void {
  if (!storageServiceEnabled) {
    return;
  }

  log.info(`disableStorageService: ${reason}`);
  storageServiceEnabled = false;
}

export async function eraseAllStorageServiceState({
  keepUnknownFields = false,
}: { keepUnknownFields?: boolean } = {}): Promise<void> {
  log.info('eraseAllStorageServiceState: starting...');

  // First, update high-level storage service metadata
  await Promise.all([
    itemStorage.remove('manifestVersion'),
    itemStorage.remove('manifestRecordIkm'),
    keepUnknownFields
      ? Promise.resolve()
      : itemStorage.remove('storage-service-unknown-records'),
    itemStorage.remove('storageCredentials'),
  ]);

  // Then, we make the changes to records in memory:
  //   - Conversations
  //   - Sticker packs
  //   - Uninstalled sticker packs
  //   - Story distribution lists

  // This call just erases stickers for now. Storage service data is not stored
  //   in memory for Story Distribution Lists. Uninstalled sticker packs are not
  //   kept in memory at all.
  window.reduxActions.user.eraseStorageServiceState();

  // Conversations. These properties are not present in redux.
  window.ConversationController.getAll().forEach(conversation => {
    conversation.set({
      storageID: undefined,
      needsStorageServiceSync: undefined,
      storageUnknownFields: undefined,
    });
  });

  // Then make sure outstanding conversation saves are flushed
  await flushUpdateConversationBatcher();

  // Then make sure that all previously-outstanding database saves are flushed
  await getItemById('manifestVersion');

  // Finally, we update the database directly for all record types:
  await eraseStorageServiceState();

  log.info('eraseAllStorageServiceState: complete');
}

export async function reprocessUnknownFields(): Promise<void> {
  ourProfileKeyService.blockGetWithPromise(
    storageJobQueue(async () => {
      const version = itemStorage.get('manifestVersion') ?? 0;

      log.info(`reprocessUnknownFields(${version}): starting`);

      const { recordsByID, insertKeys } = await generateManifest(
        version,
        undefined,
        true
      );

      const newRecords = Array.from(
        filter(
          map(recordsByID, ([key, item]): MergeableItemType | undefined => {
            if (!insertKeys.has(key)) {
              return undefined;
            }
            strictAssert(
              item.storageRecord !== undefined,
              'Inserted records must have storageRecord'
            );

            if (!item.storageRecord.$unknown?.length) {
              return undefined;
            }

            return {
              ...item,

              storageRecord: Proto.StorageRecord.decode(
                Proto.StorageRecord.encode(item.storageRecord)
              ),
            };
          }),
          isNotNil
        )
      );

      await processRemoteRecords(version, {
        decryptedItems: newRecords,
        keysWithoutRecords: new Set(),
      });

      log.info(`reprocessUnknownFields(${version}): done`);
    })
  );
}

export function runStorageServiceUploadJobAfterEnabled({
  reason,
}: {
  reason: string;
}): void {
  if (storageServiceEnabled) {
    return runStorageServiceUploadJob({ reason });
  }
  log.info(
    `storageServiceNeedsUploadAfterEnabled(${reason}): waiting until enabled`
  );
  storageServiceNeedsUploadAfterEnabled = true;
}

export const runStorageServiceUploadJob = debounce(
  ({ reason }: { reason: string }) => {
    const logId = `runStorageServiceUploadJob(${reason})`;

    if (!storageServiceEnabled) {
      log.info(`${logId}: called before enabled `);
      return;
    }

    void storageJobQueue(
      async () => {
        try {
          await upload({ reason: logId });
        } catch (error) {
          if (error instanceof CannotDecryptError) {
            drop(stopStorageServiceSync(error));
            return;
          }

          log.error(`${logId}: Upload failed`, Errors.toLogFormat(error));
        }
      },
      `${logId} v${itemStorage.get('manifestVersion')}`
    );
  },
  isMockEnvironment() ? 0 : 500
);

let nextSyncComplete = explodePromise<void>();

export function waitForStorageServiceSyncComplete(): Promise<void> {
  return nextSyncComplete.promise;
}

export const runStorageServiceSyncJob = debounce(
  ({ reason }: { reason: string }) => {
    const logId = `runStorageServiceSyncJob(${reason})`;

    if (!storageServiceEnabled) {
      log.info(`${logId}: called before enabled`);
      return;
    }

    ourProfileKeyService.blockGetWithPromise(
      storageJobQueue(
        async () => {
          try {
            const result = await sync({ reason: logId });

            if (!result.success && result.error === 'cannotDecrypt') {
              throw new CannotDecryptError("Sync returned 'cannotDecrypt'");
            }

            if (!result.success && result.error === 'sameManifest') {
              log.info(`${logId}: Sync returned 'sameManifest'`);
            } else if (!result.success) {
              log.error(`${logId}: Sync failed, returning '${result.error}'`);
            }
          } catch (error) {
            if (error instanceof CannotDecryptError) {
              drop(stopStorageServiceSync(error));
            } else {
              log.error(`${logId}: Sync failed`, Errors.toLogFormat(error));
            }
          }

          nextSyncComplete.resolve();
          nextSyncComplete = explodePromise<void>();
        },
        `${logId} v${itemStorage.get('manifestVersion')}`
      )
    );
  },
  isMockEnvironment() ? 0 : 500
);

export const addPendingDelete = (item: ExtendedStorageID): void => {
  void storageJobQueue(
    async () => {
      const storedPendingDeletes = itemStorage.get(
        'storage-service-pending-deletes',
        []
      );
      await itemStorage.put('storage-service-pending-deletes', [
        ...storedPendingDeletes,
        item,
      ]);
    },
    `addPendingDelete(${redactExtendedStorageID(item)})`
  );
};
