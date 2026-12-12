// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { z } from 'zod';

import { JobQueue } from './JobQueue.std.ts';
import { jobQueueDatabaseStore } from './JobQueueDatabaseStore.dom.ts';
import { parseUnknown } from '../util/schemas.std.ts';

import type { JOB_STATUS } from './JobQueue.std.ts';
import type { LoggerType } from '../types/Logging.std.ts';
import { commonShouldJobContinue } from './helpers/commonShouldJobContinue.preload.ts';
import { DAY } from '../util/durations/index.std.ts';
import { exponentialBackoffMaxAttempts } from '../util/exponentialBackoff.std.ts';
import { DataWriter } from '../sql/Client.dom.ts';
import { cleanupMessages } from '../util/cleanup.preload.ts';

const deleteConversationMessagesJobDataSchema = z.object({
  conversationId: z.string(),
  receivedAtUpperBound: z.number(),
  source: z.enum(['super-remove']),
});

type DeleteConversationMessagesJobData = z.infer<
  typeof deleteConversationMessagesJobDataSchema
>;

const MAX_RETRY_TIME = 30 * DAY;
const MAX_ATTEMPTS = exponentialBackoffMaxAttempts(MAX_RETRY_TIME);

class DeleteConversationMessagesJobQueue extends JobQueue<DeleteConversationMessagesJobData> {
  protected parseData(data: unknown): DeleteConversationMessagesJobData {
    return parseUnknown(deleteConversationMessagesJobDataSchema, data);
  }

  protected async run(
    {
      timestamp,
      data,
    }: Readonly<{ data: DeleteConversationMessagesJobData; timestamp: number }>,
    { attempt, log }: Readonly<{ attempt: number; log: LoggerType }>
  ): Promise<typeof JOB_STATUS.NEEDS_RETRY | undefined> {
    const timeRemaining = timestamp + MAX_RETRY_TIME - Date.now();
    const shouldContinue = await commonShouldJobContinue({
      attempt,
      log,
      timeRemaining,
      skipOnlineCheck: true,
      skipWait: false,
    });
    if (!shouldContinue) {
      return undefined;
    }

    const { conversationId, receivedAtUpperBound, source } = data;

    log.info(
      `Deleting messages in conversation ${conversationId} receivedAtUpperBound=${receivedAtUpperBound} source=${source}`
    );

    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      log.warn(`Failed to get conversation with id ${conversationId}`);
      return undefined;
    }

    if (!conversation.get('deleteData')) {
      log.info(
        'Conversation deleteData no longer set, skipping attribute clear and only deleting messages'
      );
      const logId = conversation.idForLogging();
      await conversation.queueJob(logId, async () => {
        log.info(
          `Conversation ${conversationId} removeMessagesInConversation starting...`
        );

        await DataWriter.removeMessagesInConversation(conversation.id, {
          cleanupMessages,
          logId,
          receivedAt: receivedAtUpperBound,
        });
      });

      return undefined;
    }

    await conversation.destroyMessages({
      source,
      receivedAt: receivedAtUpperBound,
    });

    return undefined;
  }
}

export const deleteConversationMessagesJobQueue =
  new DeleteConversationMessagesJobQueue({
    store: jobQueueDatabaseStore,
    queueType: 'delete conversation messages',
    maxAttempts: MAX_ATTEMPTS,
  });
