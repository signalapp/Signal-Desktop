// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ConversationAttributesType } from '../model-types.std.ts';
import { isAciString } from './isAciString.std.ts';
import {
  isSignalServiceId,
  isReservedServiceId,
} from '../types/ReservedConversations.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';

export function isBlocked(
  attributes: Pick<ConversationAttributesType, 'e164' | 'groupId' | 'serviceId'>
): boolean {
  const { e164, groupId, serviceId } = attributes;

  if (serviceId != null && isSignalServiceId(serviceId)) {
    return itemStorage.blocked.isReleaseNotesChatBlocked();
  }

  if (serviceId != null && isReservedServiceId(serviceId)) {
    return false;
  }

  if (
    isAciString(serviceId) &&
    itemStorage.blocked.isServiceIdBlocked(serviceId)
  ) {
    return true;
  }

  if (e164 && itemStorage.blocked.isBlocked(e164)) {
    return true;
  }

  if (groupId && itemStorage.blocked.isGroupBlocked(groupId)) {
    return true;
  }

  return false;
}
