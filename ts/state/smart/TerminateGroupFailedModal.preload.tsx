// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { memo } from 'react';
import { useSelector } from 'react-redux';
import { TerminateGroupFailedModal } from '../../components/TerminateGroupFailedModal.dom.tsx';
import { getIntl } from '../selectors/user.std.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';

export type SmartTerminateGroupFailedModalProps = {
  conversationId: string;
  options?: { deleteData: boolean };
};

export const SmartTerminateGroupFailedModal = memo(
  function SmartTerminateGroupFailedModal({
    conversationId,
    options,
  }: SmartTerminateGroupFailedModalProps) {
    const i18n = useSelector(getIntl);
    const { terminateGroup } = useConversationsActions();
    const { hideTerminateGroupFailedModal } = useGlobalModalActions();

    return (
      <TerminateGroupFailedModal
        i18n={i18n}
        onClose={hideTerminateGroupFailedModal}
        onRetry={() => terminateGroup(conversationId, options)}
      />
    );
  }
);
