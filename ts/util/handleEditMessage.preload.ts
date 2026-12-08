// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AttachmentType } from '../types/Attachment.std.ts';
import type { EditAttributesType } from '../messageModifiers/Edits.preload.ts';
import type {
  EditHistoryType,
  MessageAttributesType,
} from '../model-types.std.ts';
import * as Edits from '../messageModifiers/Edits.preload.ts';
import { createLogger } from '../logging/log.std.ts';
import { getValidLinkPreviews } from './getValidLinkPreviews.node.ts';
import { ReadStatus } from '../messages/MessageReadStatus.std.ts';
import { DataWriter } from '../sql/Client.dom.ts';
import { drop } from './drop.std.ts';
import { upgradeMessageSchema } from './migrations.preload.ts';
import {
  deliveryReceiptQueue,
  deliveryReceiptBatcher,
} from './deliveryReceipt.preload.ts';
import {
  cacheAttachmentBySignature,
  getCachedAttachmentBySignature,
  isVoiceMessage,
} from './Attachment.std.ts';
import { isAciString } from './isAciString.std.ts';
import { getMessageIdForLogging } from './idForLogging.dom.ts';
import { hasErrors } from '../state/selectors/message.preload.ts';
import { isIncoming, isOutgoing, isStory } from '../messages/helpers.std.ts';
import { isDirectConversation } from './whatTypeOfConversation.dom.ts';
import { isTooOldToEditMessage } from './isTooOldToEditMessage.std.ts';
import { queueAttachmentDownloads } from './queueAttachmentDownloads.preload.ts';
import { modifyTargetMessage } from './modifyTargetMessage.preload.ts';
import { isMessageNoteToSelf } from './isMessageNoteToSelf.dom.ts';
import { MessageModel } from '../models/messages.dom.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';

const log = createLogger('handleEditMessage');

const RECURSION_LIMIT = 15;

export async function handleEditMessage(
  mainMessage: MessageAttributesType,
  editAttributes: Pick<
    EditAttributesType,
    'message' | 'conversationId' | 'fromDevice' | 'fromId'
  >,
  recursionCount = 0
): Promise<void> {
  const idLog = `handleEditMessage(edit=${
    editAttributes.message.timestamp
  },original=${getMessageIdForLogging(mainMessage)})`;

  if (recursionCount >= RECURSION_LIMIT) {
    log.warn(`${idLog}: Too much recursion`);
    return;
  }

  log.info(idLog);

  if (editAttributes.conversationId !== mainMessage.conversationId) {
    log.warn(`${idLog}: Edit is not in the same conversation as the original`);
    return;
  }

  // Use local aci for outgoing messages and sourceServiceId for incoming.
  const senderAci = isOutgoing(mainMessage)
    ? itemStorage.user.getCheckedAci()
    : mainMessage.sourceServiceId;
  if (!isAciString(senderAci)) {
    log.warn(`${idLog}: Cannot edit a message from PNI source`);
    return;
  }

  // Verify that we can safely apply an edit to this type of message
  if (isStory(mainMessage)) {
    log.warn(`${idLog}: Cannot edit a story`);
    return;
  }

  if (mainMessage.deletedForEveryone) {
    log.warn(`${idLog}: Cannot edit a DOE message`);
    return;
  }

  if (mainMessage.isViewOnce) {
    log.warn(`${idLog}: Cannot edit an isViewOnce message`);
    return;
  }

  if (mainMessage.contact && mainMessage.contact.length > 0) {
    log.warn(`${idLog}: Cannot edit a contact share`);
    return;
  }

  const hasVoiceMessage = mainMessage.attachments?.some(isVoiceMessage);
  if (hasVoiceMessage) {
    log.warn(`${idLog}: Cannot edit a voice message`);
    return;
  }

  const { serverTimestamp } = editAttributes.message;

  if (
    serverTimestamp &&
    !isMessageNoteToSelf(mainMessage) &&
    isTooOldToEditMessage(serverTimestamp, mainMessage)
  ) {
    log.warn(`${idLog}: cannot edit message older than 48h`, serverTimestamp);
    return;
  }

  const mainMessageModel = window.MessageCache.register(
    new MessageModel(mainMessage)
  );

  // Pull out the edit history from the main message. If this is the first edit
  // then the original message becomes the first item in the edit history.
  let editHistory: ReadonlyArray<EditHistoryType> = mainMessage.editHistory || [
    {
      attachments: mainMessage.attachments,
      body: mainMessage.body,
      bodyAttachment: mainMessage.bodyAttachment,
      bodyRanges: mainMessage.bodyRanges,
      preview: mainMessage.preview,
      quote: mainMessage.quote,
      sendStateByConversationId: { ...mainMessage.sendStateByConversationId },
      timestamp: mainMessage.timestamp,
      received_at: mainMessage.received_at,
      received_at_ms: mainMessage.received_at_ms,
      serverTimestamp: mainMessage.serverTimestamp,
      readStatus: mainMessage.readStatus,
      unidentifiedDeliveryReceived: mainMessage.unidentifiedDeliveryReceived,
    },
  ];

  // Race condition prevention check here. If we already have the timestamp
  // recorded as an edit we can safely drop handling this edit.
  const editedMessageExists = editHistory.some(
    edit => edit.timestamp === editAttributes.message.timestamp
  );
  if (editedMessageExists) {
    log.warn(`${idLog}: edited message is duplicate. Dropping.`);
    return;
  }

  const upgradedEditedMessageData = await upgradeMessageSchema(
    editAttributes.message
  );

  const incomingPreview = upgradedEditedMessageData.preview ?? [];
  const validatedPreview = getValidLinkPreviews(
    incomingPreview,
    upgradedEditedMessageData.body,
    { isStory: false }
  );

  if (validatedPreview.length < incomingPreview.length) {
    log.warn(
      `${idLog}: Eliminated ${
        incomingPreview.length - validatedPreview.length
      } previews with invalid urls`
    );
  }

  const previewSignatures = new Map<string, AttachmentType>();
  mainMessage.preview?.forEach(preview => {
    if (!preview.image) {
      return;
    }
    cacheAttachmentBySignature(previewSignatures, preview.image);
  });

  const nextEditedMessagePreview = validatedPreview.length
    ? validatedPreview.map(preview => {
        if (!preview.image) {
          return preview;
        }

        const existingPreviewImage = getCachedAttachmentBySignature(
          previewSignatures,
          preview.image
        );

        if (existingPreviewImage) {
          return { ...preview, image: existingPreviewImage };
        }

        log.info(`${idLog}: replaced preview`);
        return preview;
      })
    : undefined;

  const editMessageHasQuote = Boolean(upgradedEditedMessageData.quote);

  if (!editMessageHasQuote && mainMessage.quote) {
    log.info(`${idLog}: dropping quote`);
  }

  const editedMessage: EditHistoryType = {
    // attachments are copied from main message
    attachments: mainMessage.attachments,
    body: upgradedEditedMessageData.body,
    bodyAttachment: upgradedEditedMessageData.bodyAttachment,
    bodyRanges: upgradedEditedMessageData.bodyRanges,
    preview: nextEditedMessagePreview,
    // quote can be removed but not modified
    quote: editMessageHasQuote ? mainMessage.quote : undefined,
    sendStateByConversationId:
      upgradedEditedMessageData.sendStateByConversationId,
    timestamp: upgradedEditedMessageData.timestamp,
    received_at: upgradedEditedMessageData.received_at,
    received_at_ms: upgradedEditedMessageData.received_at_ms,
    serverTimestamp: upgradedEditedMessageData.serverTimestamp,
    readStatus: upgradedEditedMessageData.readStatus,
    unidentifiedDeliveryReceived:
      upgradedEditedMessageData.unidentifiedDeliveryReceived,
  };

  // The edit history works like a queue where the newest edits are at the top.
  // Here we unshift the latest edit onto the edit history.
  editHistory = [editedMessage, ...editHistory];

  // Update all the editable attributes on the main message also updating the
  // edit history.
  mainMessageModel.set({
    attachments: editedMessage.attachments,
    body: editedMessage.body,
    bodyAttachment: editedMessage.bodyAttachment,
    bodyRanges: editedMessage.bodyRanges,
    editHistory,
    editMessageTimestamp: editedMessage.timestamp,
    editMessageReceivedAt: editedMessage.received_at,
    editMessageReceivedAtMs: editedMessage.received_at_ms,
    preview: editedMessage.preview,
    quote: editedMessage.quote,
  });

  const conversation = window.ConversationController.get(
    editAttributes.conversationId
  );

  // Queue up any downloads in case they're different, update the fields if so.
  // Like new messages, only auto-download if we've accepted the conversation or
  // the message is outgoing; accepting the conversation will queue them later.
  let wasUpdated = false;
  if (conversation?.getAccepted() || isOutgoing(mainMessageModel.attributes)) {
    wasUpdated = await queueAttachmentDownloads(mainMessageModel, {
      isManualDownload: false,
    });
  }

  // If we've scheduled a bodyAttachment download, we need that edit to know about it
  if (wasUpdated && mainMessageModel.get('bodyAttachment')) {
    const existing = mainMessageModel.get('editHistory') || [];

    mainMessageModel.set({
      editHistory: existing.map(item => {
        if (item.timestamp !== editedMessage.timestamp) {
          return item;
        }

        return {
          ...item,
          attachments: mainMessageModel.get('attachments'),
          bodyAttachment: mainMessageModel.get('bodyAttachment'),
        };
      }),
    });
  }

  // Send delivery receipts, but only for non-story sealed sender messages
  // and not for messages from unaccepted conversations.
  if (
    isIncoming(upgradedEditedMessageData) &&
    upgradedEditedMessageData.unidentifiedDeliveryReceived &&
    !hasErrors(upgradedEditedMessageData) &&
    conversation?.getAccepted()
  ) {
    // Note: We both queue and batch because we want to wait until we are done
    // processing incoming messages to start sending outgoing delivery receipts.
    // The queue can be paused easily.
    drop(
      deliveryReceiptQueue.add(() => {
        deliveryReceiptBatcher.add({
          messageId: mainMessage.id,
          conversationId: editAttributes.conversationId,
          senderE164: editAttributes.message.source,
          senderAci,
          timestamp: editAttributes.message.timestamp,
          isDirectConversation: isDirectConversation(conversation.attributes),
        });
      })
    );
  }

  // For incoming edits, we mark the message as unread so that we're able to
  // send a read receipt for the message. In case we had already sent one for
  // the original message.
  const readStatus = isOutgoing(mainMessageModel.attributes)
    ? ReadStatus.Read
    : ReadStatus.Unread;

  // Save both the main message and the edited message for fast lookups
  await DataWriter.saveEditedMessage(
    mainMessageModel.attributes,
    itemStorage.user.getCheckedAci(),
    {
      conversationId: editAttributes.conversationId,
      messageId: mainMessage.id,
      readStatus,
      sentAt: upgradedEditedMessageData.timestamp,
    }
  );

  if (conversation) {
    // Clear typing indicator
    const typingToken = `${editAttributes.fromId}.${editAttributes.fromDevice}`;
    conversation.clearContactTypingTimer(typingToken);
  }

  const mainMessageConversation = window.ConversationController.get(
    mainMessageModel.get('conversationId')
  );
  if (mainMessageConversation) {
    drop(mainMessageConversation.updateLastMessage());
    // Apply any other operations, excluding edits that target this message
    await modifyTargetMessage(mainMessageModel, mainMessageConversation, {
      isFirstRun: false,
      skipEdits: true,
    });

    window.reduxActions.conversations.markOpenConversationRead(
      mainMessageConversation.id
    );
  }

  // Apply any other pending edits that target this message
  const edits = Edits.forMessage({
    ...mainMessageModel.attributes,
    sent_at: editedMessage.timestamp,
    timestamp: editedMessage.timestamp,
  });
  log.info(`${idLog}: ${edits.length} edits`);
  await Promise.all(
    edits.map(edit =>
      handleEditMessage(mainMessageModel.attributes, edit, recursionCount + 1)
    )
  );
}
