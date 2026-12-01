// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import { isReservedConversation } from './isReservedConversation.dom.ts';

export function canHaveNicknameAndNote(
  conversation: ConversationType
): boolean {
  return (
    conversation.type !== 'group' &&
    !isReservedConversation(conversation) &&
    !conversation.isMe
  );
}
