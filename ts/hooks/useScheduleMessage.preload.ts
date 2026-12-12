// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useRef } from 'react';

import { createLogger } from '../logging/log.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import { notifyScheduledMessagesChanged } from '../services/scheduledMessagesManager.preload.ts';
import {
  getComposerStateForConversation,
  useComposerActions,
} from '../state/ducks/composer.preload.ts';
import { useGlobalModalActions } from '../state/ducks/globalModals.preload.ts';
import { useToastActions } from '../state/ducks/toast.dom.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { ToastType } from '../types/Toast.std.ts';

const log = createLogger('useScheduleMessage');

export type UseScheduleMessageType = Readonly<{
  handleSchedule: (conversationId: string, timestamp: number) => Promise<void>;
}>;

export function useScheduleMessage(): UseScheduleMessageType {
  const { sendMultiMediaMessage } = useComposerActions();
  const { showToast } = useToastActions();
  const { showScheduledMessagesEducation, hideScheduleMessageModal } =
    useGlobalModalActions();
  // A double-click on the schedule button shouldn't create two messages.
  const isSchedulingRef = useRef(false);

  const handleSchedule = useCallback(
    async (conversationId: string, timestamp: number) => {
      if (isSchedulingRef.current) {
        return;
      }
      isSchedulingRef.current = true;

      const scheduleMessage = async (): Promise<void> => {
        const conversation = window.ConversationController.get(conversationId);
        if (!conversation) {
          hideScheduleMessageModal();
          return;
        }

        const { draft, draftAttachments, draftBodyRanges } =
          conversation.attributes;

        // The composer's live view-once toggle is not part of the draft, so read
        // it from the composer state; otherwise a view-once draft would silently
        // be scheduled as a normal message.
        const { isViewOnce } = getComposerStateForConversation(
          window.reduxStore.getState().composer,
          conversationId
        );

        // `sendMultiMediaMessage` returns the persisted message (or undefined if
        // the pre-send checks declined to send), so we don't have to guess its
        // id.
        let scheduledMessage: MessageAttributesType | undefined;
        try {
          scheduledMessage = await sendMultiMediaMessage(conversationId, {
            message: draft ?? undefined,
            draftAttachments,
            bodyRanges: draftBodyRanges,
            isViewOnce,
            scheduledSendAt: timestamp,
          });
        } catch (error) {
          // Keep the failure from becoming an unhandled rejection; the draft is
          // still intact, so the user can try again.
          log.error('Failed to schedule message:', error);
          hideScheduleMessageModal();
          return;
        }

        // Close the modal first so the first-time education dialog can render.
        hideScheduleMessageModal();

        if (!scheduledMessage) {
          return;
        }

        // A sooner message may now be the next one due.
        notifyScheduledMessagesChanged();

        const hasSeenEducation = itemStorage.get(
          'hasSeenScheduledMessagesEducation',
          false
        );

        if (!hasSeenEducation) {
          // Persist the flag before showing the dialog so a failure can't cause
          // it to be shown repeatedly. Don't let a storage failure skip the
          // toast (and its Undo action) below.
          try {
            await itemStorage.put('hasSeenScheduledMessagesEducation', true);
          } catch (error) {
            log.error('Failed to record scheduled messages education:', error);
          }
          showScheduledMessagesEducation();
        }

        // Show toast with undo option.
        showToast({
          toastType: ToastType.MessageScheduled,
          parameters: {
            scheduledAt: timestamp,
            messageId: scheduledMessage.id,
          },
        });
      };

      try {
        await scheduleMessage();
      } catch (error) {
        log.error('Failed to finish scheduling message:', error);
      }
      isSchedulingRef.current = false;
    },
    [
      sendMultiMediaMessage,
      showToast,
      showScheduledMessagesEducation,
      hideScheduleMessageModal,
    ]
  );

  return { handleSchedule };
}
