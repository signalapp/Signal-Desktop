// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, type JSX } from 'react';
import { useSelector } from 'react-redux';

import { SharePickerModal } from '../../components/SharePickerModal.dom.tsx';
import { createLogger } from '../../logging/log.std.ts';
import * as Errors from '../../types/errors.std.ts';
import { getAllComposableConversations } from '../selectors/conversations.dom.ts';
import { getSharePickerProps } from '../selectors/globalModals.std.ts';
import { getPreferredBadgeSelector } from '../selectors/badges.std.ts';
import { getIntl, getTheme, getRegionCode } from '../selectors/user.std.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useComposerActions } from '../ducks/composer.preload.ts';
import { SHARE_ATTACHMENT_SCHEME } from '../../types/Share.std.ts';

const log = createLogger('SharePickerModal');

export function SmartSharePickerModal(): JSX.Element | null {
  const sharePickerProps = useSelector(getSharePickerProps);

  const candidateConversations = useSelector(getAllComposableConversations);
  const getPreferredBadge = useSelector(getPreferredBadgeSelector);
  const i18n = useSelector(getIntl);
  const regionCode = useSelector(getRegionCode);
  const theme = useSelector(getTheme);

  const { toggleSharePicker } = useGlobalModalActions();
  const { showConversation } = useConversationsActions();
  const { processAttachments } = useComposerActions();

  const handleClose = useCallback(() => {
    void toggleSharePicker(null);
  }, [toggleSharePicker]);

  const handleShare = useCallback(
    async (conversationId: string) => {
      if (sharePickerProps == null) {
        return;
      }

      const { requestId, items } = sharePickerProps;

      void toggleSharePicker(null);
      void showConversation({ conversationId });

      const files: Array<File> = [];
      for (const [index, item] of items.entries()) {
        try {
          const response = await fetch(
            `${SHARE_ATTACHMENT_SCHEME}://v1/${requestId}/${index}`
          );
          const bytes = await response.blob();
          files.push(
            new File([bytes], item.fileName, { type: item.contentType })
          );
        } catch (error) {
          log.error(
            'SmartSharePickerModal: failed to fetch shared item',
            Errors.toLogFormat(error)
          );
        }
      }

      if (files.length > 0) {
        void processAttachments({ conversationId, files, flags: null });
      }
    },
    [processAttachments, sharePickerProps, showConversation, toggleSharePicker]
  );

  if (sharePickerProps == null) {
    return null;
  }

  return (
    <SharePickerModal
      candidateConversations={candidateConversations}
      getPreferredBadge={getPreferredBadge}
      i18n={i18n}
      items={sharePickerProps.items}
      regionCode={regionCode}
      theme={theme}
      onClose={handleClose}
      onShare={handleShare}
    />
  );
}
