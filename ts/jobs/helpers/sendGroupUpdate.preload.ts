// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ContentHint } from '@signalapp/libsignal-client';

import { getSendOptionsForRecipients } from '../../util/getSendOptions.preload.ts';
import { isGroupV2 } from '../../util/whatTypeOfConversation.dom.ts';
import {
  handleMultipleSendErrors,
  maybeExpandErrors,
} from './handleMultipleSendErrors.std.ts';
import { wrapWithSyncMessageSend } from '../../util/wrapWithSyncMessageSend.preload.ts';
import * as Bytes from '../../Bytes.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { ourProfileKeyService } from '../../services/ourProfileKey.std.ts';

import type { ConversationModel } from '../../models/conversations.preload.ts';
import type { ServiceIdString } from '../../types/ServiceId.std.ts';
import type { GroupV2InfoType } from '../../textsecure/SendMessage.preload.ts';
import type {
  GroupUpdateJobData,
  ConversationQueueJobBundle,
} from '../conversationJobQueue.preload.ts';
import { getUntrustedConversationServiceIds } from './getUntrustedConversationServiceIds.dom.ts';
import { sendToGroup } from '../../util/sendToGroup.preload.ts';
import { getValidRecipients } from './getValidRecipients.dom.ts';
import { toAciObject } from '../../util/ServiceId.node.ts';

function areAllInGroup(
  conversation: ConversationModel,
  recipients: ReadonlyArray<ServiceIdString>
): boolean {
  const membersAndInvitees = new Set(
    conversation.getRecipients({ includePendingMembers: true })
  );
  for (const serviceId of recipients) {
    if (!membersAndInvitees.has(serviceId)) {
      return false;
    }
  }
  return true;
}

// Note: because we don't have a recipient map, if some sends fail, we will resend this
//   message to folks that got it on the first go-round. This is okay, because receivers
//   will drop this as an empty message if they already know about its revision.
export async function sendGroupUpdate(
  conversation: ConversationModel,
  {
    isFinalAttempt,
    shouldContinue,
    timeRemaining,
    timestamp,
    log,
  }: ConversationQueueJobBundle,
  data: GroupUpdateJobData
): Promise<void> {
  const logId = `sendGroupUpdate/${conversation.idForLogging()}`;

  if (!shouldContinue) {
    log.info(`${logId}: Ran out of time. Giving up on sending group update`);
    return;
  }

  if (!isGroupV2(conversation.attributes)) {
    log.error(
      `${logId}: Conversation is not GroupV2, cannot send group update!`
    );
    return;
  }

  log.info(`${logId}: starting with timestamp ${timestamp}`);

  const {
    groupChangeBase64,
    p2pGroupChangeOptions,
    recipients: jobRecipients,
    revision,
  } = data;

  const recipients = getValidRecipients(jobRecipients, { log, logId });

  const untrustedServiceIds = getUntrustedConversationServiceIds(recipients);
  if (untrustedServiceIds.length) {
    window.reduxActions.conversations.conversationStoppedByMissingVerification({
      conversationId: conversation.id,
      untrustedServiceIds,
    });
    throw new Error(
      `Group update blocked because ${untrustedServiceIds.length} conversation(s) were untrusted. Failing this attempt.`
    );
  }

  const sendOptions = await getSendOptionsForRecipients(recipients);

  const contentHint = ContentHint.Resendable;
  const sendType = 'groupChange';

  const groupChange = groupChangeBase64
    ? Bytes.fromBase64(groupChangeBase64)
    : undefined;

  // Removed members, revoked invitees and denied requesters still get the update
  let profileKey: Uint8Array<ArrayBuffer> | undefined;
  if (
    conversation.get('profileSharing') &&
    areAllInGroup(conversation, recipients)
  ) {
    profileKey = await ourProfileKeyService.get();
  }

  const groupV2Info = conversation.getGroupV2Info();
  strictAssert(groupV2Info, 'groupV2Info missing');
  const groupV2: GroupV2InfoType = {
    ...groupV2Info,
    revision,
    members: recipients,
    groupChange,
    p2pGroupChangeOptions: p2pGroupChangeOptions
      ? {
          deleteData: p2pGroupChangeOptions.deleteData
            ? {
                memberAcis: p2pGroupChangeOptions.deleteData.memberAcis.map(
                  aci => toAciObject(aci).getRawUuidBytes()
                ),
                terminate: p2pGroupChangeOptions.deleteData.terminate ?? null,
              }
            : undefined,
        }
      : undefined,
  };

  // Note: in the lonely group scenario, we 'send' to zero recipients, then
  // wrapWithSyncMessageSend sends to our other devices.
  try {
    await conversation.queueJob(
      'conversationQueue/sendGroupUpdate',
      async abortSignal =>
        wrapWithSyncMessageSend({
          conversation,
          logId,
          messageIds: [],
          send: async () =>
            sendToGroup({
              abortSignal,
              groupSendOptions: {
                groupV2,
                timestamp,
                profileKey,
              },
              contentHint,
              messageId: undefined,
              sendOptions,
              sendTarget: conversation.toSenderKeyTarget(),
              sendType,
              urgent: false,
            }),
          sendType,
          timestamp,
          expirationStartTimestamp: null,
        })
    );
  } catch (error: unknown) {
    await handleMultipleSendErrors({
      errors: maybeExpandErrors(error),
      isFinalAttempt,
      log,
      timeRemaining,
      toThrow: error,
    });
  }
}
