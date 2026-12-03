// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import lodash from 'lodash';
import type { z } from 'zod';

import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';

import { isIncomingStory, isStory } from './helpers.std.ts';
import { getAuthor } from './sources.dom.ts';
import { messageHasPaymentEvent } from './payments.std.ts';
import { getMessageIdForLogging } from '../util/idForLogging.dom.ts';
import {
  deliveryReceiptQueue,
  deliveryReceiptBatcher,
} from '../util/deliveryReceipt.preload.ts';
import { upgradeMessageSchema } from '../util/migrations.preload.ts';
import { getOwn } from '../util/getOwn.std.ts';
import {
  SendActionType,
  sendStateReducer,
  SendStatus,
} from './MessageSendState.std.ts';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import { eraseMessageContents } from '../util/cleanup.preload.ts';
import {
  isDirectConversation,
  isGroup,
  isGroupV1,
  isGroupV2,
  isMe,
} from '../util/whatTypeOfConversation.dom.ts';
import {
  getCallIdFromEra,
  updateLocalHistoryFromGroupCallUpdateMessage,
} from '../util/callDisposition.preload.ts';
import { CallMode } from '../types/CallDisposition.std.ts';
import {
  respondToGroupV2Migration,
  maybeUpdateGroup,
} from '../groups.preload.ts';
import { generateMessageId } from '../util/generateMessageId.node.ts';
import {
  hasErrors,
  isEndSession,
  isExpirationTimerUpdate,
  isGroupUpdate,
  isTapToView,
  isUnsupportedMessage,
} from '../state/selectors/message.preload.ts';
import { drop } from '../util/drop.std.ts';
import { strictAssert } from '../util/assert.std.ts';
import { isAciString } from '../util/isAciString.std.ts';
import { copyFromQuotedMessage } from './copyQuote.preload.ts';
import { findStoryMessage } from '../util/findStoryMessage.dom.ts';
import { getValidLinkPreviews } from '../util/getValidLinkPreviews.node.ts';
import { getStoryExpirationStartTimestamp } from '../util/expirationTimer.std.ts';
import { normalizeServiceId } from '../types/ServiceId.std.ts';
import { BodyRange, trimMessageWhitespace } from '../types/BodyRange.std.ts';
import { getStoryReplyContext } from '../util/getStoryReplyContext.std.ts';
import { isMessageEmpty } from '../util/isMessageEmpty.preload.ts';
import { isValidTapToView } from '../util/isValidTapToView.std.ts';
import { getNotificationTextForMessage } from '../util/getNotificationTextForMessage.preload.ts';
import {
  getMessageAuthorAci,
  getMessageAuthorText,
} from '../util/getMessageAuthorText.preload.ts';
import { GiftBadgeStates } from '../types/GiftBadgeStates.std.ts';
import { parseBoostBadgeListFromServer } from '../badges/parseBadgesFromServer.std.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import {
  modifyTargetMessage,
  ModifyTargetMessageResult,
} from '../util/modifyTargetMessage.preload.ts';
import type { saveAndNotify } from './saveAndNotify.preload.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import type { MessageModel } from '../models/messages.dom.ts';
import { safeParsePartial } from '../util/schemas.std.ts';
import { PollCreateSchema } from '../types/Polls.dom.ts';

import type { SentEventData } from '../textsecure/messageReceiverEvents.std.ts';
import type {
  ProcessedDataMessage,
  ProcessedUnidentifiedDeliveryStatus,
} from '../textsecure/Types.d.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';
import { getCachedSubscriptionConfiguration } from '../util/subscriptionConfiguration.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { canConversationBeUnarchived } from '../util/canConversationBeUnarchived.dom.ts';

const { isNumber } = lodash;

const log = createLogger('handleDataMessage');

const CURRENT_PROTOCOL_VERSION = Proto.DataMessage.ProtocolVersion.CURRENT;
const INITIAL_PROTOCOL_VERSION = Proto.DataMessage.ProtocolVersion.INITIAL;

export async function handleDataMessage(
  message: MessageModel,
  initialMessage: ProcessedDataMessage,
  confirm: () => void,
  options: { data?: SentEventData } = {},
  dependencies: {
    saveAndNotify: typeof saveAndNotify;
  }
): Promise<void> {
  const { data } = options;

  // This function is called from the background script in a few scenarios:
  //   1. on an incoming message
  //   2. on a sent message sync'd from another device
  //   3. in rare cases, an incoming message can be retried, though it will
  //      still go through one of the previous two codepaths
  const source = message.get('source');
  const sourceServiceId = message.get('sourceServiceId');
  const type = message.get('type');
  const conversationId = message.get('conversationId');

  const fromContact = getAuthor(message.attributes);
  if (fromContact) {
    fromContact.setRegistered();
  }

  // oxlint-disable-next-line typescript/no-non-null-assertion
  const conversation = window.ConversationController.get(conversationId)!;
  const idLog = `handleDataMessage/${conversation.idForLogging()} ${getMessageIdForLogging(message.attributes)}`;
  await conversation.queueJob(idLog, async () => {
    log.info(`${idLog}: starting processing in queue`);

    // First, check for duplicate messages. We dedupe by senderAci + timestamp, in the
    // same way we address messages in the Signal ecosystem.
    const existingMessage = await window.MessageCache.findBySentAt(
      message.attributes.sent_at,
      msg => msg.attributes.sourceServiceId === sourceServiceId
    );

    const isUpdate = Boolean(data && data.isRecipientUpdate);

    const isDuplicateMessage =
      existingMessage &&
      (type === 'incoming' ||
        (type === 'story' &&
          existingMessage.get('storyDistributionListId') ===
            message.attributes.storyDistributionListId));

    if (isDuplicateMessage) {
      log.warn(
        `${idLog}: Received duplicate message`,
        getMessageIdForLogging(message.attributes)
      );
      confirm();
      return;
    }

    if (type === 'outgoing') {
      if (isUpdate && existingMessage) {
        log.info(
          `${idLog}: Updating message ${getMessageIdForLogging(message.attributes)} with received transcript`
        );

        const toUpdate = window.MessageCache.register(existingMessage);

        const unidentifiedDeliveriesSet = new Set<string>(
          toUpdate.get('unidentifiedDeliveries') ?? []
        );
        const sendStateByConversationId = {
          ...toUpdate.get('sendStateByConversationId'),
        };

        const unidentifiedStatus: Array<ProcessedUnidentifiedDeliveryStatus> =
          data && Array.isArray(data.unidentifiedStatus)
            ? data.unidentifiedStatus
            : [];

        unidentifiedStatus.forEach(({ destinationServiceId, unidentified }) => {
          if (!destinationServiceId) {
            return;
          }

          const destinationConversation =
            window.ConversationController.lookupOrCreate({
              serviceId: destinationServiceId,
              reason: `handleDataMessage(${initialMessage.timestamp})`,
            });
          if (!destinationConversation) {
            return;
          }

          const updatedAt: number = data?.timestamp ?? Date.now();

          const previousSendState = getOwn(
            sendStateByConversationId,
            destinationConversation.id
          );
          sendStateByConversationId[destinationConversation.id] =
            previousSendState
              ? sendStateReducer(previousSendState, {
                  type: SendActionType.Sent,
                  updatedAt,
                })
              : {
                  status: SendStatus.Sent,
                  updatedAt,
                };

          if (unidentified) {
            unidentifiedDeliveriesSet.add(destinationServiceId);
          }
        });

        toUpdate.set({
          sendStateByConversationId,
          unidentifiedDeliveries: [...unidentifiedDeliveriesSet],
        });
        await window.MessageCache.saveMessage(toUpdate.attributes);

        confirm();
        return;
      }
      if (isUpdate) {
        log.warn(
          `${idLog}: Received update transcript, but no existing entry for message ${getMessageIdForLogging(message.attributes)}. Dropping.`
        );

        confirm();
        return;
      }
      if (existingMessage) {
        // TODO: (DESKTOP-7301): improve this check in case previous message is not yet
        // registered in memory
        log.warn(
          `${idLog}: Received duplicate transcript for message ${getMessageIdForLogging(message.attributes)}, but it was not an update transcript. Dropping.`
        );

        confirm();
        return;
      }
    }

    // GroupV2
    if (initialMessage.groupV2) {
      if (isGroupV1(conversation.attributes)) {
        // If we received a GroupV2 message in a GroupV1 group, we migrate!

        const { revision, groupChange } = initialMessage.groupV2;
        await respondToGroupV2Migration({
          conversation,
          groupChange: groupChange
            ? {
                base64: groupChange,
                isTrusted: false,
              }
            : undefined,
          newRevision: revision,
          receivedAt: message.get('received_at'),
          sentAt: message.get('sent_at'),
        });
      } else if (
        initialMessage.groupV2.masterKey &&
        initialMessage.groupV2.secretParams &&
        initialMessage.groupV2.publicParams
      ) {
        // Repair core GroupV2 data if needed
        conversation.maybeRepairGroupV2({
          masterKey: initialMessage.groupV2.masterKey,
          secretParams: initialMessage.groupV2.secretParams,
          publicParams: initialMessage.groupV2.publicParams,
        });

        const existingRevision = conversation.get('revision');
        const isFirstUpdate = !isNumber(existingRevision);

        // Standard GroupV2 modification codepath
        const isV2GroupUpdate =
          initialMessage.groupV2 &&
          isNumber(initialMessage.groupV2.revision) &&
          (isFirstUpdate || initialMessage.groupV2.revision > existingRevision);

        if (isV2GroupUpdate && initialMessage.groupV2) {
          const { revision, groupChange, deleteData } = initialMessage.groupV2;
          try {
            await maybeUpdateGroup({
              conversation,
              groupChange: groupChange
                ? {
                    base64: groupChange,
                    isTrusted: false,
                    p2pGroupChangeOptions: deleteData
                      ? {
                          deleteData,
                        }
                      : undefined,
                  }
                : undefined,
              newRevision: revision,
              receivedAt: message.get('received_at'),
              sentAt: message.get('sent_at'),
              serverGuid: message.get('serverGuid'),
            });
          } catch (error) {
            const errorText = Errors.toLogFormat(error);
            log.error(
              `${idLog}: Failed to process group update as part of message ${getMessageIdForLogging(message.attributes)}: ${errorText}`
            );
            throw error;
          }
        }
      }
    }

    const ourAci = itemStorage.user.getCheckedAci();
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const sender = window.ConversationController.lookupOrCreate({
      e164: source,
      serviceId: sourceServiceId,
      reason: 'handleDataMessage',
    })!;
    const hasGroupV2Prop = Boolean(initialMessage.groupV2);

    // Drop if from blocked user. Only GroupV2 messages should need to be dropped here.
    const isBlocked =
      (source && itemStorage.blocked.isBlocked(source)) ||
      (sourceServiceId &&
        itemStorage.blocked.isServiceIdBlocked(sourceServiceId));
    if (isBlocked) {
      log.info(
        `${idLog}: Dropping message from blocked sender. hasGroupV2Prop: ${hasGroupV2Prop}`
      );

      confirm();
      return;
    }

    const areWeMember = conversation.areWeAGroupMember();

    // Drop an incoming GroupV2 message if we or the sender are not part of the group
    //   after applying the message's associated group changes.
    if (
      (type === 'incoming' || isIncomingStory(message.attributes, ourAci)) &&
      !isDirectConversation(conversation.attributes) &&
      hasGroupV2Prop &&
      (!areWeMember ||
        (sourceServiceId && !conversation.hasMember(sourceServiceId)))
    ) {
      log.warn(
        `${idLog}: Received message destined for group, which we or the sender are not a part of. Dropping.`
      );
      confirm();
      return;
    }

    // We drop incoming messages for v1 groups we already know about, which we're not
    //   a part of, except for group updates. Because group v1 updates haven't been
    //   applied by this point.
    // Note: if we have no information about a group at all, we will accept those
    //   messages. We detect that via a missing 'members' field.
    if (
      type === 'incoming' &&
      !isDirectConversation(conversation.attributes) &&
      !hasGroupV2Prop &&
      conversation.get('members') &&
      !areWeMember
    ) {
      log.warn(
        `Received message destined for group ${conversation.idForLogging()}, which we're not a part of. Dropping.`
      );
      confirm();
      return;
    }

    if (initialMessage.groupCallUpdate) {
      await handleGroupCallUpdateMessage({
        conversation,
        sender,
        isIncoming: type === 'incoming',
        dataMessage: initialMessage,
        receivedAt: message.get('received_at'),
        receivedAtMs: message.get('received_at_ms') ?? null,
      });
      confirm();
      return;
    }

    // Drop incoming messages to announcement only groups where sender is not admin
    if (conversation.get('announcementsOnly')) {
      const senderServiceId = sender.getServiceId();
      if (!senderServiceId || !conversation.isAdmin(senderServiceId)) {
        confirm();
        return;
      }
    }

    const messageId =
      message.get('id') || generateMessageId(message.get('received_at')).id;

    // Send delivery receipts, but only for non-story sealed sender messages
    //   and not for messages from unaccepted conversations
    if (
      type === 'incoming' &&
      message.get('unidentifiedDeliveryReceived') &&
      !hasErrors(message.attributes) &&
      conversation.getAccepted()
    ) {
      // Note: We both queue and batch because we want to wait until we are done
      //   processing incoming messages to start sending outgoing delivery receipts.
      //   The queue can be paused easily.
      drop(
        deliveryReceiptQueue.add(() => {
          strictAssert(
            isAciString(sourceServiceId),
            'Incoming message must be from ACI'
          );
          deliveryReceiptBatcher.add({
            messageId,
            conversationId,
            senderE164: source,
            senderAci: sourceServiceId,
            timestamp: message.get('sent_at'),
            isDirectConversation: isDirectConversation(conversation.attributes),
          });
        })
      );
    }

    // Drop incoming messages to terminated groups
    if (conversation.get('terminated')) {
      log.warn(
        `Received message for terminated group ${conversation.idForLogging()}. Dropping.`
      );
      confirm();
      return;
    }

    const { storyContext } = initialMessage;
    let storyContextLogId = 'no storyContext';
    if (storyContext) {
      storyContextLogId =
        `storyContext(${storyContext.sentTimestamp}, ` +
        `${storyContext.authorAci})`;
    }

    let initialQuote = initialMessage.quote;
    if (initialQuote?.groupId) {
      let expectedQuoteAuthorAci: string | undefined;
      if (type === 'incoming') {
        expectedQuoteAuthorAci = ourAci;
      } else if (type === 'outgoing') {
        expectedQuoteAuthorAci = conversation.getServiceId();
      }

      if (!isDirectConversation(conversation.attributes)) {
        log.warn(`${idLog}: Dropping quote with groupId outside of 1:1`);
        initialQuote = undefined;
      } else if (
        !expectedQuoteAuthorAci ||
        initialQuote.authorAci !== expectedQuoteAuthorAci
      ) {
        log.warn(`${idLog}: Dropping quote with groupId from wrong author`);
        initialQuote = undefined;
      }
    }

    // Ensure that quote author's conversation exist
    if (initialQuote) {
      window.ConversationController.lookupOrCreate({
        serviceId: initialQuote.authorAci,
        reason: 'handleDataMessage.quote.author',
      });
    }

    const [quote, storyQuote] = await Promise.all([
      initialQuote
        ? copyFromQuotedMessage(initialQuote, conversation.id, type)
        : undefined,
      findStoryMessage({
        conversation: conversation.attributes,
        senderId: sender.id,
        storyContext,
      }),
    ]);

    if (
      storyContext &&
      !storyQuote &&
      !isDirectConversation(conversation.attributes)
    ) {
      log.warn(
        `${idLog}: Received ${storyContextLogId} message in group but no matching story. Dropping.`
      );

      confirm();
      return;
    }

    if (storyQuote) {
      const { storyDistributionListId } = storyQuote;

      if (storyDistributionListId) {
        const storyDistribution =
          await DataReader.getStoryDistributionWithMembers(
            storyDistributionListId
          );

        if (!storyDistribution) {
          log.warn(
            `${idLog}: Received ${storyContextLogId} message for story with no associated distribution list. Dropping.`
          );

          confirm();
          return;
        }

        if (!storyDistribution.allowsReplies) {
          log.warn(
            `${idLog}: Received ${storyContextLogId} message but distribution list does not allow replies. Dropping.`
          );

          confirm();
          return;
        }
      }
    }

    let validatedPollCreate: z.infer<typeof PollCreateSchema> | undefined;
    if (initialMessage.pollCreate) {
      const result = safeParsePartial(
        PollCreateSchema,
        initialMessage.pollCreate
      );
      if (!result.success) {
        log.warn(
          `${idLog}: Dropping invalid PollCreate:`,
          result.error.flatten()
        );
        confirm();
        return;
      }
      validatedPollCreate = result.data;
    }

    const withQuoteReference = {
      ...message.attributes,
      ...initialMessage,
      quote,
      storyId: storyQuote?.id,
    };

    const dataMessage = await upgradeMessageSchema(withQuoteReference);

    const isGroupStoryReply =
      isGroup(conversation.attributes) && dataMessage.storyId;

    try {
      const now = new Date().getTime();
      const incomingPreview = dataMessage.preview || [];

      const preview = getValidLinkPreviews(incomingPreview, dataMessage.body, {
        isStory: isStory(message.attributes),
      });

      if (preview.length < incomingPreview.length) {
        log.warn(
          `${getMessageIdForLogging(message.attributes)}: Eliminated ${
            incomingPreview.length - preview.length
          } previews with invalid urls`
        );
      }

      const ourPni = itemStorage.user.getOptionalPni();
      const ourServiceIds = new Set<ServiceIdString>([ourAci]);
      if (ourPni != null) {
        ourServiceIds.add(ourPni);
      }

      // oxlint-disable-next-line no-param-reassign
      message = window.MessageCache.register(message);

      message.set({
        id: messageId,
        attachments: dataMessage.attachments,
        bodyAttachment: dataMessage.bodyAttachment,
        // We don't want to trim if we'll be downloading a body attachment; we might
        // drop bodyRanges which apply to the longer text we'll get in that download.
        ...(dataMessage.bodyAttachment
          ? {
              body: dataMessage.body,
              bodyRanges: dataMessage.bodyRanges,
            }
          : trimMessageWhitespace({
              body: dataMessage.body,
              bodyRanges: dataMessage.bodyRanges,
            })),
        contact: dataMessage.contact,
        conversationId: conversation.id,
        decrypted_at: now,
        errors: [],
        flags: dataMessage.flags,
        giftBadge: initialMessage.giftBadge,
        isViewOnce: Boolean(dataMessage.isViewOnce),
        mentionsMe: (dataMessage.bodyRanges ?? []).some(bodyRange => {
          if (!BodyRange.isMention(bodyRange)) {
            return false;
          }
          return ourServiceIds.has(
            normalizeServiceId(
              bodyRange.mentionAci,
              'handleDataMessage: mentionsMe check'
            )
          );
        }),
        preview,
        requiredProtocolVersion:
          dataMessage.requiredProtocolVersion || INITIAL_PROTOCOL_VERSION,
        supportedVersionAtReceive: CURRENT_PROTOCOL_VERSION,
        payment: dataMessage.payment,
        quote: dataMessage.quote,
        schemaVersion: dataMessage.schemaVersion,
        sticker: dataMessage.sticker,
        poll: validatedPollCreate
          ? {
              question: validatedPollCreate.question,
              options: validatedPollCreate.options,
              allowMultiple: Boolean(validatedPollCreate.allowMultiple),
              votes: [],
            }
          : undefined,
        storyId: dataMessage.storyId,
        storyReplyContext: storyQuote
          ? getStoryReplyContext(storyQuote)
          : undefined,
      });

      const isSupported = !isUnsupportedMessage(message.attributes);
      if (!isSupported) {
        await eraseMessageContents(message, 'unsupported-message');
      }

      if (isSupported) {
        const attributes = {
          ...conversation.attributes,
        };

        // Drop empty messages after. This needs to happen after the initial
        // message.set call and after GroupV1 processing to make sure all possible
        // properties are set before we determine that a message is empty.
        if (isMessageEmpty(message.attributes)) {
          log.info(`${idLog}: Dropping empty message`);
          confirm();
          return;
        }

        if (isStory(message.attributes)) {
          attributes.hasPostedStory = true;
        } else {
          attributes.active_at = now;
        }

        conversation.set(attributes);

        // Sync group story reply expiration timers with the parent story's
        // expiration timer
        if (isGroupStoryReply && storyQuote) {
          message.set({
            expireTimer: storyQuote.expireTimer,
            expirationStartTimestamp: storyQuote.expirationStartTimestamp,
          });
        }

        if (dataMessage.expireTimer && !isExpirationTimerUpdate(dataMessage)) {
          message.set({ expireTimer: dataMessage.expireTimer });
          if (isStory(message.attributes)) {
            log.info(`${idLog}: Starting story expiration`);
            message.set({
              expirationStartTimestamp: getStoryExpirationStartTimestamp({
                timestamp: dataMessage.timestamp,
                serverTimestamp: dataMessage.serverTimestamp,
              }),
            });
          }
        }

        if (!hasGroupV2Prop && !isStory(message.attributes)) {
          if (isExpirationTimerUpdate(message.attributes)) {
            message.set({
              expirationTimerUpdate: {
                source,
                sourceServiceId,
                expireTimer: initialMessage.expireTimer,
              },
            });

            if (conversation.get('expireTimer') !== dataMessage.expireTimer) {
              log.info('Incoming expirationTimerUpdate changed timer', {
                id: conversation.idForLogging(),
                expireTimer: dataMessage.expireTimer || 'disabled',
                source: idLog,
              });
              conversation.set({
                expireTimer: dataMessage.expireTimer,
              });
            }
          }

          // Note: For incoming expire timer updates (not normal messages that come
          //   along with an expireTimer), the conversation will be updated by this
          //   point and these calls will return early.
          if (dataMessage.expireTimer) {
            void conversation.updateExpirationTimer(dataMessage.expireTimer, {
              source: sourceServiceId || source,
              receivedAt: message.get('received_at'),
              receivedAtMS: message.get('received_at_ms'),
              sentAt: message.get('sent_at'),
              reason: idLog,
              version: initialMessage.expireTimerVersion,
            });
          } else if (
            // We won't turn off timers for these kinds of messages:
            !isGroupUpdate(message.attributes) &&
            !isEndSession(message.attributes)
          ) {
            void conversation.updateExpirationTimer(undefined, {
              source: sourceServiceId || source,
              receivedAt: message.get('received_at'),
              receivedAtMS: message.get('received_at_ms'),
              sentAt: message.get('sent_at'),
              reason: idLog,
              version: initialMessage.expireTimerVersion,
            });
          }
        }

        if (initialMessage.profileKey && !isMe(conversation.attributes)) {
          const { profileKey } = initialMessage;
          const ourE164 = itemStorage.user.getOptionalNumber();
          if (
            (ourE164 != null && source === ourE164) ||
            sourceServiceId === itemStorage.user.getAci()
          ) {
            conversation.set({ profileSharing: true });
          } else if (isDirectConversation(conversation.attributes)) {
            drop(
              conversation.setProfileKey(profileKey, {
                reason: 'handleDataMessage',
              })
            );
          } else {
            const local = window.ConversationController.lookupOrCreate({
              e164: source,
              serviceId: sourceServiceId,
              reason: 'handleDataMessage:setProfileKey',
            });
            drop(
              local?.setProfileKey(profileKey, {
                reason: 'handleDataMessage',
              })
            );
          }
        }

        if (isTapToView(message.attributes) && type === 'outgoing') {
          await eraseMessageContents(message, 'view-once-sent');
        }

        if (
          type === 'incoming' &&
          isTapToView(message.attributes) &&
          !isValidTapToView(message.attributes)
        ) {
          log.warn(
            `${idLog}: Received tap to view message with invalid data. Erasing contents.`
          );
          message.set({
            isTapToViewInvalid: true,
          });
          await eraseMessageContents(message, 'view-once-invalid');
        }
      }

      const conversationTimestamp = conversation.get('timestamp');
      if (
        !isStory(message.attributes) &&
        !isGroupStoryReply &&
        (!conversationTimestamp ||
          message.get('sent_at') > conversationTimestamp) &&
        messageHasPaymentEvent(message.attributes)
      ) {
        conversation.set({
          lastMessage: getNotificationTextForMessage(message.attributes),
          lastMessageAuthor: getMessageAuthorText(message.attributes),
          lastMessageAuthorAci: getMessageAuthorAci(message.attributes),
          timestamp: message.get('sent_at'),
        });
      }

      // oxlint-disable-next-line no-param-reassign
      message = window.MessageCache.register(message);
      conversation.incrementMessageCount();

      if (
        type === 'outgoing' &&
        canConversationBeUnarchived(conversation.attributes)
      ) {
        conversation.setArchived(false);
      }

      await DataWriter.updateConversation(conversation.attributes);

      const giftBadge = message.get('giftBadge');
      if (giftBadge && giftBadge.state !== GiftBadgeStates.Failed) {
        const { level } = giftBadge;
        const { updatesUrl } = window.SignalContext.config;
        strictAssert(
          typeof updatesUrl === 'string',
          'getProfile: expected updatesUrl to be a defined string'
        );
        const response = await getCachedSubscriptionConfiguration();
        const boostBadgesByLevel = parseBoostBadgeListFromServer(
          response,
          updatesUrl
        );
        const badge = boostBadgesByLevel[level];
        if (!badge) {
          log.error(
            `${idLog}: gift badge with level ${level} not found on server`
          );
        } else {
          window.reduxActions.badges.updateOrCreate([badge]);
          giftBadge.id = badge.id;
        }
      }

      const result = await modifyTargetMessage(message, conversation, {
        isFirstRun: true,
        skipEdits: false,
      });
      if (result === ModifyTargetMessageResult.Deleted) {
        confirm();
        return;
      }

      log.info(`${idLog}: Batching save`);
      drop(dependencies.saveAndNotify(message, conversation, confirm));
    } catch (error) {
      const errorForLog = Errors.toLogFormat(error);
      log.error(`${idLog}: error:`, errorForLog);
      throw error;
    }
  });
}

async function handleGroupCallUpdateMessage({
  conversation,
  sender,
  isIncoming,
  dataMessage,
  receivedAt,
  receivedAtMs,
}: Readonly<{
  conversation: ConversationModel;
  sender: ConversationModel;
  isIncoming: boolean;
  dataMessage: ProcessedDataMessage;
  receivedAt: number;
  receivedAtMs: number | null;
}>): Promise<void> {
  strictAssert(dataMessage.groupCallUpdate, 'groupCallUpdate must exist');

  if (!dataMessage.groupV2 || !isGroupV2(conversation.attributes)) {
    log.warn(
      'Dropping a group call update for a conversation that is not a GV2 group'
    );
    return;
  }

  if (conversation.get('terminated')) {
    log.warn(
      `handleGroupCallUpdateMessage: Dropping group call update for terminated group ${conversation.idForLogging()}`
    );
    return;
  }

  const conversationId = conversation.id;
  const { eraId } = dataMessage.groupCallUpdate;
  const callId = eraId != null ? getCallIdFromEra(eraId) : null;
  log.info(
    'handleGroupCallUpdateMessage',
    dataMessage.timestamp,
    callId,
    conversationId
  );
  window.reduxActions.calling.peekNotConnectedGroupCall({
    callMode: CallMode.Group,
    conversationId,
    callIdAwaitingPeek: callId ?? undefined,
  });
  if (callId != null) {
    const senderServiceId = sender.getServiceId();
    const canCreate =
      isIncoming &&
      conversation.getAccepted({ ignoreEmptyConvo: true }) &&
      (!conversation.get('announcementsOnly') ||
        (senderServiceId != null && conversation.isAdmin(senderServiceId)));
    await updateLocalHistoryFromGroupCallUpdateMessage({
      conversation,
      callId,
      canCreate,
      timestamp: dataMessage.timestamp,
      receivedAtCounter: receivedAt,
      receivedAtMs,
    });
  }
}
