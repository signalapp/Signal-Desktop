// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from '../logging/log.std.ts';
import { DataReader } from '../sql/Client.dom.ts';
import { ToastType } from '../types/Toast.std.ts';
import {
  deleteScheduledMessage,
  getScheduledMessagesDueBefore,
  getSoonestScheduledSendAt,
  sendScheduledMessageNow,
  type ScheduledMessageInfo,
} from './scheduledMessages.preload.ts';

const log = createLogger('ScheduledMessagesManager');

// We arm a timer for the soonest scheduled send, but never sleep longer than
// this so we still notice changes we weren't notified about (clock changes,
// messages created by another window, etc.).
const MAX_DELAY = 5 * 60 * 1000;
const MIN_DELAY = 1000;

// Failed sends are retried with exponential backoff. Without this, a message
// that keeps failing would be retried every second.
const RETRY_BASE_DELAY = 5 * 1000;
const RETRY_MAX_DELAY = 5 * 60 * 1000;

type FailureStateType = Readonly<{
  attempts: number;
  nextAttemptAt: number;
  // The scheduled time the message had when it failed. If it is rescheduled,
  // we should retry it at the new time instead of waiting out the backoff.
  scheduledSendAt: number;
}>;

type ListenerType = () => void;

export type ScheduledMessagesManagerDeps = Readonly<{
  now: () => number;
  getScheduledMessagesDueBefore: (
    timestamp: number
  ) => Promise<ReadonlyArray<ScheduledMessageInfo>>;
  getSoonestScheduledSendAt: (
    excludeIds?: ReadonlyArray<string>
  ) => Promise<number | undefined>;
  deleteScheduledMessage: (messageId: string) => Promise<boolean>;
  sendScheduledMessageNow: (messageId: string) => Promise<boolean>;
  conversationExists: (conversationId: string) => Promise<boolean>;
}>;

const defaultDeps: ScheduledMessagesManagerDeps = {
  now: () => Date.now(),
  getScheduledMessagesDueBefore,
  getSoonestScheduledSendAt,
  deleteScheduledMessage,
  sendScheduledMessageNow,
  conversationExists: async conversationId =>
    (await DataReader.getConversationById(conversationId)) != null,
};

export type ScheduledMessagesManagerType = Readonly<{
  start: () => Promise<void>;
  stop: () => Promise<void>;
  notify: () => void;
  sendOnStartup: () => Promise<void>;
  subscribe: (listener: ListenerType) => () => void;
  clearFailure: (messageId: string) => void;
}>;

/**
 * Creates an isolated scheduled-messages manager. Production uses the default
 * singleton below; tests can inject fakes without stubbing ES module exports.
 */
export function createScheduledMessagesManager(
  overrides: Partial<ScheduledMessagesManagerDeps> = {}
): ScheduledMessagesManagerType {
  const deps: ScheduledMessagesManagerDeps = {
    ...defaultDeps,
    ...overrides,
  };

  let timerId: NodeJS.Timeout | null = null;
  let started = false;
  let isProcessing = false;
  // The in-flight timer processing, so shutdown can wait for it.
  let processingPromise: Promise<void> | null = null;
  // The startup pass, so shutdown can wait for it too.
  let startupPromise: Promise<void> | null = null;
  // Bumped on every (re)schedule so a stale in-flight lookup can't arm a timer
  // that a newer schedule request has already superseded.
  let scheduleGeneration = 0;

  // messageId -> retry state for messages that failed to send.
  const failureState = new Map<string, FailureStateType>();
  const listeners = new Set<ListenerType>();

  function emitScheduledMessagesChanged(): void {
    for (const listener of listeners) {
      try {
        listener();
      } catch (error) {
        log.error('Error in scheduled messages listener:', error);
      }
    }
  }

  function subscribe(listener: ListenerType): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function showToasts({
    sentCount,
    canceledCount,
  }: {
    sentCount: number;
    canceledCount: number;
  }): void {
    if (sentCount > 0) {
      window.reduxActions.toast.showToast({
        toastType: ToastType.ScheduledMessagesSent,
        parameters: { count: sentCount },
      });
    }

    if (canceledCount > 0) {
      window.reduxActions.toast.showToast({
        toastType: ToastType.ScheduledMessagesCanceled,
        parameters: { count: canceledCount },
      });
    }
  }

  function getSoonestRetryAt(): number | undefined {
    let soonest: number | undefined;
    for (const { nextAttemptAt } of failureState.values()) {
      if (soonest == null || nextAttemptAt < soonest) {
        soonest = nextAttemptAt;
      }
    }
    return soonest;
  }

  async function scheduleNextCheck(): Promise<void> {
    if (!started) {
      return;
    }

    const generation = scheduleGeneration + 1;
    scheduleGeneration = generation;

    if (timerId != null) {
      clearTimeout(timerId);
      timerId = null;
    }

    let delay = MAX_DELAY;
    try {
      // Exclude messages that are waiting for a retry; otherwise their (past)
      // scheduled time would make us wake up every second and would mask the
      // next message that is actually ready.
      const soonest = await deps.getSoonestScheduledSendAt([
        ...failureState.keys(),
      ]);
      const soonestRetry = getSoonestRetryAt();
      const candidates = [soonest, soonestRetry].filter(
        (value): value is number => value != null
      );

      if (candidates.length > 0) {
        const soonestCandidate = Math.min(...candidates);
        delay = Math.min(
          Math.max(soonestCandidate - deps.now(), MIN_DELAY),
          MAX_DELAY
        );
      }
    } catch (error) {
      log.error('Error looking up the next scheduled message:', error);
    }

    // We may have been stopped, or superseded by a newer schedule request,
    // while awaiting the database.
    if (!started || generation !== scheduleGeneration) {
      return;
    }

    timerId = setTimeout(() => {
      timerId = null;
      processingPromise = (async () => {
        try {
          await onTimer();
        } finally {
          processingPromise = null;
        }
      })();
      void processingPromise;
    }, delay);
  }

  async function onTimer(): Promise<void> {
    if (!started || isProcessing) {
      return;
    }

    isProcessing = true;
    try {
      const { sentCount, canceledCount } = await processDueScheduledMessages();
      showToasts({ sentCount, canceledCount });
    } catch (error) {
      log.error('Error in scheduled messages timer:', error);
    } finally {
      isProcessing = false;
      await scheduleNextCheck();
    }
  }

  function getRetryDelay(attempts: number): number {
    return Math.min(
      RETRY_BASE_DELAY * 2 ** Math.min(attempts - 1, 16),
      RETRY_MAX_DELAY
    );
  }

  async function processDueScheduledMessages(): Promise<{
    sentCount: number;
    canceledCount: number;
  }> {
    const now = deps.now();
    const dueMessages = await deps.getScheduledMessagesDueBefore(now);

    if (dueMessages.length === 0) {
      // Drop retry state for messages that no longer exist.
      failureState.clear();
      return { sentCount: 0, canceledCount: 0 };
    }

    const dueMessageIds = new Set(
      dueMessages.map(info => info.messageAttributes.id)
    );
    for (const messageId of failureState.keys()) {
      if (!dueMessageIds.has(messageId)) {
        failureState.delete(messageId);
      }
    }

    // Messages that recently failed are retried later rather than right away.
    // A message that was rescheduled since it failed should be retried at its
    // new time instead of waiting out the old backoff.
    const readyMessages = dueMessages.filter(info => {
      const failure = failureState.get(info.messageAttributes.id);
      return (
        failure == null ||
        failure.nextAttemptAt <= now ||
        failure.scheduledSendAt !== info.scheduledSendAt
      );
    });

    if (readyMessages.length === 0) {
      return { sentCount: 0, canceledCount: 0 };
    }

    log.info(`Found ${readyMessages.length} scheduled message(s) due`);

    let sentCount = 0;
    let canceledCount = 0;

    for (const scheduledInfo of readyMessages) {
      // oxlint-disable-next-line no-await-in-loop
      const result = await processScheduledMessage(scheduledInfo);
      if (result === 'sent') {
        sentCount += 1;
      } else if (result === 'canceled') {
        canceledCount += 1;
      }
    }

    if (sentCount > 0 || canceledCount > 0) {
      emitScheduledMessagesChanged();
    }

    return { sentCount, canceledCount };
  }

  type ProcessResultType = 'sent' | 'canceled' | 'failed' | 'skipped';

  async function processScheduledMessage(
    scheduledInfo: ScheduledMessageInfo
  ): Promise<ProcessResultType> {
    const { messageAttributes } = scheduledInfo;
    const { id: messageId, conversationId } = messageAttributes;

    try {
      const conversation = window.ConversationController.get(conversationId);

      if (!conversation) {
        // The conversation model may not be in memory yet (for example if
        // conversation loading failed partway). Only delete the message if the
        // conversation is actually gone from the database; otherwise retry.
        if (!(await deps.conversationExists(conversationId))) {
          log.warn(
            `Deleting scheduled message ${messageId}: conversation ${conversationId} not found`
          );
          failureState.delete(messageId);
          const deleted = await deps.deleteScheduledMessage(messageId);
          return deleted ? 'canceled' : 'skipped';
        }

        throw new Error(
          `Conversation ${conversationId} is not loaded; will retry`
        );
      }

      if (conversation.isBlocked()) {
        log.warn(
          `Deleting scheduled message ${messageId}: conversation ${conversationId} is blocked`
        );
        failureState.delete(messageId);
        const deleted = await deps.deleteScheduledMessage(messageId);
        return deleted ? 'canceled' : 'skipped';
      }

      if (conversation.get('left')) {
        log.warn(
          `Deleting scheduled message ${messageId}: we left group ${conversationId}`
        );
        failureState.delete(messageId);
        const deleted = await deps.deleteScheduledMessage(messageId);
        return deleted ? 'canceled' : 'skipped';
      }

      log.info(`Sending scheduled message ${messageId}`);
      const didSend = await deps.sendScheduledMessageNow(messageId);

      if (didSend) {
        failureState.delete(messageId);
        return 'sent';
      }

      // Not sent, but also not an error: another path already handled it.
      failureState.delete(messageId);
      return 'skipped';
    } catch (error) {
      const previous = failureState.get(messageId);
      const attempts = (previous?.attempts ?? 0) + 1;
      const nextAttemptAt = deps.now() + getRetryDelay(attempts);
      failureState.set(messageId, {
        attempts,
        nextAttemptAt,
        scheduledSendAt: scheduledInfo.scheduledSendAt,
      });

      log.error(
        `Failed to send scheduled message ${messageId} ` +
          `(attempt ${attempts}, retrying at ${new Date(nextAttemptAt).toISOString()}):`,
        error
      );
      return 'failed';
    }
  }

  async function sendOnStartup(): Promise<void> {
    try {
      const { sentCount, canceledCount } = await processDueScheduledMessages();
      showToasts({ sentCount, canceledCount });
    } catch (error) {
      log.error('Error in sendScheduledMessageOnStartup:', error);
    }
  }

  async function start(): Promise<void> {
    if (started) {
      log.warn('Scheduled messages manager already running');
      return;
    }

    started = true;
    log.info('Starting scheduled messages manager');

    // Send anything that came due while the app was closed before arming the
    // timer, so due messages aren't dispatched twice. Track it so shutdown can
    // wait for it.
    startupPromise = sendOnStartup();
    try {
      await startupPromise;
    } finally {
      startupPromise = null;
    }
    await scheduleNextCheck();
  }

  async function stop(): Promise<void> {
    started = false;
    failureState.clear();
    if (timerId != null) {
      log.info('Stopping scheduled messages manager');
      clearTimeout(timerId);
      timerId = null;
    }

    // Let an in-flight send finish rather than leaving a claimed message with no
    // job (the claim and job insert are atomic, but the pre-send work isn't).
    const inFlight = processingPromise;
    processingPromise = null;
    const startup = startupPromise;
    startupPromise = null;
    await Promise.all([
      inFlight?.catch(() => undefined),
      startup?.catch(() => undefined),
    ]);
  }

  function clearFailure(messageId: string): void {
    failureState.delete(messageId);
  }

  function notify(): void {
    emitScheduledMessagesChanged();

    if (!started) {
      return;
    }
    void scheduleNextCheck();
  }

  return {
    start,
    stop,
    notify,
    sendOnStartup,
    subscribe,
    clearFailure,
  };
}

const defaultManager = createScheduledMessagesManager();

/**
 * Notifies subscribers (e.g. the scheduled messages panel and the conversation
 * header banner) that the set of scheduled messages may have changed.
 */
export function subscribeToScheduledMessages(
  listener: ListenerType
): () => void {
  return defaultManager.subscribe(listener);
}

export async function startScheduledMessagesManager(): Promise<void> {
  return defaultManager.start();
}

export async function stopScheduledMessagesManager(): Promise<void> {
  return defaultManager.stop();
}

/**
 * Re-arm the timer. Call this whenever scheduled messages are created,
 * rescheduled, or deleted so a sooner message isn't missed.
 */
export function notifyScheduledMessagesChanged(): void {
  defaultManager.notify();
}

/**
 * Drops any retry backoff for a message that was rescheduled, so it is sent at
 * its new time rather than after the old backoff expires.
 */
export function clearScheduledMessageFailure(messageId: string): void {
  defaultManager.clearFailure(messageId);
}
