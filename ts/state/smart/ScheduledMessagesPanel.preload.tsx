// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo } from 'react';
import { useSelector } from 'react-redux';
import { ScheduledMessagesPanel } from '../../components/ScheduledMessagesPanel.preload.tsx';
import { getIntl } from '../selectors/user.std.ts';

export type SmartScheduledMessagesPanelProps = Readonly<{
  conversationId: string;
}>;

export const SmartScheduledMessagesPanel = memo(
  function SmartScheduledMessagesPanel({
    conversationId,
  }: SmartScheduledMessagesPanelProps) {
    const i18n = useSelector(getIntl);

    return (
      <ScheduledMessagesPanel i18n={i18n} conversationId={conversationId} />
    );
  }
);
