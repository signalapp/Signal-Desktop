// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  isSignalServiceId,
  isDeletedServiceId,
} from '../types/ReservedConversations.std.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';

export function isSignalConversation(conversation: {
  id: string;
  serviceId?: ServiceIdString;
}): boolean {
  const { id, serviceId } = conversation;

  if (serviceId) {
    return isSignalServiceId(serviceId);
  }

  return window.ConversationController.isSignalConversationId(id);
}

export function isDeletedConversation(conversation: {
  id: string;
  serviceId?: ServiceIdString;
}): boolean {
  const { id, serviceId } = conversation;

  if (serviceId) {
    return isDeletedServiceId(serviceId);
  }

  return window.ConversationController.isDeletedConversationId(id);
}

export function isReservedConversation(conversation: {
  id: string;
  serviceId?: ServiceIdString;
}): boolean {
  return (
    isSignalConversation(conversation) || isDeletedConversation(conversation)
  );
}
