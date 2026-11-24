// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AciString } from '../../types/ServiceId.std.ts';
import type { ConversationModel } from '../../models/conversations.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';

export function isValidSenderAciForConversation(
  conversation: ConversationModel,
  senderAci: AciString
): boolean {
  const ourAci = itemStorage.user.getCheckedAci();

  if (senderAci === ourAci) {
    return true;
  }

  return conversation.hasMember(senderAci);
}
