// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import path from 'node:path';
import lodash from 'lodash';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import * as sinon from 'sinon';
import { BackupLevel } from '@signalapp/libsignal-client/zkgroup.js';
import {
  AccountEntropyPool,
  BackupKey,
} from '@signalapp/libsignal-client/dist/AccountKeys.js';

import type {
  EditHistoryType,
  MessageAttributesType,
  MessageReactionType,
} from '../../model-types.std.ts';
import type {
  SendStateByConversationId,
  SendState,
} from '../../messages/MessageSendState.std.ts';

import { backupsService } from '../../services/backups/index.preload.ts';
import { isUnsupportedMessage } from '../../state/selectors/message.preload.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { getRandomBytes } from '../../Crypto.node.ts';
import * as Bytes from '../../Bytes.std.ts';
import { postSaveUpdates } from '../../util/cleanup.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import {
  generateAci,
  generatePni,
} from '../../test-helpers/serviceIdUtils.std.ts';

const { omit, sortBy } = lodash;

export const OUR_ACI = generateAci();
export const OUR_PNI = generatePni();
export const MASTER_KEY = Bytes.toBase64(getRandomBytes(32));
export const PROFILE_KEY = getRandomBytes(32);
export const ACCOUNT_ENTROPY_POOL = AccountEntropyPool.generate();
export const MEDIA_ROOT_KEY = getRandomBytes(32);

// This is preserved across data erasure
const CONVO_ID_TO_STABLE_ID = new Map<string, string>();

function mapConvoId(id?: string | null): string | undefined {
  if (id == null) {
    return undefined;
  }

  return CONVO_ID_TO_STABLE_ID.get(id) ?? id;
}

type MessageAttributesForComparisonType = Omit<
  MessageAttributesType,
  'id' | 'received_at' | 'editHistory' | 'reactions' | 'conversationId'
> & {
  conversationId: string | undefined;
  editHistory?: Array<Omit<EditHistoryType, 'received_at'>>;
  reactions?: Array<Omit<MessageReactionType, 'fromId'>>;
};

// We need to eliminate fields that won't stay stable through import/export
function sortAndNormalize(
  messages: Array<MessageAttributesType>
): Array<MessageAttributesForComparisonType> {
  return sortBy(messages, 'sent_at').map(message => {
    const {
      changedId,
      conversationId,
      editHistory,
      reactions,
      sendStateByConversationId,
      verifiedChanged,

      // Set to an empty array after message migration
      attachments = [],
      contact = [],

      preview,
      quote,
      sticker,
      poll,

      // This is not in the backup
      // oxlint-disable-next-line typescript/no-unused-vars
      id: _id,
      // oxlint-disable-next-line typescript/no-unused-vars
      received_at: _receivedAt,
      // oxlint-disable-next-line typescript/no-unused-vars
      sourceDevice: _sourceDevice,
      // oxlint-disable-next-line typescript/no-unused-vars
      editMessageReceivedAt: _editMessageReceivedAt,
      // oxlint-disable-next-line typescript/no-unused-vars
      schemaVersion: _schemaVersion,

      ...rest
    } = message;

    function mapSendState(
      sendState?: SendStateByConversationId
    ): SendStateByConversationId | undefined {
      if (sendState == null) {
        return undefined;
      }

      const result: Record<string, SendState> = {};
      for (const [id, state] of Object.entries(sendState)) {
        result[mapConvoId(id) ?? id] = state;
      }
      return result;
    }

    // Get rid of unserializable `undefined` values.
    return JSON.parse(
      JSON.stringify({
        // Defaults
        isErased: false,
        isViewOnce: false,
        mentionsMe: false,
        seenStatus: 0,
        readStatus: 0,
        unidentifiedDeliveryReceived: false,

        // Drop more `undefined` values
        ...JSON.parse(JSON.stringify(rest)),

        conversationId: mapConvoId(conversationId),
        reactions: reactions?.map(({ fromId, ...restOfReaction }) => {
          return {
            from: mapConvoId(fromId),
            ...restOfReaction,
          };
        }),
        changedId: mapConvoId(changedId),
        verifiedChanged: mapConvoId(verifiedChanged),
        sendStateByConverationId: mapSendState(sendStateByConversationId),
        editHistory: editHistory?.map(history => {
          const {
            sendStateByConversationId: historySendState,
            // oxlint-disable-next-line typescript/no-unused-vars
            received_at: _receivedAtHistory,
            ...restOfHistory
          } = history;

          return {
            ...restOfHistory,
            sendStateByConversationId: mapSendState(historySendState),
          };
        }),

        attachments: attachments.map(attachment =>
          omit(attachment, 'downloadPath')
        ),
        preview: preview?.map(previewItem => ({
          ...previewItem,
          image: omit(previewItem.image, 'downloadPath'),
        })),
        contact: contact.map(contactItem => ({
          ...contactItem,
          avatar: {
            ...contactItem.avatar,
            avatar: omit(contactItem.avatar?.avatar, 'downloadPath'),
          },
        })),
        quote: quote
          ? {
              ...quote,
              attachments: quote?.attachments.map(quotedAttachment => ({
                ...quotedAttachment,
                thumbnail: omit(quotedAttachment.thumbnail, 'downloadPath'),
              })),
            }
          : undefined,
        sticker: sticker
          ? {
              ...sticker,
              data: omit(sticker.data, 'downloadPath'),
            }
          : undefined,
        poll: poll
          ? {
              ...poll,
              votes: poll.votes?.map(vote => ({
                ...vote,
                fromConversationId: mapConvoId(vote.fromConversationId),
                sendStateByConversationId: mapSendState(
                  vote.sendStateByConversationId
                ),
              })),
            }
          : undefined,

        // Not an original property, but useful
        isUnsupported: isUnsupportedMessage(message),
      })
    );
  });
}

type HarnessOptionsType = {
  backupLevel: BackupLevel;
  exportType?: 'remote' | 'link-and-sync';
  comparator?: (
    msgBefore: MessageAttributesForComparisonType,
    msgAfter: MessageAttributesForComparisonType
  ) => void;
};

export async function symmetricRoundtripHarness(
  messages: Array<MessageAttributesType>,
  options: HarnessOptionsType = { backupLevel: BackupLevel.Free }
): Promise<void> {
  return asymmetricRoundtripHarness(messages, messages, options);
}

async function updateConvoIdToTitle() {
  const all = await DataReader.getAllConversations();
  for (const convo of all) {
    CONVO_ID_TO_STABLE_ID.set(
      convo.id,
      convo.serviceId ?? convo.e164 ?? convo.masterKey ?? convo.id
    );
  }
}

export async function asymmetricRoundtripHarness(
  before: Array<MessageAttributesType>,
  after: Array<MessageAttributesType>,
  options: HarnessOptionsType = { backupLevel: BackupLevel.Free }
): Promise<void> {
  const outDir = await mkdtemp(
    path.join(window.SignalContext.config.tempPath, 'signal-temp-')
  );
  const fetchAndSaveBackupCdnObjectMetadata = sinon.stub(
    backupsService,
    'fetchAndSaveBackupCdnObjectMetadata'
  );
  try {
    const targetOutputFile = path.join(outDir, 'backup.bin');

    await DataWriter.saveMessages(before, {
      forceSave: true,
      ourAci: OUR_ACI,
      postSaveUpdates,
    });
    await itemStorage.put('backupTier', options.backupLevel);

    const ephemeralBackupKey = BackupKey.generateRandom();
    if (options.exportType === 'link-and-sync') {
      await backupsService.exportForLinkAndSync({
        path: targetOutputFile,
        ephemeralBackupKey,
        abortSignal: new AbortController().signal,
      });
    } else {
      await backupsService.exportForRemote({
        path: targetOutputFile,
        level: options.backupLevel,
        abortSignal: new AbortController().signal,
      });
    }

    await updateConvoIdToTitle();

    await clearData();

    await backupsService.importBackup(
      () => createReadStream(targetOutputFile),
      options.exportType === 'link-and-sync'
        ? { type: 'link-and-sync', ephemeralBackupKey }
        : { type: 'remote' }
    );

    const messagesFromDatabase = await DataReader._getAllMessages();

    await updateConvoIdToTitle();

    const expected = sortAndNormalize(after);
    const actual = sortAndNormalize(messagesFromDatabase);

    if (options.comparator) {
      assert.strictEqual(actual.length, expected.length);
      for (let i = 0; i < actual.length; i += 1) {
        // oxlint-disable-next-line typescript/no-non-null-assertion
        options.comparator(expected[i]!, actual[i]!);
      }
    } else {
      assert.deepEqual(actual, expected);
    }
  } finally {
    fetchAndSaveBackupCdnObjectMetadata.restore();
    await rm(outDir, { recursive: true });
  }
}

export async function clearData(): Promise<void> {
  await DataWriter.removeAll();
  await itemStorage.fetch({ DataReader, DataWriter });
  window.ConversationController.reset();

  await setupBasics();
}

export async function setupBasics(): Promise<void> {
  await itemStorage.put('uuid_id', `${OUR_ACI}.2`);
  await itemStorage.put('pni', OUR_PNI);
  await itemStorage.put('masterKey', MASTER_KEY);
  await itemStorage.put('accountEntropyPool', ACCOUNT_ENTROPY_POOL);
  await itemStorage.put('backupMediaRootKey', MEDIA_ROOT_KEY);
  await itemStorage.put('profileKey', PROFILE_KEY);

  await window.ConversationController.getOrCreateAndWait(OUR_ACI, 'private', {
    pni: OUR_PNI,
    systemGivenName: 'ME',
    profileKey: Bytes.toBase64(PROFILE_KEY),
  });
}
