// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { LocalizerType } from '../types/Util.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { PanelType } from '../types/Panels.std.ts';

const log = createLogger('getConversationTitleForPanelType');

export function getConversationTitleForPanelType(
  i18n: LocalizerType,
  panelType: PanelType | undefined
): string | undefined {
  if (!panelType) {
    return undefined;
  }

  if (panelType === PanelType.AllMedia) {
    return undefined;
  }

  if (panelType === PanelType.ChatColorEditor) {
    return i18n('icu:ChatColorPicker__menu-title');
  }

  if (panelType === PanelType.ContactDetails) {
    return undefined;
  }

  if (panelType === PanelType.ConversationDetails) {
    return undefined;
  }

  if (panelType === PanelType.GroupInvites) {
    return i18n('icu:ConversationDetails--requests-and-invites');
  }

  if (panelType === PanelType.GroupMemberLabelEditor) {
    return i18n('icu:ConversationDetails--member-label');
  }

  if (panelType === PanelType.GroupLinkManagement) {
    return i18n('icu:ConversationDetails--group-link');
  }

  if (panelType === PanelType.GroupPermissions) {
    return i18n('icu:permissions');
  }

  if (panelType === PanelType.NotificationSettings) {
    return i18n('icu:ConversationDetails--notifications');
  }

  if (panelType === PanelType.PinnedMessages) {
    return i18n('icu:PinnedMessagesPanel__Title');
  }

  if (panelType === PanelType.StickerManager) {
    return undefined;
  }

  if (panelType === PanelType.WhileMuted) {
    return i18n('icu:WhileMuted__title');
  }

  if (panelType === PanelType.ScheduledMessages) {
    return i18n('icu:ScheduledMessages__panel-title');
  }

  if (
    panelType === PanelType.GroupV1Members ||
    panelType === PanelType.MessageDetails
  ) {
    return undefined;
  }

  const unknownType: never = panelType;
  log.warn(`Got unexpected type ${unknownType}`);

  return undefined;
}
