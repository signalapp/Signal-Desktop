// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { JSX } from 'react';
import { tw } from '@signalapp/axo/tw';
import type { LocalizerType } from '../types/Util.std.ts';
import { Modal } from './Modal.dom.tsx';
import { AxoButton } from '@signalapp/axo/AxoButton';
import { AxoConfirmDialog } from '@signalapp/axo/AxoConfirmDialog';
import { ScheduledMessageItem } from './ScheduledMessageItem.dom.tsx';
import {
  deleteScheduledMessage,
  getScheduledMessagesForConversation,
  sendScheduledMessageNow,
  updateScheduledMessageBody,
  updateScheduledSendTime,
} from '../services/scheduledMessages.preload.ts';
import {
  clearScheduledMessageFailure,
  notifyScheduledMessagesChanged,
  subscribeToScheduledMessages,
} from '../services/scheduledMessagesManager.preload.ts';
import {
  getDefaultScheduleInputValue,
  getScheduleInputValue,
  parseScheduledDateTime,
  roundScheduledTimestamp,
  ScheduleDateTimePicker,
} from './ScheduleDateTimePicker.dom.tsx';
import type { ReadonlyDeep } from 'type-fest';
import type { MessageAttributesType } from '../model-types.std.ts';
import { createLogger } from '../logging/log.std.ts';

const log = createLogger('ScheduledMessagesPanel');

type Props = {
  i18n: LocalizerType;
  conversationId: string;
};

/**
 * Returns whether a scheduled message has content other than its text body, so
 * that clearing the text (e.g. leaving only an attachment) is still sendable.
 */
function hasNonBodyContent(
  message: ReadonlyDeep<MessageAttributesType> | undefined
): boolean {
  if (!message) {
    return false;
  }
  return Boolean(
    message.attachments?.length ||
    message.sticker ||
    message.contact?.length ||
    message.poll ||
    message.preview?.length
  );
}

export function ScheduledMessagesPanel({
  i18n,
  conversationId,
}: Props): JSX.Element {
  const [messages, setMessages] = useState<
    ReadonlyArray<ReadonlyDeep<MessageAttributesType>>
  >([]);
  const [loading, setLoading] = useState(true);
  const [reschedulingMessageId, setReschedulingMessageId] = useState<
    string | null
  >(null);
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [showEditModal, setShowEditModal] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);

  const loadMessages = useCallback(async () => {
    try {
      const scheduledMessages =
        await getScheduledMessagesForConversation(conversationId);
      setMessages(scheduledMessages.map(info => info.messageAttributes));
    } catch (error) {
      log.error('Failed to load scheduled messages', error);
    }
    setLoading(false);
  }, [conversationId]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- loads from the DB
    void loadMessages();

    // The timer (or another path) may send/delete messages while we're open.
    return subscribeToScheduledMessages(() => {
      void loadMessages();
    });
  }, [loadMessages]);

  const groupedMessages = useMemo(() => {
    // oxlint-disable-next-line react/purity -- grouping is relative to now
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const day = now.getDate();
    // Use the calendar to compute day boundaries; adding 24h is wrong across
    // DST transitions (days can be 23 or 25 hours long).
    const startOfTomorrow = new Date(year, month, day + 1).getTime();
    const startOfDayAfterTomorrow = new Date(year, month, day + 2).getTime();

    const scheduled = messages.filter(
      message => message.scheduledSendAt != null
    );
    const getScheduledSendAt = (
      message: ReadonlyDeep<MessageAttributesType>
    ): number => message.scheduledSendAt ?? 0;

    return {
      today: scheduled.filter(
        message => getScheduledSendAt(message) < startOfTomorrow
      ),
      tomorrow: scheduled.filter(message => {
        const timestamp = getScheduledSendAt(message);
        return (
          timestamp >= startOfTomorrow && timestamp < startOfDayAfterTomorrow
        );
      }),
      later: scheduled.filter(
        message => getScheduledSendAt(message) >= startOfDayAfterTomorrow
      ),
    };
  }, [messages]);

  const handleSendNow = async (messageId: string) => {
    try {
      const didSend = await sendScheduledMessageNow(messageId);
      if (!didSend) {
        // Already sent/deleted elsewhere; refresh rather than lying about it.
        void loadMessages();
        return;
      }
      notifyScheduledMessagesChanged();
      setMessages(prev => prev.filter(m => m.id !== messageId));
    } catch (error) {
      log.error('Failed to send message now', error);
    }
  };

  const handleDelete = (messageId: string) => {
    setPendingDeleteId(messageId);
  };

  const confirmDelete = async () => {
    const messageId = pendingDeleteId;
    if (messageId == null) {
      return;
    }

    try {
      const didDelete = await deleteScheduledMessage(messageId);
      notifyScheduledMessagesChanged();
      if (didDelete) {
        setMessages(prev => prev.filter(m => m.id !== messageId));
      } else {
        void loadMessages();
      }
    } catch (error) {
      log.error('Failed to delete scheduled message', error);
    }
    setPendingDeleteId(null);
  };

  const handleOpenReschedule = (messageId: string) => {
    setReschedulingMessageId(messageId);
    setShowRescheduleModal(true);
  };

  const handleOpenEdit = (messageId: string) => {
    const message = messages.find(m => m.id === messageId);
    setEditingMessageId(messageId);
    setEditBody(message?.body ?? '');
    setShowEditModal(true);
  };

  const handleEditSave = async () => {
    const messageId = editingMessageId;
    if (messageId == null) {
      return;
    }

    const message = messages.find(m => m.id === messageId);
    if (editBody.trim().length === 0 && !hasNonBodyContent(message)) {
      // Don't send an empty message by clearing the only content it had.
      return;
    }

    try {
      const didUpdate = await updateScheduledMessageBody(messageId, editBody);
      if (!didUpdate) {
        // Already sent/deleted elsewhere; refresh rather than editing a ghost.
        setShowEditModal(false);
        setEditingMessageId(null);
        void loadMessages();
        return;
      }
      setMessages(prev =>
        prev.map(m =>
          m.id === messageId ? { ...m, body: editBody, bodyRanges: [] } : m
        )
      );
      setShowEditModal(false);
      setEditingMessageId(null);
    } catch (error) {
      log.error('Failed to edit scheduled message', error);
    }
  };

  const handleReschedule = async (messageId: string, newTimestamp: number) => {
    try {
      const didUpdate = await updateScheduledSendTime(messageId, newTimestamp);
      if (didUpdate) {
        clearScheduledMessageFailure(messageId);
      }
      notifyScheduledMessagesChanged();
      setShowRescheduleModal(false);
      setReschedulingMessageId(null);

      if (!didUpdate) {
        // Already sent/deleted elsewhere; refresh rather than rescheduling a
        // sent message (which would send it again).
        void loadMessages();
        return;
      }

      setMessages(prev =>
        prev.map(m =>
          m.id === messageId ? { ...m, scheduledSendAt: newTimestamp } : m
        )
      );
    } catch (error) {
      log.error('Failed to reschedule message', error);
    }
  };

  const renderGroup = (
    title: string,
    groupMessages: ReadonlyArray<ReadonlyDeep<MessageAttributesType>>
  ) => {
    if (groupMessages.length === 0) {
      return null;
    }

    return (
      <div className={tw('mb-6')}>
        <h3
          className={tw(
            'sticky top-0 mb-3 bg-surface-primary font-semibold text-primary'
          )}
        >
          {title}
        </h3>
        {groupMessages.map(message => (
          <ScheduledMessageItem
            key={message.id}
            i18n={i18n}
            message={message}
            onSendNow={messageId => {
              void handleSendNow(messageId);
            }}
            onReschedule={handleOpenReschedule}
            onEdit={handleOpenEdit}
            onDelete={handleDelete}
          />
        ))}
      </div>
    );
  };

  const renderContents = (): JSX.Element => {
    if (loading) {
      return (
        <div className={tw('py-8 text-center text-secondary')}>
          {i18n('icu:ScheduledMessages__loading')}
        </div>
      );
    }

    if (messages.length === 0) {
      return (
        <div className={tw('py-8 text-center text-secondary')}>
          {i18n('icu:ScheduledMessages__no-messages')}
        </div>
      );
    }

    return (
      <div className={tw('flex flex-col')}>
        {renderGroup(
          i18n('icu:ScheduledMessages__today'),
          groupedMessages.today
        )}
        {renderGroup(
          i18n('icu:ScheduledMessages__tomorrow'),
          groupedMessages.tomorrow
        )}
        {renderGroup(
          i18n('icu:ScheduledMessages__later'),
          groupedMessages.later
        )}
      </div>
    );
  };

  return (
    <div className={tw('flex h-full flex-col')}>
      <div className={tw('flex-1 overflow-y-auto p-4')}>{renderContents()}</div>

      {showRescheduleModal && (
        <RescheduleMessageModal
          i18n={i18n}
          initialTimestamp={
            messages.find(m => m.id === reschedulingMessageId)
              ?.scheduledSendAt ?? undefined
          }
          onClose={() => {
            setShowRescheduleModal(false);
            setReschedulingMessageId(null);
          }}
          onSchedule={timestamp => {
            if (reschedulingMessageId) {
              void handleReschedule(reschedulingMessageId, timestamp);
            }
          }}
        />
      )}

      {showEditModal && (
        <EditMessageModal
          i18n={i18n}
          value={editBody}
          canSave={
            editBody.trim().length > 0 ||
            hasNonBodyContent(messages.find(m => m.id === editingMessageId))
          }
          onChange={setEditBody}
          onClose={() => {
            setShowEditModal(false);
            setEditingMessageId(null);
          }}
          onSave={() => {
            void handleEditSave();
          }}
        />
      )}

      <AxoConfirmDialog.Root
        open={pendingDeleteId != null}
        onOpenChange={() => setPendingDeleteId(null)}
        title={i18n('icu:delete')}
        description={i18n('icu:ScheduledMessages__delete-confirm')}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => {
            void confirmDelete();
          }}
        >
          {i18n('icu:delete')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    </div>
  );
}

function RescheduleMessageModal({
  i18n,
  initialTimestamp,
  onClose,
  onSchedule,
}: {
  i18n: LocalizerType;
  initialTimestamp?: number;
  onClose: () => void;
  onSchedule: (timestamp: number) => void;
}) {
  const [defaults] = useState(() =>
    initialTimestamp == null
      ? getDefaultScheduleInputValue()
      : getScheduleInputValue(initialTimestamp)
  );
  const [customDate, setCustomDate] = useState<string>(defaults.date);
  const [customTime, setCustomTime] = useState<string>(defaults.time);
  const [error, setError] = useState<string | null>(null);

  const handleSchedule = () => {
    const timestamp = parseScheduledDateTime(customDate, customTime);
    if (timestamp == null) {
      setError(i18n('icu:ScheduledMessages__invalid-date'));
      return;
    }

    if (timestamp < Date.now() + 60 * 1000) {
      setError(i18n('icu:ScheduledMessages__must-be-future'));
      return;
    }

    onSchedule(roundScheduledTimestamp(timestamp));
  };

  return (
    <Modal
      modalName="RescheduleMessageModal"
      i18n={i18n}
      onClose={onClose}
      title={i18n('icu:ScheduledMessages__reschedule-title')}
      hasXButton
      hasFooterDivider
      modalFooter={
        <>
          <AxoButton.Root
            variant="strong-secondary"
            size="md"
            onClick={onClose}
          >
            {i18n('icu:cancel')}
          </AxoButton.Root>
          <AxoButton.Root
            variant="strong-primary"
            size="md"
            onClick={handleSchedule}
          >
            {i18n('icu:ScheduledMessages__reschedule')}
          </AxoButton.Root>
        </>
      }
    >
      <ScheduleDateTimePicker
        i18n={i18n}
        date={customDate}
        time={customTime}
        onDateChange={date => {
          setCustomDate(date);
          setError(null);
        }}
        onTimeChange={time => {
          setCustomTime(time);
          setError(null);
        }}
        error={error}
      />
    </Modal>
  );
}

function EditMessageModal({
  i18n,
  value,
  canSave,
  onChange,
  onClose,
  onSave,
}: {
  i18n: LocalizerType;
  value: string;
  canSave: boolean;
  onChange: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}) {
  return (
    <Modal
      modalName="EditScheduledMessageModal"
      i18n={i18n}
      onClose={onClose}
      title={i18n('icu:edit')}
      hasXButton
      hasFooterDivider
      modalFooter={
        <>
          <AxoButton.Root
            variant="strong-secondary"
            size="md"
            onClick={onClose}
          >
            {i18n('icu:cancel')}
          </AxoButton.Root>
          <AxoButton.Root
            variant="strong-primary"
            size="md"
            disabled={!canSave}
            onClick={onSave}
          >
            {i18n('icu:save')}
          </AxoButton.Root>
        </>
      }
    >
      <label className={tw('flex flex-col')}>
        <span className={tw('mb-2')}>
          {i18n('icu:ScheduledMessages__message')}
        </span>
        <textarea
          value={value}
          onChange={e => onChange(e.target.value)}
          className={tw('min-h-24 rounded-lg border border-primary px-3 py-2')}
        />
      </label>
    </Modal>
  );
}
