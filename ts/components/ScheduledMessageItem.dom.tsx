// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';

import { tw } from '@signalapp/axo/tw';
import type { LocalizerType } from '../types/Util.std.ts';
import { AxoButton } from '@signalapp/axo/AxoButton';
import type { ReadonlyDeep } from 'type-fest';
import type { MessageAttributesType } from '../model-types.std.ts';
import { formatDateTimeLong } from '../util/formatTimestamp.dom.ts';

type Props = {
  i18n: LocalizerType;
  message: ReadonlyDeep<MessageAttributesType>;
  onSendNow: (messageId: string) => void;
  onReschedule: (messageId: string) => void;
  onEdit: (messageId: string) => void;
  onDelete: (messageId: string) => void;
};

export function ScheduledMessageItem({
  i18n,
  message,
  onSendNow,
  onReschedule,
  onEdit,
  onDelete,
}: Props): JSX.Element | null {
  const scheduledTime = message.scheduledSendAt;
  if (scheduledTime == null) {
    return null;
  }

  // oxlint-disable-next-line react/purity -- relative to now
  const isOverdue = scheduledTime <= Date.now();

  const getMessagePreview = (): string => {
    if (message.body) {
      return message.body;
    }
    const attachment = message.attachments?.[0];
    if (attachment) {
      if (attachment.fileName) {
        return attachment.fileName;
      }
      if (attachment.contentType) {
        return attachment.contentType;
      }
      return i18n('icu:ScheduledMessages__attachment');
    }
    if (message.sticker) {
      return i18n('icu:ScheduledMessages__sticker');
    }
    return i18n('icu:ScheduledMessages__message');
  };

  return (
    <div
      className={tw(
        'mb-3 rounded-lg border border-primary bg-surface-card p-4'
      )}
    >
      <div className={tw('mb-1 font-medium text-primary')}>
        {getMessagePreview()}
      </div>
      <div className={tw('text-secondary')}>
        {formatDateTimeLong(i18n, scheduledTime)}
        {isOverdue && (
          <span className={tw('ms-2')}>
            {i18n('icu:ScheduledMessages__sending')}
          </span>
        )}
      </div>
      <div className={tw('mt-3 flex flex-wrap gap-2')}>
        <AxoButton.Root
          variant="subtle-primary"
          size="sm"
          symbol="send"
          onClick={() => onSendNow(message.id)}
        >
          {i18n('icu:ScheduledMessages__send-now')}
        </AxoButton.Root>
        <AxoButton.Root
          variant="subtle-secondary"
          size="sm"
          symbol="clock"
          onClick={() => onReschedule(message.id)}
        >
          {i18n('icu:ScheduledMessages__reschedule')}
        </AxoButton.Root>
        {/* Editing only changes the body, so hide it for messages whose content
            is derived from other data (link previews and polls). */}
        {!message.poll && !message.preview?.length && (
          <AxoButton.Root
            variant="subtle-secondary"
            size="sm"
            symbol="pencil"
            onClick={() => onEdit(message.id)}
          >
            {i18n('icu:edit')}
          </AxoButton.Root>
        )}
        <AxoButton.Root
          variant="subtle-destructive"
          size="sm"
          symbol="trash"
          onClick={() => onDelete(message.id)}
        >
          {i18n('icu:delete')}
        </AxoButton.Root>
      </div>
    </div>
  );
}
