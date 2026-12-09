// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ContentHint } from '@signalapp/libsignal-client';
import type { ConversationModel } from '../../models/conversations.preload.ts';
import { getSendOptions } from '../../util/getSendOptions.preload.ts';
import { sendToGroup } from '../../util/sendToGroup.preload.ts';
import {
  isDirectConversation,
  isGroupV2,
} from '../../util/whatTypeOfConversation.dom.ts';
import type { ConversationQueueJobBundle } from '../conversationJobQueue.preload.ts';
import { getSendRecipientLists } from './getSendRecipientLists.dom.ts';
import type { SendTypesType } from '../../util/handleMessageSend.dom.ts';
import { handleMessageSend } from '../../util/handleMessageSend.dom.ts';
import type { SharedMessageOptionsType } from '../../textsecure/SendMessage.preload.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { wrapWithSyncMessageSend } from '../../util/wrapWithSyncMessageSend.preload.ts';
import {
  handleMultipleSendErrors,
  maybeExpandErrors,
} from './handleMultipleSendErrors.std.ts';
import {
  shouldSendToConversation,
  shouldSendToDirectConversation,
} from './shouldSendToConversation.dom.ts';

export type SendMessageJobOptions<Data> = Readonly<{
  sendName: string; // ex: 'sendExampleMessage'
  sendType: SendTypesType;
  isSyncOnly: (data: Data) => boolean;
  getMessageId: (data: Data) => string | null;
  getMessageOptions: (
    data: Data
  ) => Omit<SharedMessageOptionsType, 'recipients'>;
  getExpirationStartTimestamp: (data: Data) => number | null;
}>;

export function createSendMessageJob<Data>(
  options: SendMessageJobOptions<Data>
) {
  return async function sendMessage(
    conversation: ConversationModel,
    job: ConversationQueueJobBundle,
    data: Data
  ): Promise<void> {
    const {
      sendName,
      sendType,
      isSyncOnly,
      getMessageId,
      getMessageOptions,
      getExpirationStartTimestamp,
    } = options;

    const logId = `${sendName}(${conversation.idForLogging()}/${job.timestamp})`;
    const log = job.log.child(logId);

    if (!job.shouldContinue) {
      log.info('Ran out of time, cancelling send');
      return;
    }

    const {
      allRecipientServiceIds,
      recipientServiceIdsWithoutMe,
      untrustedServiceIds,
    } = getSendRecipientLists({
      log,
      conversation,
      conversationIds: isSyncOnly(data)
        ? [window.ConversationController.getOurConversationIdOrThrow()]
        : Array.from(conversation.getMemberConversationIds()),
    });

    if (untrustedServiceIds.length > 0) {
      window.reduxActions.conversations.conversationStoppedByMissingVerification(
        {
          conversationId: conversation.id,
          untrustedServiceIds,
        }
      );
      throw new Error(
        `${sendType} blocked because ${untrustedServiceIds.length} ` +
          'conversation(s) were untrusted. Failing this attempt.'
      );
    }

    const messageId = getMessageId(data);
    const messageOptions = {
      ...getMessageOptions(data),
      expireTimer: conversation.get('expireTimer'),
      expireTimerVersion: conversation.getExpireTimerVersion(),
    };
    const expirationStartTimestamp = getExpirationStartTimestamp(data);

    try {
      if (recipientServiceIdsWithoutMe.length === 0) {
        if (!window.ConversationController.doWeHaveOtherDevices()) {
          log.info('We have no other devices; not sending to ourselves');
          return;
        }

        // Only sending a sync to ourselves
        await conversation.queueJob(
          `conversationQueue/${sendName}/sync`,
          async () => {
            const ourConversation =
              window.ConversationController.getOurConversationOrThrow();
            const sendOptions = await getSendOptions(
              ourConversation.attributes,
              {
                syncMessage: true,
              }
            );

            const encodedDataMessage = await job.messaging.getDataOrEditMessage(
              {
                ...messageOptions,
                groupV2: conversation.getGroupV2Info({
                  members: recipientServiceIdsWithoutMe,
                }),
                recipients: allRecipientServiceIds,
              }
            );

            return handleMessageSend(
              job.messaging.sendSyncMessage({
                encodedDataMessage,
                timestamp: messageOptions.timestamp,
                destinationE164: conversation.get('e164'),
                destinationServiceId: conversation.getServiceId(),
                expirationStartTimestamp,
                isUpdate: false,
                options: sendOptions,
                urgent: false,
              }),
              {
                messageIds: messageId != null ? [messageId] : [],
                sendType,
              }
            );
          }
        );
      } else if (isDirectConversation(conversation.attributes)) {
        const [ok, refusal] = shouldSendToDirectConversation(conversation);
        if (!ok) {
          log.info(refusal.logLine);
          return;
        }

        const recipientServiceId = recipientServiceIdsWithoutMe.at(0);

        if (recipientServiceId == null) {
          log.info('Recipient was dropped');
          return;
        }

        await conversation.queueJob(
          `conversationQueue/${sendName}/direct`,
          async () => {
            const sendOptions = await getSendOptions(conversation.attributes);

            return wrapWithSyncMessageSend({
              conversation,
              logId,
              messageIds: messageId != null ? [messageId] : [],
              send: sender => {
                return sender.sendMessageToServiceId({
                  serviceId: recipientServiceId,
                  messageOptions,
                  groupId: undefined,
                  contentHint: ContentHint.Resendable,
                  options: sendOptions,
                  urgent: true,
                  includePniSignatureMessage: true,
                });
              },
              sendType,
              timestamp: messageOptions.timestamp,
              expirationStartTimestamp,
            });
          }
        );
      } else if (isGroupV2(conversation.attributes)) {
        if (!shouldSendToConversation(conversation, { log })) {
          return;
        }

        await conversation.queueJob(
          `conversationQueue/${sendName}/group`,
          async abortSignal => {
            const sendOptions = await getSendOptions(conversation.attributes);
            const groupV2Info = conversation.getGroupV2Info({
              members: recipientServiceIdsWithoutMe,
            });
            strictAssert(groupV2Info, 'Missing groupV2Info');

            return wrapWithSyncMessageSend({
              conversation,
              logId,
              messageIds: messageId != null ? [messageId] : [],
              send: () => {
                return sendToGroup({
                  abortSignal,
                  contentHint: ContentHint.Resendable,
                  groupSendOptions: {
                    ...messageOptions,
                    groupV2: groupV2Info,
                  },
                  messageId: messageId ?? undefined,
                  sendOptions,
                  sendTarget: conversation.toSenderKeyTarget(),
                  sendType,
                  urgent: true,
                });
              },
              sendType,
              timestamp: messageOptions.timestamp,
              expirationStartTimestamp,
            });
          }
        );
      } else {
        throw new Error('Unexpected conversation type');
      }
    } catch (error) {
      const errors = maybeExpandErrors(error);
      await handleMultipleSendErrors({
        errors,
        isFinalAttempt: job.isFinalAttempt,
        log,
        timeRemaining: job.timeRemaining,
        toThrow: error,
      });
    }
  };
}
