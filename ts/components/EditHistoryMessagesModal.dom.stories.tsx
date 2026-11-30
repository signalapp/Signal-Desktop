// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react';
import { action } from '@storybook/addon-actions';
import type { Meta } from '@storybook/react';
import { EditHistoryMessagesModal } from './EditHistoryMessagesModal.dom.tsx';
import { getDefaultConversation } from '../test-helpers/getDefaultConversation.std.ts';
import { TextDirection } from './conversation/Message.dom.tsx';
import type { MessagePropsType } from '../state/selectors/message.preload.ts';
import { DEFAULT_BUBBLE_COLOR } from '../types/ChatStyle.std.ts';

const { i18n } = window.SignalContext;

export default {
  title: 'Components/EditHistoryMessagesModal',
} satisfies Meta;

function getMockMessageProps(): MessagePropsType {
  return {
    id: '',
    author: getDefaultConversation(),
    canCopy: false,
    canDeleteForEveryone: false,
    canDownload: false,
    copyAttachmentKind: null,
    canEditMessage: false,
    canEndPoll: false,
    canForward: false,
    canPinMessage: false,
    canReact: false,
    canReply: false,
    canReplyPrivately: false,
    canRetry: false,
    canRetryDeleteForEveryone: false,
    canSendPollVote: false,
    bubbleColor: DEFAULT_BUBBLE_COLOR,
    conversationId: '',
    conversationTitle: '',
    conversationType: 'direct',
    textDirection: TextDirection.Default,
    isSelected: false,
    isSelectMode: false,
    direction: 'outgoing',
    isBlocked: false,
    isMessageRequestAccepted: false,
    isFavoriteSticker: false,
    isPinned: false,
    isSignalConversation: false,
    isSMS: false,
    isTargeted: false,
    isTargetedCounter: null,
    isTargetedSource: null,
    isVoiceMessagePlayed: false,
    previews: [],
    stickerRef: undefined,
    timestamp: 0,
    text: 'hello world',
  };
}

export function Default(): ReactNode {
  return (
    <EditHistoryMessagesModal
      i18n={i18n}
      getPreferredBadge={() => undefined}
      editHistoryMessages={[
        getMockMessageProps(),
        getMockMessageProps(),
        getMockMessageProps(),
        getMockMessageProps(),
      ]}
      cancelAttachmentDownload={action('cancelAttachmentDownload')}
      closeEditHistoryModal={action('closeEditHistoryModal')}
      kickOffAttachmentDownload={action('kickOffAttachmentDownload')}
      platform="darwin"
      showLightbox={action('showLightbox')}
    />
  );
}
