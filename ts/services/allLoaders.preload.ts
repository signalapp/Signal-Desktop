// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// loader services
import { getBadgesForRedux, loadBadges } from './badgeLoader.dom.ts';
import {
  getCallsHistoryForRedux,
  getCallsHistoryUnreadCountsByConversationIdForRedux,
  loadCallHistory,
} from './callHistoryLoader.dom.ts';
import { getCallLinksForRedux, loadCallLinks } from './callLinksLoader.dom.ts';
import {
  getDistributionListsForRedux,
  loadDistributionLists,
} from './distributionListLoader.dom.ts';
import {
  getDonationsForRedux,
  loadDonationReceipts,
} from './donationsLoader.preload.ts';
import { loadLocalizedEmojiList } from './localizedEmojiListLoader.dom.ts';
import { getStoriesForRedux, loadStories } from './storyLoader.preload.ts';
import { getUserDataForRedux, loadUserData } from './userLoader.dom.ts';
import {
  loadCachedProfiles as loadNotificationProfiles,
  getCachedProfiles as getNotificationProfiles,
} from './notificationProfilesService.dom.ts';
import {
  getRecentEmojisForRedux,
  loadRecentEmojis,
} from './recentEmojisLoader.dom.ts';

// old-style loaders

import {
  load as loadStickers,
  getInitialState as getStickersReduxState,
} from '../types/Stickers.preload.ts';

import { type ReduxInitData } from '../state/initializeRedux.preload.ts';
import { reinitializeRedux } from '../state/reinitializeRedux.preload.ts';
import { getGifsStateForRedux, loadGifsState } from './gifsLoader.dom.ts';
import {
  getChatFoldersForRedux,
  loadChatFolders,
} from './chatFoldersLoader.dom.ts';
import {
  getCustomChatColorsForRedux,
  loadChatColors,
} from './chatColorsLoader.dom.ts';
import { getAccountForRedux, loadAccount } from './accountLoader.dom.ts';
import { getInitialMegaphonesState } from '../state/ducks/megaphones.dom.ts';
import {
  getLinkedDevicesStateForRedux,
  loadLinkedDevices,
} from './linkedDevicesLoader.dom.ts';

export async function loadAll(): Promise<void> {
  await Promise.all([
    loadAccount(),
    loadBadges(),
    loadCallHistory(),
    loadCallLinks(),
    loadChatColors(),
    loadChatFolders(),
    loadDistributionLists(),
    loadDonationReceipts(),
    loadGifsState(),
    loadLinkedDevices(),
    loadLocalizedEmojiList(),
    loadNotificationProfiles(),
    loadRecentEmojis(),
    loadStickers(),
    loadStories(),
    loadUserData(),
  ]);
}

export async function loadAllAndReinitializeRedux(): Promise<void> {
  await loadAll();
  reinitializeRedux(getParametersForRedux());
}

export function getParametersForRedux(): ReduxInitData {
  const { mainWindowStats, menuOptions, theme } = getUserDataForRedux();

  return {
    badgesState: getBadgesForRedux(),
    callHistory: getCallsHistoryForRedux(),
    callHistoryUnreadCountsByConversationId:
      getCallsHistoryUnreadCountsByConversationIdForRedux(),
    callLinks: getCallLinksForRedux(),
    account: getAccountForRedux(),
    customChatColors: getCustomChatColorsForRedux(),
    chatFolders: getChatFoldersForRedux(),
    donations: getDonationsForRedux(),
    emojis: getRecentEmojisForRedux(),
    gifs: getGifsStateForRedux(),
    linkedDevices: getLinkedDevicesStateForRedux(),
    mainWindowStats,
    menuOptions,
    megaphones: getInitialMegaphonesState(),
    notificationProfiles: getNotificationProfiles(),
    stickers: getStickersReduxState(),
    stories: getStoriesForRedux(),
    storyDistributionLists: getDistributionListsForRedux(),
    theme,
  };
}
