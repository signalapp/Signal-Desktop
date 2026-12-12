// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import lodash from 'lodash';

import type { ReadonlyDeep, IsUnknown } from 'type-fest';

// Note: nothing imported here can come back and require Client.ts, and that includes
// their imports too. That circularity causes problems. Anything that would do that needs
// to be passed in, like cleanupMessages below.
import * as Bytes from '../Bytes.std.ts';
import { createLogger } from '../logging/log.std.ts';

import { createBatcher } from '../util/batcher.std.ts';
import { assertDev, softAssert } from '../util/assert.std.ts';
import { mapObjectWithSpec } from '../util/mapObjectWithSpec.std.ts';
import { cleanDataForIpc } from './cleanDataForIpc.std.ts';
import { isValidUuid, isValidUuidV7 } from '../util/isValidUuid.std.ts';
import { formatJobForInsert } from '../jobs/formatJobForInsert.std.ts';
import { getMessageIdForLogging } from '../util/idForLogging.dom.ts';
import { incrementMessageCounter } from '../util/incrementMessageCounter.dom.ts';
import { generateSnippetAroundMention } from '../util/search.std.ts';
import { drop } from '../util/drop.std.ts';

import type { ObjectMappingSpecType } from '../util/mapObjectWithSpec.std.ts';
import type { AciString, ServiceIdString } from '../types/ServiceId.std.ts';
import type { StorageAccessType } from '../types/StorageKeys.std.ts';
import type { StoredJob } from '../jobs/types.std.ts';
import type {
  ClientInterfaceWrap,
  AdjacentMessagesByConversationOptionsType,
  AllItemsType,
  ServerReadableDirectInterface,
  SentProtoType,
  ServerWritableDirectInterface,
  ClientReadableInterface,
  ClientWritableInterface,
  ClientSearchResultMessageType,
  ConversationType,
  GetConversationRangeCenteredOnMessageResultType,
  GetRecentStoryRepliesOptionsType,
  IdentityKeyIdType,
  IdentityKeyType,
  StoredIdentityKeyType,
  ItemKeyType,
  ItemType,
  StoredItemType,
  MessageType,
  PreKeyIdType,
  PreKeyType,
  StoredPreKeyType,
  ServerSearchResultMessageType,
  SignedPreKeyIdType,
  SignedPreKeyType,
  StoredSignedPreKeyType,
  KyberPreKeyType,
  StoredKyberPreKeyType,
  ClientOnlyReadableInterface,
  ClientOnlyWritableInterface,
  RemoveMessageOptions,
} from './Interface.std.ts';
import { AttachmentDownloadSource } from './Interface.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import type { AttachmentDownloadJobType } from '../types/AttachmentDownload.std.ts';
import {
  throttledUpdateBackupMediaDownloadProgress,
  updateBackupMediaDownloadProgress,
} from '../util/updateBackupMediaDownloadProgress.dom.ts';

export const pauseWriteAccess = window.IPC.sqlChannels.pauseWriteAccess;
export const resumeWriteAccess = window.IPC.sqlChannels.resumeWriteAccess;

const { groupBy, isTypedArray, last, map, omit } = lodash;

const log = createLogger('Client');

const clientOnlyReadable: ClientOnlyReadableInterface = {
  getIdentityKeyById,
  getAllIdentityKeys,

  getKyberPreKeyById,
  getAllKyberPreKeys,

  getPreKeyById,
  getAllPreKeys,

  getSignedPreKeyById,
  getAllSignedPreKeys,

  getItemById,
  getAllItems,

  searchMessages,

  getRecentStoryReplies,
  getOlderMessagesByConversation,
  getNewerMessagesByConversation,
  getConversationRangeCenteredOnMessage,
};

const clientOnlyWritable: ClientOnlyWritableInterface = {
  createOrUpdateIdentityKey,
  bulkAddIdentityKeys,

  createOrUpdateKyberPreKey,
  bulkAddKyberPreKeys,

  createOrUpdatePreKey,
  bulkAddPreKeys,

  createOrUpdateSignedPreKey,
  bulkAddSignedPreKeys,

  createOrUpdateItem,

  updateConversation,

  removeMessageById,
  removeMessagesById,

  saveMessage,
  saveMessages,
  saveMessagesIndividually,

  // Client-side only

  flushUpdateConversationBatcher,

  removeDB: window.IPC.sqlChannels.removeDB,
  shutdown,
  removeMessagesInConversation,

  removeOtherData: window.IPC.sqlChannels.removeOtherData,
  cleanupOrphanedAttachments: window.IPC.sqlChannels.cleanupOrphanedAttachments,
  ensureFilePermissions: window.IPC.sqlChannels.ensureFilePermissions,
};

type ClientOverridesType = ClientOnlyWritableInterface &
  Pick<
    ClientInterfaceWrap<ServerWritableDirectInterface>,
    | 'saveAttachmentDownloadJob'
    | 'saveAttachmentDownloadJobs'
    | 'removeAllBackupAttachmentDownloadJobs'
    | 'removeAttachmentDownloadJob'
    | 'removeAttachmentDownloadJobsForMessage'
    | 'updateConversations'
    | 'insertSentProto'
  >;

const clientOnlyWritableOverrides: ClientOverridesType = {
  ...clientOnlyWritable,
  saveAttachmentDownloadJob,
  saveAttachmentDownloadJobs,
  removeAllBackupAttachmentDownloadJobs,
  removeAttachmentDownloadJob,
  removeAttachmentDownloadJobsForMessage,
  updateConversations,
  insertSentProto,
};

type ReadableChannelInterface =
  ClientInterfaceWrap<ServerReadableDirectInterface>;

const readableChannel: ReadableChannelInterface = new Proxy(
  {} as ReadableChannelInterface,
  {
    get(_target, name) {
      return async (...args: ReadonlyArray<unknown>) =>
        window.IPC.sqlChannels.ipcInvoke('read', String(name), args);
    },
  }
);

type WritableChannelInterface =
  ClientInterfaceWrap<ServerWritableDirectInterface>;

const writableChannel: WritableChannelInterface = new Proxy(
  {} as WritableChannelInterface,
  {
    get(_target, name) {
      return async (...args: ReadonlyArray<unknown>) =>
        window.IPC.sqlChannels.ipcInvoke('write', String(name), args);
    },
  }
);

export const DataReader: ClientReadableInterface = new Proxy(
  {
    ...clientOnlyReadable,
  } as ClientReadableInterface,
  {
    get(target, name) {
      return async (...args: ReadonlyArray<unknown>) => {
        if (Reflect.has(target, name)) {
          return Reflect.get(target, name)(...args);
        }

        return Reflect.get(readableChannel, name)(...args);
      };
    },
  }
);

export const DataWriter: ClientWritableInterface = new Proxy(
  {
    ...clientOnlyWritableOverrides,
  } as ClientWritableInterface,
  {
    get(target, name) {
      return async (...args: ReadonlyArray<unknown>) => {
        if (Reflect.has(target, name)) {
          return Reflect.get(target, name)(...args);
        }

        return Reflect.get(writableChannel, name)(...args);
      };
    },
  }
);

function _cleanData(
  data: unknown
): ReturnType<typeof cleanDataForIpc>['cleaned'] {
  const { cleaned, pathsChanged } = cleanDataForIpc(data);

  if (pathsChanged.length) {
    log.info(
      `_cleanData cleaned the following paths: ${pathsChanged.join(', ')}`
    );
  }

  return cleaned;
}

export function _cleanMessageData(
  data: ReadonlyDeep<MessageType>
): ReadonlyDeep<MessageType> {
  const result = { ...data };
  // Ensure that all messages have the received_at set properly
  if (!data.received_at) {
    assertDev(false, 'received_at was not set on the message');
    result.received_at = incrementMessageCounter();
  }
  if (data.attachments) {
    const logId = getMessageIdForLogging(data);
    result.attachments = data.attachments.map((attachment, index) => {
      if (attachment.data && !isTypedArray(attachment.data)) {
        log.warn(
          `_cleanMessageData/${logId}: Attachment ${index} had non-array \`data\` field; deleting.`
        );
        return omit(attachment, ['data']);
      }

      if (attachment.screenshotData) {
        assertDev(
          false,
          `_cleanMessageData/${logId}: Attachment ${index} had screenshotData field; deleting`
        );
        return omit(attachment, ['screenshotData']);
      }

      if (attachment.screenshot?.data) {
        assertDev(
          false,
          `_cleanMessageData/${logId}: Attachment ${index} had screenshot.data field; deleting`
        );
        return omit(attachment, ['screenshot.data']);
      }

      if (attachment.thumbnail?.data) {
        assertDev(
          false,
          `_cleanMessageData/${logId}: Attachment ${index} had thumbnail.data field; deleting`
        );
        return omit(attachment, ['thumbnail.data']);
      }

      return attachment;
    });
  }
  return _cleanData(omit(result, ['dataMessage']));
}

function specToBytes<Input, Output>(
  spec: ObjectMappingSpecType,
  data: Input
): Output {
  return mapObjectWithSpec<string, Uint8Array<ArrayBuffer>>(spec, data, x =>
    Bytes.fromBase64(x)
  );
}

function specFromBytes<Input, Output>(
  spec: ObjectMappingSpecType,
  data: Input
): Output {
  return mapObjectWithSpec<Uint8Array<ArrayBuffer>, string>(spec, data, x =>
    Bytes.toBase64(x)
  );
}

// Top-level calls

async function shutdown(): Promise<void> {
  log.info('shutdown');

  // Stop accepting new SQL jobs, flush outstanding queue
  await window.IPC.sqlChannels.doShutdown();
}

// Identity Keys

const IDENTITY_KEY_SPEC = ['publicKey', 'lastReceivedPublicKey'];
async function createOrUpdateIdentityKey(data: IdentityKeyType): Promise<void> {
  const updated: StoredIdentityKeyType = specFromBytes(IDENTITY_KEY_SPEC, data);
  await writableChannel.createOrUpdateIdentityKey(updated);
}
async function getIdentityKeyById(
  id: IdentityKeyIdType
): Promise<IdentityKeyType | undefined> {
  const data = await readableChannel.getIdentityKeyById(id);

  return specToBytes(IDENTITY_KEY_SPEC, data);
}
async function bulkAddIdentityKeys(
  array: Array<IdentityKeyType>
): Promise<void> {
  const updated: Array<StoredIdentityKeyType> = map(array, data =>
    specFromBytes(IDENTITY_KEY_SPEC, data)
  );
  await writableChannel.bulkAddIdentityKeys(updated);
}
async function getAllIdentityKeys(): Promise<Array<IdentityKeyType>> {
  const keys = await readableChannel.getAllIdentityKeys();

  return keys.map(key => specToBytes(IDENTITY_KEY_SPEC, key));
}

// Kyber Pre Keys

const KYBER_PRE_KEY_SPEC = ['data'];
async function createOrUpdateKyberPreKey(data: KyberPreKeyType): Promise<void> {
  const updated: StoredKyberPreKeyType = specFromBytes(
    KYBER_PRE_KEY_SPEC,
    data
  );
  await writableChannel.createOrUpdateKyberPreKey(updated);
}
async function getKyberPreKeyById(
  id: PreKeyIdType
): Promise<KyberPreKeyType | undefined> {
  const data = await readableChannel.getPreKeyById(id);

  return specToBytes(KYBER_PRE_KEY_SPEC, data);
}
async function bulkAddKyberPreKeys(
  array: Array<KyberPreKeyType>
): Promise<void> {
  const updated: Array<StoredKyberPreKeyType> = map(array, data =>
    specFromBytes(KYBER_PRE_KEY_SPEC, data)
  );
  await writableChannel.bulkAddKyberPreKeys(updated);
}
async function getAllKyberPreKeys(): Promise<Array<KyberPreKeyType>> {
  const keys = await readableChannel.getAllKyberPreKeys();

  return keys.map(key => specToBytes(KYBER_PRE_KEY_SPEC, key));
}

// Pre Keys

async function createOrUpdatePreKey(data: PreKeyType): Promise<void> {
  const updated: StoredPreKeyType = specFromBytes(PRE_KEY_SPEC, data);
  await writableChannel.createOrUpdatePreKey(updated);
}
async function getPreKeyById(
  id: PreKeyIdType
): Promise<PreKeyType | undefined> {
  const data = await readableChannel.getPreKeyById(id);

  return specToBytes(PRE_KEY_SPEC, data);
}
async function bulkAddPreKeys(array: Array<PreKeyType>): Promise<void> {
  const updated: Array<StoredPreKeyType> = map(array, data =>
    specFromBytes(PRE_KEY_SPEC, data)
  );
  await writableChannel.bulkAddPreKeys(updated);
}
async function getAllPreKeys(): Promise<Array<PreKeyType>> {
  const keys = await readableChannel.getAllPreKeys();

  return keys.map(key => specToBytes(PRE_KEY_SPEC, key));
}

// Signed Pre Keys

const PRE_KEY_SPEC = ['privateKey', 'publicKey'];
async function createOrUpdateSignedPreKey(
  data: SignedPreKeyType
): Promise<void> {
  const updated: StoredSignedPreKeyType = specFromBytes(PRE_KEY_SPEC, data);
  await writableChannel.createOrUpdateSignedPreKey(updated);
}
async function getSignedPreKeyById(
  id: SignedPreKeyIdType
): Promise<SignedPreKeyType | undefined> {
  const data = await readableChannel.getSignedPreKeyById(id);

  return specToBytes(PRE_KEY_SPEC, data);
}
async function getAllSignedPreKeys(): Promise<Array<SignedPreKeyType>> {
  const keys = await readableChannel.getAllSignedPreKeys();

  return keys.map(key => specToBytes(PRE_KEY_SPEC, key));
}
async function bulkAddSignedPreKeys(
  array: Array<SignedPreKeyType>
): Promise<void> {
  const updated: Array<StoredSignedPreKeyType> = map(array, data =>
    specFromBytes(PRE_KEY_SPEC, data)
  );
  await writableChannel.bulkAddSignedPreKeys(updated);
}

// Items

type FilterUint8Array<T> = T extends
  | boolean
  | number
  | string
  | null
  | undefined
  | void
  ? never
  : // We use `unknown` to mark JSON fields explicitly
    IsUnknown<T> extends true
    ? never
    : T extends Uint8Array<ArrayBuffer>
      ? true
      : T extends ReadonlyArray<infer V>
        ? FilterUint8Array<V>
        : T extends Record<string | number, unknown>
          ? FilterUint8Array<T[keyof T]>
          : true;

type Uint8ArrayStorageAccessType = {
  [K in keyof StorageAccessType]: FilterUint8Array<StorageAccessType[K]>;
};

type ItemSpecsType = {
  [
    K in keyof Uint8ArrayStorageAccessType as Uint8ArrayStorageAccessType[K] extends never
      ? never
      : K
  ]: ObjectMappingSpecType;
};

const ITEM_SPECS: ItemSpecsType = {
  defaultWallpaperPhotoPointer: ['value'],
  identityKeyMap: {
    key: 'value',
    valueSpec: {
      isMap: true as const,
      valueSpec: ['privKey', 'pubKey'],
    },
  },
  profileKey: ['value'],
  senderCertificate: ['value.serialized'],
  senderCertificateNoE164: ['value.serialized'],
  subscriberId: ['value'],
  backupsSubscriberId: ['value'],
  backupEphemeralKey: ['value'],
  backupMediaRootKey: ['value'],
  manifestRecordIkm: ['value'],
  usernameLink: ['value.entropy', 'value.serverId'],
  lastDistinguishedTreeHead: ['value'],
  payments: ['value.entropy'],
  authCredentialSalt: ['value'],
};

async function createOrUpdateItem<K extends ItemKeyType>(
  data: ItemType<K>
): Promise<void> {
  const { id } = data;
  if (!id) {
    throw new Error(
      'createOrUpdateItem: Provided data did not have a truthy id'
    );
  }

  let updated: StoredItemType<K>;
  if (Object.hasOwn(ITEM_SPECS, id)) {
    const spec = ITEM_SPECS[id as keyof ItemSpecsType];
    updated = specFromBytes(spec, data);
  } else {
    updated = data as unknown as StoredItemType<K>;
  }

  await writableChannel.createOrUpdateItem(updated);
}
async function getItemById<K extends ItemKeyType>(
  id: K
): Promise<ItemType<K> | undefined> {
  const data = await readableChannel.getItemById(id);

  if (Object.hasOwn(ITEM_SPECS, id)) {
    const spec = ITEM_SPECS[id as keyof ItemSpecsType];
    try {
      return await specToBytes(spec, data);
    } catch (error) {
      log.warn(`getItemById(${id}): Failed to parse item from spec`, error);
      return undefined;
    }
  }
  return data as unknown as ItemType<K>;
}
async function getAllItems(): Promise<AllItemsType> {
  const items = await readableChannel.getAllItems();

  const result = Object.create(null);

  for (const id of Object.keys(items)) {
    const key = id as ItemKeyType;
    const value = items[key];

    if (Object.hasOwn(ITEM_SPECS, id)) {
      const keys = ITEM_SPECS[id as keyof ItemSpecsType];
      try {
        const deserializedValue = (
          specToBytes(keys, { value }) as ItemType<typeof key>
        ).value;

        result[key] = deserializedValue;
      } catch (error) {
        log.warn(`getAllItems(${id}): Failed to parse item from spec`, error);
      }
    } else {
      result[key] = value;
    }
  }

  return result;
}

// Conversation

const updateConversationBatcher = createBatcher<ConversationType>({
  name: 'sql.Client.updateConversationBatcher',
  wait: 500,
  maxSize: 20,
  processBatch: async (items: Array<ConversationType>) => {
    // We only care about the most recent update for each conversation
    const byId = groupBy(items, item => item.id);
    const ids = Object.keys(byId);
    const mostRecent = ids.map((id: string): ConversationType => {
      const maybeLast = last(byId[id]);
      assertDev(maybeLast !== undefined, 'Empty array in `groupBy` result');
      return maybeLast;
    });

    await updateConversations(mostRecent);
  },
});

async function updateConversation(data: ConversationType): Promise<void> {
  updateConversationBatcher.add(data);
}
async function flushUpdateConversationBatcher(): Promise<void> {
  await updateConversationBatcher.flushAndWait();
}

async function updateConversations(
  array: Array<ConversationType>
): Promise<void> {
  const { cleaned, pathsChanged } = cleanDataForIpc(array);
  assertDev(
    !pathsChanged.length,
    `Paths were cleaned: ${JSON.stringify(pathsChanged)}`
  );
  await writableChannel.updateConversations(cleaned);
}

async function insertSentProto(
  proto: SentProtoType,
  options: Parameters<ServerWritableDirectInterface['insertSentProto']>[1]
): Promise<number> {
  const exactSizeProto = Bytes.toExactSizeBuffer(proto.proto);
  return writableChannel.insertSentProto(
    { ...proto, proto: exactSizeProto },
    options
  );
}

function handleSearchMessageJSON(
  messages: Array<ServerSearchResultMessageType>
): Array<ClientSearchResultMessageType> {
  return messages.map<ClientSearchResultMessageType>(message => {
    assertDev(
      message.ftsSnippet ?? typeof message.mentionStart === 'number',
      'Neither ftsSnippet nor matching mention returned from message search'
    );
    const snippet =
      message.ftsSnippet ??
      generateSnippetAroundMention({
        body: message.body || '',
        mentionStart: message.mentionStart ?? 0,
        mentionLength: message.mentionLength ?? 1,
      });

    return {
      // Empty array is a default value. `message.json` has the real field
      bodyRanges: [],
      ...message,
      snippet,
    };
  });
}

async function searchMessages({
  query,
  options,
  contactServiceIdsMatchingQuery,
  conversationId,
  filterByUnread,
}: {
  query: string;
  options?: { limit?: number };
  contactServiceIdsMatchingQuery?: Array<ServiceIdString>;
  conversationId?: string;
  filterByUnread: boolean;
}): Promise<Array<ClientSearchResultMessageType>> {
  const messages = await readableChannel.searchMessages({
    query,
    conversationId,
    options,
    contactServiceIdsMatchingQuery,
    filterByUnread,
  });

  return handleSearchMessageJSON(messages);
}

// Message

async function saveMessage(
  data: ReadonlyDeep<MessageType>,
  {
    forceSave,
    jobToInsert,
    ourAci,
    postSaveUpdates,
  }: {
    forceSave?: boolean;
    jobToInsert?: Readonly<StoredJob>;
    ourAci: AciString;
    postSaveUpdates: () => Promise<void>;
  }
): Promise<string> {
  const id = await writableChannel.saveMessage(_cleanMessageData(data), {
    forceSave,
    jobToInsert: jobToInsert && formatJobForInsert(jobToInsert),
    ourAci,
  });

  softAssert(
    // Older messages still have `UUIDv4` so don't log errors when encountering
    // it.
    (!forceSave && isValidUuid(id)) || isValidUuidV7(id),
    'saveMessage: messageId is not a UUID'
  );

  drop(postSaveUpdates?.());

  return id;
}

async function saveMessages(
  arrayOfMessages: ReadonlyArray<ReadonlyDeep<MessageType>>,
  {
    forceSave,
    ourAci,
    postSaveUpdates,
    _testOnlyAvoidNormalizingAttachments,
  }: {
    forceSave?: boolean;
    ourAci: AciString;
    postSaveUpdates: () => Promise<void>;
    _testOnlyAvoidNormalizingAttachments?: boolean;
  }
): Promise<Array<string>> {
  const result = await writableChannel.saveMessages(
    arrayOfMessages.map(message => _cleanMessageData(message)),
    { forceSave, ourAci, _testOnlyAvoidNormalizingAttachments }
  );

  drop(postSaveUpdates?.());

  return result;
}

async function saveMessagesIndividually(
  arrayOfMessages: ReadonlyArray<ReadonlyDeep<MessageType>>,
  {
    forceSave,
    ourAci,
    postSaveUpdates,
  }: {
    forceSave?: boolean;
    ourAci: AciString;
    postSaveUpdates: () => Promise<void>;
  }
): Promise<{ failedIndices: Array<number> }> {
  const result = await writableChannel.saveMessagesIndividually(
    arrayOfMessages,
    { forceSave, ourAci }
  );

  drop(postSaveUpdates?.());

  return result;
}

async function removeMessageById(
  messageId: string,
  options: RemoveMessageOptions
) {
  return removeMessagesById([messageId], options);
}

async function removeMessagesById(
  messageIds: ReadonlyArray<string>,
  options: RemoveMessageOptions
): Promise<void> {
  const messages = await readableChannel.getMessagesById(messageIds);
  return removeMessages(messages, options);
}

async function removeMessages(
  messages: ReadonlyArray<MessageAttributesType>,
  options: RemoveMessageOptions
): Promise<void> {
  const messageIds = messages.map(msg => msg.id);
  await writableChannel.removeMessages(messageIds);
  await options.cleanupMessages(messages, {
    fromSync: Boolean(options.fromSync),
  });
}

async function getNewerMessagesByConversation(
  options: AdjacentMessagesByConversationOptionsType
): Promise<Array<MessageType>> {
  const messages =
    await readableChannel.getNewerMessagesByConversation(options);

  return messages;
}

async function getRecentStoryReplies(
  storyId: string,
  options?: GetRecentStoryRepliesOptionsType
): Promise<Array<MessageType>> {
  const messages = await readableChannel.getRecentStoryReplies(
    storyId,
    options
  );

  return messages;
}

async function getOlderMessagesByConversation(
  options: AdjacentMessagesByConversationOptionsType
): Promise<Array<MessageType>> {
  const messages =
    await readableChannel.getOlderMessagesByConversation(options);

  return messages;
}

async function getConversationRangeCenteredOnMessage(
  options: AdjacentMessagesByConversationOptionsType
): Promise<GetConversationRangeCenteredOnMessageResultType<MessageType>> {
  const result =
    await readableChannel.getConversationRangeCenteredOnMessage(options);

  return result;
}

async function removeMessagesInConversation(
  conversationId: string,
  {
    cleanupMessages,
    fromSync,
    logId,
    receivedAt,
  }: {
    cleanupMessages: (
      messages: ReadonlyArray<MessageAttributesType>,
      options: { fromSync?: boolean | undefined }
    ) => Promise<void>;
    fromSync?: boolean;
    logId: string;
    receivedAt?: number;
  }
): Promise<void> {
  // Scheduled messages are excluded from the timeline query below, so remove
  // them explicitly.
  const scheduledMessages =
    await readableChannel.getScheduledMessagesForConversation(conversationId);
  const scheduledMessagesToRemove = scheduledMessages.filter(
    message => receivedAt == null || (message.received_at ?? 0) <= receivedAt
  );
  if (scheduledMessagesToRemove.length > 0) {
    await removeMessages(scheduledMessagesToRemove, {
      fromSync,
      cleanupMessages,
    });
  }

  let messages;
  do {
    const chunkSize = 20;
    log.info(
      `removeAllMessagesInConversation/${logId}: Fetching chunk of ${chunkSize} messages`
    );
    // Yes, we really want the await in the loop. We're deleting a chunk at a
    //   time so we don't use too much memory.
    // oxlint-disable-next-line no-await-in-loop
    messages = await getOlderMessagesByConversation({
      conversationId,
      limit: chunkSize,
      includeStoryReplies: true,
      receivedAt,
      storyId: undefined,
    });

    if (!messages.length) {
      return;
    }

    // oxlint-disable-next-line no-await-in-loop
    await removeMessages(messages, { fromSync, cleanupMessages });
  } while (messages.length > 0);
}

// Attachment downloads

async function saveAttachmentDownloadJob(
  job: AttachmentDownloadJobType
): Promise<void> {
  await writableChannel.saveAttachmentDownloadJob(job);
  if (
    job.originalSource === AttachmentDownloadSource.BACKUP_IMPORT_WITH_MEDIA
  ) {
    drop(
      throttledUpdateBackupMediaDownloadProgress(
        readableChannel.getBackupAttachmentDownloadProgress
      )
    );
  }
}
async function saveAttachmentDownloadJobs(
  jobs: Array<AttachmentDownloadJobType>
): Promise<void> {
  await writableChannel.saveAttachmentDownloadJobs(jobs);
  if (
    jobs.some(
      job =>
        job.originalSource === AttachmentDownloadSource.BACKUP_IMPORT_WITH_MEDIA
    )
  ) {
    drop(
      throttledUpdateBackupMediaDownloadProgress(
        readableChannel.getBackupAttachmentDownloadProgress
      )
    );
  }
}

async function removeAttachmentDownloadJob(
  job: AttachmentDownloadJobType
): Promise<void> {
  await writableChannel.removeAttachmentDownloadJob(job);
  if (
    job.originalSource === AttachmentDownloadSource.BACKUP_IMPORT_WITH_MEDIA
  ) {
    drop(
      throttledUpdateBackupMediaDownloadProgress(
        readableChannel.getBackupAttachmentDownloadProgress
      )
    );
  }
}

async function removeAttachmentDownloadJobsForMessage(
  messageId: string
): Promise<void> {
  await writableChannel.removeAttachmentDownloadJobsForMessage(messageId);
  drop(
    throttledUpdateBackupMediaDownloadProgress(
      readableChannel.getBackupAttachmentDownloadProgress
    )
  );
}

async function removeAllBackupAttachmentDownloadJobs(): Promise<void> {
  await writableChannel.removeAllBackupAttachmentDownloadJobs();
  await updateBackupMediaDownloadProgress(
    readableChannel.getBackupAttachmentDownloadProgress
  );
}
