// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import pMap from 'p-map';
import type { ReadonlyDeep } from 'type-fest';
import { v4 as generateUuid } from 'uuid';

import {
  conversationJobQueue,
  conversationQueueJobEnum,
} from '../jobs/conversationJobQueue.preload.ts';
import { createLogger } from '../logging/log.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import { MessageModel } from '../models/messages.dom.ts';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import type {
  AttachmentDraftType,
  AttachmentType,
  ScreenshotType,
} from '../types/Attachment.std.ts';
import type { DraftBodyRanges } from '../types/BodyRange.std.ts';
import { cleanupMessages } from '../util/cleanup.preload.ts';
import { drop } from '../util/drop.std.ts';
import { formatJobForInsert } from '../jobs/formatJobForInsert.std.ts';
import { DurationInSeconds } from '../util/durations/duration-in-seconds.std.ts';
import { incrementMessageCounter } from '../util/incrementMessageCounter.dom.ts';
import {
  deleteDraftFile,
  readAttachmentData,
  writeNewDraftData,
} from '../util/migrations.preload.ts';

const log = createLogger('ScheduledMessages');

export type ScheduledMessageInfo = {
  conversationId: string;
  scheduledSendAt: number;
  messageAttributes: ReadonlyDeep<MessageAttributesType>;
};

/**
 * Thrown inside `conversationJobQueue.add` when the message stopped being
 * scheduled between our read and the atomic claim (someone else sent it, or it
 * was deleted). Used to abort the insert so the job is not enqueued.
 */
class ScheduledMessageNoLongerScheduledError extends Error {
  constructor() {
    super('Scheduled message is no longer scheduled');
    this.name = 'ScheduledMessageNoLongerScheduledError';
  }
}

async function getScheduledMessagesForConversation(
  conversationId: string
): Promise<ReadonlyArray<ScheduledMessageInfo>> {
  const messages =
    await DataReader.getScheduledMessagesForConversation(conversationId);

  return messages.flatMap(message => {
    const { scheduledSendAt } = message;
    if (scheduledSendAt == null) {
      return [];
    }
    return [
      {
        conversationId: message.conversationId,
        scheduledSendAt,
        messageAttributes: message,
      },
    ];
  });
}

async function getScheduledMessageCountForConversation(
  conversationId: string
): Promise<number> {
  return DataReader.getScheduledMessageCountForConversation(conversationId);
}

async function getScheduledMessagesDueBefore(
  timestamp: number
): Promise<ReadonlyArray<ScheduledMessageInfo>> {
  const messages = await DataReader.getScheduledMessagesDueBefore(timestamp);

  return messages.flatMap(message => {
    const { scheduledSendAt } = message;
    if (scheduledSendAt == null) {
      return [];
    }
    return [
      {
        conversationId: message.conversationId,
        scheduledSendAt,
        messageAttributes: message,
      },
    ];
  });
}

async function getSoonestScheduledSendAt(
  excludeIds: ReadonlyArray<string> = []
): Promise<number | undefined> {
  return DataReader.getSoonestScheduledSendAt(excludeIds);
}

async function updateScheduledSendTime(
  messageId: string,
  scheduledSendAt: number | null
): Promise<boolean> {
  if (scheduledSendAt != null && scheduledSendAt <= Date.now()) {
    log.warn(
      `Refusing to reschedule message ${messageId} into the past (${scheduledSendAt})`
    );
    return false;
  }

  // This is a compare-and-swap: it only succeeds while the message is still
  // scheduled, so a stale UI can't reschedule (and re-send) a sent message.
  const updated = await DataWriter.updateScheduledSendAt(
    messageId,
    scheduledSendAt
  );
  if (!updated) {
    log.warn(`Message ${messageId} is no longer scheduled; not rescheduling`);
    return false;
  }

  // Keep the in-memory model in sync so a later save doesn't resurrect the old
  // value. The database already has the new value, so no save is needed.
  const model = window.MessageCache.getById(messageId);
  if (model) {
    model.set({ scheduledSendAt: scheduledSendAt ?? undefined });
  }

  return true;
}

/**
 * Sends a scheduled message immediately. Returns whether the message was
 * actually claimed and queued (it may have already been sent by another path).
 */
async function sendScheduledMessageNow(
  messageId: string,
  // `received_at` is an ordering counter, not a timestamp. Tests override it so
  // they don't depend on the in-memory counter being initialized.
  receivedAtOverride?: number
): Promise<boolean> {
  const message = await DataReader.getMessageById(messageId);
  if (!message) {
    log.warn(`Message ${messageId} not found when sending now`);
    return false;
  }

  if (message.scheduledSendAt == null) {
    log.warn(`Message ${messageId} is not scheduled; not sending`);
    return false;
  }

  const conversation = window.ConversationController.get(
    message.conversationId
  );
  if (!conversation) {
    log.warn(
      `Conversation ${message.conversationId} not found when sending scheduled message ${messageId}`
    );
    return false;
  }

  if (conversation.isBlocked()) {
    log.warn(
      `Conversation ${conversation.idForLogging()} is blocked; not sending scheduled message ${messageId}`
    );
    return false;
  }

  if (conversation.get('left')) {
    log.warn(
      `We left group ${conversation.idForLogging()}; not sending scheduled message ${messageId}`
    );
    return false;
  }

  // The message was stored with the timestamp it was *scheduled* at; now that
  // we're actually sending it, re-stamp it with the current time. `received_at`
  // is a separate ordering counter (not a timestamp), so take a fresh value to
  // place the message at the end of the timeline.
  const now = Date.now();
  const receivedAt = receivedAtOverride ?? incrementMessageCounter();

  const sentAttributes = {
    scheduledSendAt: undefined,
    timestamp: now,
    sent_at: now,
    received_at: receivedAt,
    received_at_ms: now,
  };

  let model: MessageModel | undefined;

  // Claiming the message (clearing `scheduledSendAt`) and inserting the job
  // happen in a single transaction. This prevents both duplicate sends and
  // messages that are stuck with no scheduled time and no job to send them.
  //
  // The in-memory model and the deferred side effects are updated *inside* the
  // insert callback, before the job can start running. Otherwise the send job
  // could read the cached model (still carrying the scheduling timestamp) or
  // send without profile sharing enabled.
  try {
    await conversationJobQueue.add(
      {
        type: conversationQueueJobEnum.enum.NormalMessage,
        conversationId: conversation.id,
        messageId: message.id,
        revision: conversation.get('revision'),
      },
      async jobToInsert => {
        // `jobToInsert` is a `Job` instance carrying its completion promise,
        // which can't cross IPC. Strip it down to a plain `StoredJob`, like
        // `saveMessage` does.
        const claimed = await DataWriter.claimScheduledMessageForSend(
          message.id,
          now,
          receivedAt,
          formatJobForInsert(jobToInsert)
        );
        if (!claimed) {
          // Aborting here also prevents the queue from enqueueing the job.
          throw new ScheduledMessageNoLongerScheduledError();
        }

        // Keep the in-memory model in sync with the claim so the send job's
        // reads/saves don't use the old timestamp or write `scheduledSendAt`
        // back to the database.
        model =
          window.MessageCache.getById(messageId) ??
          window.MessageCache.register(
            new MessageModel({ ...message, ...sentAttributes })
          );
        model.set(sentAttributes);

        // Apply the side effects (profile sharing, unarchive, ...) that were
        // deferred when the message was scheduled. The send job checks
        // `profileSharing` when it runs, so this must happen before enqueueing.
        conversation.beforeScheduledMessageSend(now);
      }
    );
  } catch (error) {
    if (error instanceof ScheduledMessageNoLongerScheduledError) {
      log.warn(
        `Scheduled message ${messageId} was already sent or deleted; not sending`
      );
      return false;
    }
    throw error;
  }

  // The message is claimed and the job is queued at this point; failures below
  // must not make the caller think the send failed (it would be sent anyway).
  try {
    await conversation.restoreContact();

    // Scheduled messages are excluded from the timeline until they are sent, so
    // add it now.
    if (model) {
      await conversation.addSingleMessage(model.attributes, {
        isJustSent: true,
      });
    }
  } catch (error) {
    log.error(
      `Scheduled message ${messageId} was queued, but post-send updates failed:`,
      error
    );
  }

  return true;
}

async function updateScheduledMessageBody(
  messageId: string,
  body: string
): Promise<boolean> {
  const updated = await DataWriter.updateScheduledMessageBody(messageId, body);
  if (!updated) {
    log.warn(`Message ${messageId} is no longer scheduled; not editing`);
    return false;
  }

  // Body ranges (mentions/formatting) were dropped by the update, so reflect
  // that in the in-memory model too.
  const model = window.MessageCache.getById(messageId);
  if (model) {
    model.set({ body, bodyRanges: [] });
  }

  return true;
}

async function deleteScheduledMessage(messageId: string): Promise<boolean> {
  const message = await DataReader.getMessageById(messageId);
  if (!message) {
    log.warn(`Message ${messageId} not found when deleting`);
    return false;
  }

  if (message.scheduledSendAt == null) {
    log.warn(`Message ${messageId} is no longer scheduled; not deleting`);
    return false;
  }

  // Compare-and-delete in SQL so a message that was claimed for sending
  // between the read above and this call is left for the send job.
  const deleted = await DataWriter.deleteScheduledMessage(message.id);
  if (!deleted) {
    log.warn(`Message ${messageId} is no longer scheduled; not deleting`);
    return false;
  }

  // The row is gone; clean up the on-disk attachments from the copy we read.
  await cleanupMessages([message], { fromSync: false });

  // Drop any in-memory model so a later save can't resurrect the deleted row.
  window.MessageCache.unregister(message.id);

  return true;
}

async function copyAttachmentToDraft(
  attachment: AttachmentType | ScreenshotType
): Promise<
  | {
      path?: string;
      size?: number;
      localKey?: string;
      version?: 2;
    }
  | undefined
> {
  if (!attachment.path) {
    return undefined;
  }

  // Draft attachment files are encrypted the same way as regular attachments;
  // cloning the file keeps the same key and avoids loading it into memory.
  if (
    attachment.version === 2 &&
    attachment.localKey != null &&
    attachment.size != null
  ) {
    try {
      const path = await window.IPC.copyAttachment({
        path: attachment.path,
        from: 'attachment',
        to: 'draft',
      });
      return {
        path,
        size: attachment.size,
        localKey: attachment.localKey,
        version: 2,
      };
    } catch (error) {
      log.error('Failed to copy scheduled attachment back into drafts:', error);
      return undefined;
    }
  }

  // Fallback for legacy (v1) or incomplete attachments.
  try {
    const data = await readAttachmentData(attachment);
    const written = await writeNewDraftData(data);
    return {
      path: written.path,
      size: written.size,
      localKey: written.localKey,
      version: written.version,
    };
  } catch (error) {
    log.error('Failed to copy scheduled attachment back into drafts:', error);
    return undefined;
  }
}

/**
 * Converts a message's attachments into draft attachments (copying the files
 * back into the drafts directory) so an unsent scheduled message can be
 * returned to the composer.
 */
async function toDraftAttachments(
  attachments: ReadonlyArray<AttachmentType> | undefined
): Promise<ReadonlyArray<AttachmentDraftType>> {
  if (!attachments || attachments.length === 0) {
    return [];
  }

  const drafts: ReadonlyArray<AttachmentDraftType | undefined> = await pMap(
    attachments,
    async attachment => {
      const copied = await copyAttachmentToDraft(attachment);
      if (!copied?.path) {
        return undefined;
      }

      let screenshot: ScreenshotType | undefined;
      if (attachment.screenshot) {
        const copiedScreenshot = await copyAttachmentToDraft(
          attachment.screenshot
        );
        if (!copiedScreenshot?.path) {
          // Don't leave the main attachment copy behind if we can't restore
          // the full attachment.
          await deleteDraftFile(copied.path).catch(error => {
            log.error('Failed to delete partial draft attachment:', error);
          });
          return undefined;
        }
        screenshot = {
          ...attachment.screenshot,
          ...copiedScreenshot,
        };
      }

      return {
        clientUuid: generateUuid(),
        contentType: attachment.contentType,
        fileName: attachment.fileName,
        path: copied.path,
        size: copied.size ?? attachment.size,
        width: attachment.width,
        height: attachment.height,
        blurHash: attachment.blurHash,
        flags: attachment.flags,
        version: 2,
        localKey: copied.localKey,
        audioWaveform: attachment.audioWaveform,
        duration:
          attachment.duration == null
            ? undefined
            : DurationInSeconds.fromSeconds(attachment.duration),
        screenshot,
        pending: false,
      } satisfies AttachmentDraftType;
    },
    { concurrency: 2 }
  );

  const completeDrafts = drafts.filter(
    (draft): draft is AttachmentDraftType => draft != null
  );
  if (completeDrafts.length !== attachments.length) {
    // All-or-nothing: don't delete the scheduled message if we can't restore
    // every attachment, otherwise content is silently lost.
    dropDraftFiles(completeDrafts);
    throw new Error(
      `Failed to restore ${attachments.length - completeDrafts.length} scheduled attachment(s)`
    );
  }

  return completeDrafts;
}

/**
 * Cancels a scheduled message (used by the toast's "Undo") and puts its content
 * back into the composer instead of discarding it.
 */
async function unscheduleScheduledMessage(messageId: string): Promise<boolean> {
  const message = await DataReader.getMessageById(messageId);
  if (!message) {
    log.warn(`Message ${messageId} not found when unscheduling`);
    return false;
  }

  if (message.scheduledSendAt == null) {
    log.warn(`Message ${messageId} is no longer scheduled; not unscheduling`);
    return false;
  }

  const conversation = window.ConversationController.get(
    message.conversationId
  );

  // Don't clobber a draft (text or attachments) the user started after
  // scheduling. Leave the message scheduled rather than deleting it and
  // silently discarding its content.
  if (conversation) {
    const existingDraft = conversation.get('draft') ?? '';
    const existingAttachments = conversation.get('draftAttachments') ?? [];
    if (existingDraft.length > 0 || existingAttachments.length > 0) {
      log.warn(
        `unscheduleScheduledMessage: conversation ${conversation.idForLogging()} ` +
          'already has a draft; not restoring the scheduled message'
      );
      return false;
    }
  }

  // Copy the attachment files back into the drafts directory *before* deleting
  // the message, which removes the message's attachment files. If any copy
  // fails, keep the scheduled message rather than losing content.
  let draftAttachments: ReadonlyArray<AttachmentDraftType>;
  try {
    draftAttachments = await toDraftAttachments(message.attachments);
  } catch (error) {
    log.error('Failed to copy scheduled attachments back into drafts:', error);
    return false;
  }

  const deleted = await deleteScheduledMessage(messageId);
  if (!deleted) {
    // It was sent/deleted in the meantime; don't restore a draft for it.
    dropDraftFiles(draftAttachments);
    return false;
  }

  if (!conversation) {
    dropDraftFiles(draftAttachments);
    return false;
  }

  // `restoreDraft` handles its own persistence errors, so this can safely be
  // fire-and-forget. The scheduled message is already deleted, so there is
  // nothing to roll back if the draft can't be shown.
  void window.reduxActions.composer.restoreDraft(conversation.id, {
    messageText: message.body ?? '',
    bodyRanges: (message.bodyRanges ?? []) as DraftBodyRanges,
    attachments: draftAttachments,
    isViewOnce: message.isViewOnce,
    quotedMessageId: message.quote?.messageId,
  });

  return true;
}

async function deleteDraftFileWithLogging(
  path: string,
  description: string
): Promise<void> {
  try {
    await deleteDraftFile(path);
  } catch (error) {
    log.error(`Failed to delete restored draft ${description}:`, error);
  }
}

function dropDraftFiles(attachments: ReadonlyArray<AttachmentDraftType>): void {
  for (const attachment of attachments) {
    if (attachment.pending) {
      continue;
    }

    drop(deleteDraftFileWithLogging(attachment.path, 'file'));

    const screenshotPath = attachment.screenshot?.path;
    if (screenshotPath) {
      drop(deleteDraftFileWithLogging(screenshotPath, 'screenshot'));
    }
  }
}

export {
  deleteScheduledMessage,
  getScheduledMessageCountForConversation,
  getScheduledMessagesDueBefore,
  getScheduledMessagesForConversation,
  getSoonestScheduledSendAt,
  sendScheduledMessageNow,
  unscheduleScheduledMessage,
  updateScheduledMessageBody,
  updateScheduledSendTime,
};
