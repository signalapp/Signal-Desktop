// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSelector } from 'react-redux';
import { v4 as generateGuid } from 'uuid';

import type { AudioDeviceList } from '@signalapp/ringrtc';
import type { MutableRefObject, JSX } from 'react';

import { useItemsActions } from '../ducks/items.preload.ts';
import { useUserActions } from '../ducks/user.preload.ts';
import { useChatColorsActions } from '../ducks/chatColors.preload.ts';
import { useAccountActions } from '../ducks/account.dom.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import {
  getConversationsWithCustomColorSelector,
  getMe,
  getOtherTabsUnreadCount,
} from '../selectors/conversations.dom.ts';
import {
  getBackupKey,
  getGlobalNotifyWhileMuted,
  getGlobalShowUnreadReminders,
  getHasRegistrationLock,
  getHasSvrPin,
  getIsSvrPinPending,
  getBackupMediaDownloadProgress,
  getItems,
  getNavTabsCollapsed,
  getPreferredLeftPaneWidth,
} from '../selectors/items.dom.ts';
import {
  itemStorage,
  DEFAULT_AUTO_DOWNLOAD_ATTACHMENT,
} from '../../textsecure/Storage.dom.ts';
import {
  onHasStoriesDisabledChange,
  setPhoneNumberDiscoverability,
} from '../../textsecure/WebAPI.preload.ts';
import { getCustomChatColors } from '../selectors/chatColors.std.ts';
import { getDefaultBubbleColor } from '../selectors/account.std.ts';
import { saveAttachmentToDisk } from '../../util/migrations.preload.ts';
import { format } from '../../types/PhoneNumber.std.ts';
import {
  getAreWePrimaryDevice,
  getHourCycleOverride,
  getIntl,
  getTheme,
  getUser,
  getUserNumber,
} from '../selectors/user.std.ts';
import { renderClearingDataView } from '../../shims/renderClearingDataView.preload.tsx';
import OS from '../../util/os/osPreload.dom.ts';
import { themeChanged } from '../../shims/themeChanged.dom.ts';
import * as Settings from '../../types/Settings.std.ts';
import * as universalExpireTimerUtil from '../../util/universalExpireTimer.dom.ts';
import {
  parseSystemTraySetting,
  shouldMinimizeToSystemTray,
  SystemTraySetting,
} from '../../types/SystemTraySetting.std.ts';
import { calling } from '../../services/calling.preload.ts';
import { drop } from '../../util/drop.std.ts';
import { assertDev } from '../../util/assert.std.ts';
import { requestMicrophonePermissions } from '../../util/requestMicrophonePermissions.dom.ts';
import { backupsService } from '../../services/backups/index.preload.ts';
import { DurationInSeconds } from '../../util/durations/duration-in-seconds.std.ts';
import { PhoneNumberDiscoverability } from '../../util/phoneNumberDiscoverability.std.ts';
import { PhoneNumberSharingMode } from '../../types/PhoneNumberSharingMode.std.ts';
import { writeProfile } from '../../services/writeProfile.preload.ts';
import { keyTransparency } from '../../services/keyTransparency.preload.ts';
import { getConversation } from '../../util/getConversation.preload.ts';
import { waitForContactSyncComplete } from '../../services/contactSync.preload.ts';
import { onDeviceNameChanged } from '../../util/onDeviceNameChangeSync.preload.ts';
import { DAY } from '../../util/durations/index.std.ts';
import { sendSyncRequests } from '../../textsecure/syncRequests.preload.ts';
import { SmartUpdateDialog } from './UpdateDialog.dom.tsx';
import { Preferences } from '../../components/Preferences.dom.tsx';
import { useUpdatesActions } from '../ducks/updates.dom.ts';
import { getUpdateDialogType } from '../selectors/updates.std.ts';
import { getHasAnyFailedStorySends } from '../selectors/stories.preload.ts';
import {
  getSelectedConversationId,
  getSelectedLocation,
} from '../selectors/nav.std.ts';
import { getPreferredBadgeSelector } from '../selectors/badges.std.ts';
import { SmartProfileEditor } from './ProfileEditor.preload.tsx';
import { useNavActions } from '../ducks/nav.std.ts';
import { NavTab } from '../../types/Nav.std.ts';
import { renderToastManagerWithoutMegaphone } from './ToastManager.preload.tsx';
import { useToastActions } from '../ducks/toast.dom.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { deleteAllMyStories } from '../../util/deleteAllMyStories.preload.ts';
import { SmartPreferencesDonations } from './PreferencesDonations.preload.tsx';
import { useDonationsActions } from '../ducks/donations.preload.ts';
import { generateDonationReceiptBlob } from '../../util/generateDonationReceipt.dom.ts';
import { backupLevelFromNumber } from '../../services/backups/types.std.ts';
import { getMessageQueueTime } from '../../util/getMessageQueueTime.std.ts';
import { useBackupActions } from '../ducks/backups.preload.ts';
import { isFeaturedEnabledSelector } from '../../util/isFeatureEnabled.dom.ts';
import { SmartPreferencesChatFoldersPage } from './PreferencesChatFoldersPage.preload.tsx';
import { SmartPreferencesEditChatFolderPage } from './PreferencesEditChatFolderPage.preload.tsx';
import { SmartPreferencesLinkedDevicesPage } from './PreferencesLinkedDevicesPage.preload.tsx';
import {
  getCurrentChatFoldersCount,
  getHasAnyCurrentCustomChatFolders,
} from '../selectors/chatFolders.std.ts';
import {
  SmartNotificationProfilesCreateFlow,
  SmartNotificationProfilesHome,
} from './PreferencesNotificationProfiles.preload.tsx';
import { getBackupKeyHash } from '../../services/backups/crypto.preload.ts';
import { Emoji } from '@signalapp/emoji';
import { AppProvider } from '../../windows/AppProvider.dom.tsx';
import { useMegaphonesActions } from '../ducks/megaphones.dom.ts';
import { DialogType } from '../../types/Dialogs.std.ts';
import { getDefaultAudioPreference } from '../../types/Calling.std.ts';
import {
  pauseBackupMediaDownload,
  resumeBackupMediaDownload,
  cancelBackupMediaDownload,
} from '../../util/backupMediaDownload.preload.ts';
import {
  STORAGE_KEY_DEFAULTS,
  type ZoomFactorType,
} from '../../types/StorageKeys.std.ts';
import { pinReminderService } from '../../services/pinReminder.dom.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';
import { maybeUpdateRegistrationLock } from '../../util/registrationLock.preload.ts';
import { disableSignalPin } from '../../util/disableSignalPin.preload.ts';
import { getEmptyAudioDeviceList } from '../../types/Calling.std.ts';
import {
  getBlockedContacts,
  getBlockedGroups,
} from '../selectors/blocked.dom.ts';
import { registrationJobQueue } from '../../jobs/registrationJobQueue.preload.ts';

import type { SettingsLocation } from '../../types/Nav.std.ts';
import type { StorageAccessType } from '../../types/Storage.d.ts';
import type { NotifyWhileMutedKey } from '../../util/notifyWhileMuted.std.ts';
import { NOTIFY_WHILE_MUTED_FIELDS } from '../../util/notifyWhileMuted.std.ts';
import type { ThemeType } from '../../util/preload.sandbox.ts';
import type { WidthBreakpoint } from '../../components/_util.std.ts';
import type { StateType } from '../reducer.preload.ts';
import { DonationsErrorBoundary } from '../../components/DonationsErrorBoundary.dom.tsx';
import {
  SmartPreferencesBlocked,
  type SmartPreferencesBlockedProps,
} from './PreferencesBlocked.preload.tsx';
import type { SmartPreferencesChatFoldersPageProps } from './PreferencesChatFoldersPage.preload.tsx';
import type { SmartPreferencesEditChatFolderPageProps } from './PreferencesEditChatFolderPage.preload.tsx';
import type { ExternalProps as SmartNotificationProfilesProps } from './PreferencesNotificationProfiles.preload.tsx';

const RESETTABLE_GLOBAL_NOTIFICATION_ITEMS = [
  ...Object.values(NOTIFY_WHILE_MUTED_FIELDS),
  'showUnreadReminders',
] as const;

function renderUpdateDialog(
  props: Readonly<{ containerWidthBreakpoint: WidthBreakpoint }>
): JSX.Element {
  return <SmartUpdateDialog {...props} disableDismiss />;
}

function renderPreferencesBlockedPage(
  props: SmartPreferencesBlockedProps
): JSX.Element {
  return <SmartPreferencesBlocked {...props} />;
}

function renderPreferencesChatFoldersPage(
  props: SmartPreferencesChatFoldersPageProps
): JSX.Element {
  return <SmartPreferencesChatFoldersPage {...props} />;
}

function renderPreferencesEditChatFolderPage(
  props: SmartPreferencesEditChatFolderPageProps
): JSX.Element {
  return <SmartPreferencesEditChatFolderPage {...props} />;
}

function renderPreferencesLinkedDevicesPage() {
  return <SmartPreferencesLinkedDevicesPage />;
}

function renderNotificationProfilesHome(
  props: SmartNotificationProfilesProps
): JSX.Element {
  return <SmartNotificationProfilesHome {...props} />;
}

function renderNotificationProfilesCreateFlow(
  props: SmartNotificationProfilesProps
): JSX.Element {
  return <SmartNotificationProfilesCreateFlow {...props} />;
}

function renderProfileEditor(): JSX.Element {
  return <SmartProfileEditor />;
}

function renderDonationsPane({
  contentsRef,
  settingsLocation,
  setSettingsLocation,
}: {
  contentsRef: MutableRefObject<HTMLDivElement | null>;
  settingsLocation: SettingsLocation;
  setSettingsLocation: (settingsLocation: SettingsLocation) => void;
}): JSX.Element {
  return (
    <DonationsErrorBoundary>
      <SmartPreferencesDonations
        contentsRef={contentsRef}
        settingsLocation={settingsLocation}
        setSettingsLocation={setSettingsLocation}
      />
    </DonationsErrorBoundary>
  );
}

function getSystemTraySettingValues(
  systemTraySetting: SystemTraySetting | undefined
): {
  hasMinimizeToAndStartInSystemTray: boolean | undefined;
  hasMinimizeToSystemTray: boolean | undefined;
} {
  if (systemTraySetting === undefined) {
    return {
      hasMinimizeToAndStartInSystemTray: undefined,
      hasMinimizeToSystemTray: undefined,
    };
  }

  const parsedSystemTraySetting = parseSystemTraySetting(systemTraySetting);
  const hasMinimizeToAndStartInSystemTray =
    parsedSystemTraySetting ===
    SystemTraySetting.MinimizeToAndStartInSystemTray;
  const hasMinimizeToSystemTray = shouldMinimizeToSystemTray(
    parsedSystemTraySetting
  );

  return {
    hasMinimizeToAndStartInSystemTray,
    hasMinimizeToSystemTray,
  };
}

async function forceKeyTransparencyCheck(): Promise<void> {
  await keyTransparency.selfCheck();
}

export function SmartPreferences(): JSX.Element | null {
  const {
    putItem,
    savePreferredLeftPaneWidth,
    setEmojiSkinToneDefault: onEmojiSkinToneDefaultChange,
    toggleNavTabsCollapse,
  } = useItemsActions();
  const { addCustomColor, editCustomColor, removeCustomColor } =
    useChatColorsActions();
  const { resetDefaultChatColor, setGlobalDefaultBubbleColor } =
    useAccountActions();
  const {
    resetAllChatColors,
    resetAllNotificationSettings: resetAllPerChatNotificationSettings,
  } = useConversationsActions();
  const { startUpdate } = useUpdatesActions();
  const { changeLocation } = useNavActions();
  const { showToast, openFileInFolder } = useToastActions();
  const { internalAddDonationReceipt } = useDonationsActions();
  const { startPlaintextExport, startLocalBackupExport } = useBackupActions();
  const { addVisibleMegaphone } = useMegaphonesActions();
  const { showPinChangeModal, ensureSystemMediaPermissions } =
    useGlobalModalActions();

  // Selectors

  const currentLocation = useSelector(getSelectedLocation);
  const customChatColors = useSelector(getCustomChatColors);
  const defaultBubbleColor = useSelector(getDefaultBubbleColor);
  const getConversationsWithCustomColor = useSelector(
    getConversationsWithCustomColorSelector
  );
  const i18n = useSelector(getIntl);
  const hourCycleOverride = useSelector(getHourCycleOverride);
  const { setHourCycleOverride } = useUserActions();
  const dialogType = useSelector(getUpdateDialogType);
  const items = useSelector(getItems);
  const backupMediaDownloadProgress = useSelector(
    getBackupMediaDownloadProgress
  );
  const hasFailedStorySends = useSelector(getHasAnyFailedStorySends);
  const me = useSelector(getMe);
  const navTabsCollapsed = useSelector(getNavTabsCollapsed);
  const otherTabsUnreadCount = useSelector(getOtherTabsUnreadCount);
  const preferredWidthFromStorage = useSelector(getPreferredLeftPaneWidth);
  const getPreferredBadge = useSelector(getPreferredBadgeSelector);
  const theme = useSelector(getTheme);
  const donationReceipts = useSelector(
    (state: StateType) => state.donations.receipts
  );
  const weArePrimaryDevice = useSelector(getAreWePrimaryDevice);

  const shouldShowUpdateDialog = dialogType !== DialogType.None;
  const badge = getPreferredBadge(me.badges);
  const currentChatFoldersCount = useSelector(getCurrentChatFoldersCount);
  const hasAnyCurrentCustomChatFolders = useSelector(
    getHasAnyCurrentCustomChatFolders
  );
  const { osName } = useSelector(getUser);

  const backupKey = useSelector(getBackupKey);
  const backupKeyHash = useMemo(() => {
    if (!backupKey) {
      return undefined;
    }
    return getBackupKeyHash(backupKey);
  }, [backupKey]);

  const blockedContactCount = useSelector(getBlockedContacts).length;
  const blockedGroupCount = useSelector(getBlockedGroups).length;

  // The weird ones

  const makeSyncRequest = async () => {
    if (weArePrimaryDevice) {
      throw new Error(
        'Preferences/makeSyncRequest: We are primary device; no sync requests!'
      );
    }

    const contactSyncComplete = waitForContactSyncComplete();
    return Promise.all([sendSyncRequests(), contactSyncComplete]);
  };

  const universalExpireTimer = universalExpireTimerUtil.getForRedux(items);
  const onUniversalExpireTimerChange = async (newValue: number) => {
    await universalExpireTimerUtil.set(DurationInSeconds.fromSeconds(newValue));

    // Update account in Storage Service
    const account = window.ConversationController.getOurConversationOrThrow();
    account.captureChange('universalExpireTimer');

    // Add a notification to the currently open conversation
    const selectedId = getSelectedConversationId(window.reduxStore.getState());
    if (selectedId) {
      const conversation = window.ConversationController.get(selectedId);
      assertDev(conversation, "Conversation wasn't found");

      await conversation.updateLastMessage();
    }
  };

  const validateBackup = () => backupsService._internalValidate();
  const pickLocalBackupFolder = () => backupsService.pickLocalBackupFolder();

  const doDeleteAllData = () => renderClearingDataView();
  const refreshCloudBackupStatus =
    backupsService.throttledFetchCloudBackupStatus;
  const refreshBackupSubscriptionStatus =
    backupsService.throttledFetchSubscriptionStatus;

  // Context - these don't change per startup

  const version = window.SignalContext.getVersion();
  const resolvedLocale = window.SignalContext.getI18nLocale();
  const preferredSystemLocales =
    window.SignalContext.getPreferredSystemLocales();
  const initialSpellCheckSetting =
    window.SignalContext.config.appStartInitialSpellcheckSetting;

  // Settings - these capabilities are unchanging

  const isAutoDownloadUpdatesSupported =
    Settings.isAutoDownloadUpdatesSupported(OS, version);
  const isAutoLaunchSupported = Settings.isAutoLaunchSupported(OS);
  const isHideMenuBarSupported = Settings.isHideMenuBarSupported(OS);
  const isMinimizeToAndStartInSystemTraySupported =
    Settings.isMinimizeToAndStartInSystemTraySupported(OS);
  const isNotificationAttentionSupported =
    Settings.isDrawAttentionSupported(OS);
  const isSystemTraySupported = Settings.isSystemTraySupported(OS);

  // Textsecure - user can change number and change this device's name

  const e164 = useSelector(getUserNumber);
  const phoneNumber = format(e164 ?? '', {});
  const isSyncSupported = !weArePrimaryDevice;

  const [deviceName, setDeviceName] = useState(
    itemStorage.user.getDeviceName()
  );
  useEffect(() => {
    let canceled = false;
    const unsubscribe = onDeviceNameChanged(() => {
      const value = itemStorage.user.getDeviceName();
      if (canceled) {
        return;
      }
      setDeviceName(value);
    });

    return () => {
      canceled = true;
      unsubscribe();
    };
  }, []);

  // RingRTC - the list of devices is unchanging while settings window is open

  // The select boxes for devices are disabled while these arrays have zero length
  const [availableCameras, setAvailableCameras] = useState<
    ReadonlyArray<MediaDeviceInfo>
  >([]);
  const [availableMicrophones, setAvailableMicrophones] =
    useState<AudioDeviceList>(() => {
      return getEmptyAudioDeviceList(OS.isWindows());
    });
  const [availableSpeakers, setAvailableSpeakers] = useState<AudioDeviceList>(
    () => {
      return getEmptyAudioDeviceList(OS.isWindows());
    }
  );

  useEffect(() => {
    let canceled = false;
    const loadDevices = async () => {
      const {
        availableCameras: cameras,
        availableMicrophones: microphones,
        availableSpeakers: speakers,
      } = await calling.getAvailableIODevices();

      if (canceled) {
        return;
      }
      setAvailableCameras(cameras);
      setAvailableMicrophones(microphones);
      setAvailableSpeakers(speakers);
    };
    drop(loadDevices());

    return () => {
      canceled = true;
    };
  }, []);

  // Ephemeral settings, via async IPC, all can be modiified

  const [localeOverride, setLocaleOverride] = useState<string | null>();
  const [systemTraySettings, setSystemTraySettings] =
    useState<SystemTraySetting>();
  const [hasContentProtection, setContentProtection] = useState<boolean>();
  const [hasSpellCheck, setSpellCheck] = useState<boolean>();
  const [themeSetting, setThemeSetting] = useState<ThemeType>();

  useEffect(() => {
    let canceled = false;

    const loadOverride = async () => {
      const value = await window.Events.getLocaleOverride();
      if (canceled) {
        return;
      }
      setLocaleOverride(value);
    };
    drop(loadOverride());

    const loadSystemTraySettings = async () => {
      const value = await window.Events.getSystemTraySetting();
      if (canceled) {
        return;
      }
      setSystemTraySettings(value);
    };
    drop(loadSystemTraySettings());

    const loadSpellCheck = async () => {
      const value = await window.Events.getSpellCheck();
      if (canceled) {
        return;
      }
      setSpellCheck(value);
    };
    drop(loadSpellCheck());

    const loadContentProtection = async () => {
      const value = await window.Events.getContentProtection();
      setContentProtection(value);
    };
    drop(loadContentProtection());

    const loadThemeSetting = async () => {
      const value = await window.Events.getThemeSetting();
      if (canceled) {
        return;
      }
      setThemeSetting(value);
    };
    drop(loadThemeSetting());

    return () => {
      canceled = true;
    };
  }, []);

  const onLocaleChange = async (locale: string | null | undefined) => {
    setLocaleOverride(locale);
    await window.Events.setLocaleOverride(locale ?? null);
  };

  const { hasMinimizeToAndStartInSystemTray, hasMinimizeToSystemTray } =
    getSystemTraySettingValues(systemTraySettings);

  const onMinimizeToSystemTrayChange = async (value: boolean) => {
    const newSetting = value
      ? SystemTraySetting.MinimizeToSystemTray
      : SystemTraySetting.DoNotUseSystemTray;
    setSystemTraySettings(newSetting);
    await window.Events.setSystemTraySetting(newSetting);
  };
  const onMinimizeToAndStartInSystemTrayChange = async (value: boolean) => {
    const newSetting = value
      ? SystemTraySetting.MinimizeToAndStartInSystemTray
      : SystemTraySetting.MinimizeToSystemTray;
    setSystemTraySettings(newSetting);
    await window.Events.setSystemTraySetting(newSetting);
  };
  const onSpellCheckChange = async (value: boolean) => {
    setSpellCheck(value);
    await window.Events.setSpellCheck(value);
  };
  const onContentProtectionChange = async (value: boolean) => {
    setContentProtection(value);
    await window.Events.setContentProtection(value);
  };
  const onThemeChange = (value: ThemeType) => {
    setThemeSetting(value);
    drop(window.Events.setThemeSetting(value));
    drop(themeChanged());
  };

  // Async IPC for electron configuration, all can be modified

  const [hasAutoLaunch, setAutoLaunch] = useState<boolean>();
  const [hasMediaCameraPermissions, setMediaCameraPermissions] =
    useState<boolean>();
  const [hasMediaPermissions, setMediaPermissions] = useState<boolean>();
  const [zoomFactor, setZoomFactor] = useState<ZoomFactorType>();

  useEffect(() => {
    let canceled = false;

    const loadAutoLaunch = async () => {
      const value = await window.Events.getAutoLaunch();
      if (canceled) {
        return;
      }
      setAutoLaunch(value);
    };
    drop(loadAutoLaunch());

    const loadMediaCameraPermissions = async () => {
      const value = await window.Events.getMediaCameraPermissions();
      if (canceled) {
        return;
      }
      setMediaCameraPermissions(value);
    };
    drop(loadMediaCameraPermissions());

    const loadMediaPermissions = async () => {
      const value = await window.Events.getMediaPermissions();
      if (canceled) {
        return;
      }
      setMediaPermissions(value);
    };
    drop(loadMediaPermissions());

    const loadZoomFactor = async () => {
      const value = await window.Events.getZoomFactor();
      if (canceled) {
        return;
      }
      setZoomFactor(value);
    };
    drop(loadZoomFactor());

    // We need to be ready for zoom changes from the keyboard
    const updateZoomFactorFromIpc = (value: ZoomFactorType) => {
      if (canceled) {
        return;
      }
      setZoomFactor(value);
    };
    window.Events.onZoomFactorChange(updateZoomFactorFromIpc);
    return () => {
      canceled = true;
      window.Events.offZoomFactorChange(updateZoomFactorFromIpc);
    };
  }, []);

  const onAutoLaunchChange = async (value: boolean) => {
    setAutoLaunch(value);
    await window.Events.setAutoLaunch(value);
  };
  const onZoomFactorChange = async (value: ZoomFactorType) => {
    setZoomFactor(value);
    await window.Events.setZoomFactor(value);
  };
  const onMediaCameraPermissionsChange = async (value: boolean) => {
    setMediaCameraPermissions(value);
    await window.IPC.setMediaCameraPermissions(value);
  };
  const onMediaPermissionsChange = async (value: boolean) => {
    setMediaPermissions(value);
    await window.IPC.setMediaPermissions(value);
  };

  const onBackupKeyViewed = (args: { backupKeyHash: string }) => {
    onBackupKeyViewedChange(args.backupKeyHash);
  };

  // Simple, one-way items

  const {
    backupSubscriptionStatus,
    backupTier,
    cloudBackupStatus,
    lastLocalBackup,
    localBackupFolder,
    backupMediaDownloadCompletedBytes,
    backupMediaDownloadTotalBytes,
    attachmentDownloadManagerIdled,
  } = items;

  const emojiSkinToneDefault =
    items.emojiSkinToneDefault ?? Emoji.SkinTone.None;
  const isInternalUser =
    items.remoteConfig?.['desktop.internalUser']?.enabled ?? false;
  const isContentProtectionSupported =
    Settings.isContentProtectionSupported(OS);
  const isContentProtectionNeeded = Settings.isContentProtectionNeeded(OS);

  const backupFreeMediaDays = getMessageQueueTime(items.remoteConfig) / DAY;

  const isKeyTransparencyAvailable = isFeaturedEnabledSelector({
    betaKey: 'desktop.keyTransparency.beta',
    prodKey: 'desktop.keyTransparency.prod',
    currentVersion: version,
    remoteConfig: items.remoteConfig,
  });

  // Two-way items

  function createItemsAccess<K extends keyof StorageAccessType>(
    key: K,
    defaultValue: StorageAccessType[K],
    callback?: (value: StorageAccessType[K]) => void
  ): [StorageAccessType[K], (value: StorageAccessType[K]) => void] {
    const value =
      (items[key] as StorageAccessType[K] | undefined) ?? defaultValue;
    const setter = (newValue: StorageAccessType[K]) => {
      void putItem(key, newValue);
      callback?.(newValue);
    };

    return [value, setter];
  }

  const [hasLinkPreviews, onLinkPreviewsChange] = createItemsAccess(
    'linkPreviews',
    false,
    () => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('linkPreviews');
    }
  );
  const [hasPreferContactAvatars, onPreferContactAvatarsChange] =
    createItemsAccess('preferContactAvatars', false, () => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('preferContactAvatars');
      drop(window.ConversationController.rerenderAfterAvatarChange());
    });

  const [hasReadReceipts, onReadReceiptsChange] = createItemsAccess(
    'read-receipt-setting',
    false,
    () => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('read-receipt-setting');
    }
  );
  const [hasTypingIndicators, onTypingIndicatorsChange] = createItemsAccess(
    'typingIndicators',
    false,
    () => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('typingIndicators');
    }
  );
  const [hasSealedSenderIndicators, onSealedSenderIndicatorsChange] =
    createItemsAccess('sealedSenderIndicators', false, () => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('sealedSenderIndicators');
    });
  const [hasAllowSealedSenderFromAnyone, onAllowSealedSenderFromAnyoneChange] =
    createItemsAccess('allowSealedSenderFromAnyone', false, () => {
      drop(
        registrationJobQueue.add({
          type: 'UpdateAccountAttributes',
          id: generateGuid(),
        })
      );
    });

  const [autoDownloadAttachment, onAutoDownloadAttachmentChange] =
    createItemsAccess(
      'auto-download-attachment',
      DEFAULT_AUTO_DOWNLOAD_ATTACHMENT
    );

  const [previouslyViewedBackupKeyHash, onBackupKeyViewedChange] =
    createItemsAccess('backupKeyViewedHash', undefined);

  const [hasAudioNotifications, onAudioNotificationsChange] = createItemsAccess(
    'audio-notification',
    STORAGE_KEY_DEFAULTS['audio-notification']
  );
  const [hasAutoConvertEmoji, onAutoConvertEmojiChange] = createItemsAccess(
    'autoConvertEmoji',
    true
  );

  const [hasKeepMutedChatsArchived, onKeepMutedChatsArchivedChange] =
    createItemsAccess('keepMutedChatsArchived', false, () => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('keepMutedChatsArchived');
    });
  const [hasAutoDownloadUpdate, onAutoDownloadUpdateChange] = createItemsAccess(
    'auto-download-update',
    true
  );
  const [hasIncomingCallNotifications, onIncomingCallNotificationsChange] =
    createItemsAccess('incoming-call-notification', true);
  const [hasCallRingtoneNotification, onCallRingtoneNotificationChange] =
    createItemsAccess('call-ringtone-notification', true);
  const [hasCountMutedConversations, onCountMutedConversationsChange] =
    createItemsAccess(
      'badge-count-muted-conversations',
      STORAGE_KEY_DEFAULTS['badge-count-muted-conversations'],
      () => {
        window.ConversationController.queueUnreadCountUpdate();
        const account =
          window.ConversationController.getOurConversationOrThrow();
        account.captureChange('badge-count-muted-conversations');
      }
    );
  const [unreadCountBadgeType, onUnreadCountBadgeTypeChange] =
    createItemsAccess(
      'unreadCountBadgeType',
      STORAGE_KEY_DEFAULTS.unreadCountBadgeType,
      () => {
        const account =
          window.ConversationController.getOurConversationOrThrow();
        account.captureChange('unreadCountBadgeType');
        window.ConversationController.queueUnreadCountUpdate();
      }
    );
  const [hasHideMenuBar, onHideMenuBarChange] = createItemsAccess(
    'hide-menu-bar',
    false,
    value => {
      window.IPC.setAutoHideMenuBar(value);
      window.IPC.setMenuBarVisibility(!value);
    }
  );
  const [hasMessageAudio, onMessageAudioChange] = createItemsAccess(
    'audioMessage',
    STORAGE_KEY_DEFAULTS.audioMessage
  );
  const [hasNotificationAttention, onNotificationAttentionChange] =
    createItemsAccess(
      'notification-draw-attention',
      STORAGE_KEY_DEFAULTS['notification-draw-attention']
    );
  const [hasReactionNotifications, onReactionNotificationsChange] =
    createItemsAccess(
      'reaction-notification',
      STORAGE_KEY_DEFAULTS['reaction-notification'],
      () => {
        const account =
          window.ConversationController.getOurConversationOrThrow();
        account.captureChange('reaction-notification');
      }
    );

  const [notificationContent, onNotificationContentChange] = createItemsAccess(
    'notification-setting',
    STORAGE_KEY_DEFAULTS['notification-setting']
  );
  const hasNotifications = notificationContent !== 'off';
  const onNotificationsChange = (value: boolean) => {
    void putItem(
      'notification-setting',
      value ? STORAGE_KEY_DEFAULTS['notification-setting'] : 'off'
    );
  };

  const notifyWhileMuted = useSelector(getGlobalNotifyWhileMuted);
  const onNotifyWhileMutedChange = (
    key: NotifyWhileMutedKey,
    value: boolean
  ) => {
    const itemKey = NOTIFY_WHILE_MUTED_FIELDS[key];
    void putItem(itemKey, value);
    const account = window.ConversationController.getOurConversationOrThrow();
    account.captureChange(itemKey);
  };

  const hasUnreadReminders = useSelector(getGlobalShowUnreadReminders);
  const onUnreadRemindersChange = (value: boolean) => {
    void putItem('showUnreadReminders', value);
    const account = window.ConversationController.getOurConversationOrThrow();
    account.captureChange('showUnreadReminders');
  };

  const onResetNotificationSettings = () => {
    // Reset global settings
    onNotificationContentChange(STORAGE_KEY_DEFAULTS['notification-setting']);
    onReactionNotificationsChange(
      STORAGE_KEY_DEFAULTS['reaction-notification']
    );
    onNotificationAttentionChange(
      STORAGE_KEY_DEFAULTS['notification-draw-attention']
    );
    onAudioNotificationsChange(STORAGE_KEY_DEFAULTS['audio-notification']);
    onMessageAudioChange(STORAGE_KEY_DEFAULTS.audioMessage);
    onUnreadCountBadgeTypeChange(STORAGE_KEY_DEFAULTS.unreadCountBadgeType);
    onCountMutedConversationsChange(
      STORAGE_KEY_DEFAULTS['badge-count-muted-conversations']
    );

    const account = window.ConversationController.getOurConversationOrThrow();
    for (const itemKey of RESETTABLE_GLOBAL_NOTIFICATION_ITEMS) {
      if (itemStorage.get(itemKey) === STORAGE_KEY_DEFAULTS[itemKey]) {
        continue;
      }
      drop(itemStorage.put(itemKey, STORAGE_KEY_DEFAULTS[itemKey]));
      account.captureChange(itemKey);
    }

    // Reset per-chat settings
    resetAllPerChatNotificationSettings();
  };

  const [hasPinReminders, onPinRemindersChange] = createItemsAccess(
    'pinReminders',
    true,
    value => {
      drop(pinReminderService.handlePinRemindersSettingChanged(Boolean(value)));
    }
  );

  const [hasRelayCalls, onRelayCallsChange] = createItemsAccess(
    'always-relay-calls',
    false
  );

  const hasSvrPin = useSelector(getHasSvrPin);
  const hasRegistrationLock = useSelector(getHasRegistrationLock);
  const onRegistrationLockChange = (value: boolean) => {
    drop(maybeUpdateRegistrationLock(value));
  };
  const isSvrPinPending = useSelector(getIsSvrPinPending);

  const [hasStoriesDisabled, onHasStoriesDisabledChanged] = createItemsAccess(
    'hasStoriesDisabled',
    false,
    async value => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('hasStoriesDisabled');
      onHasStoriesDisabledChange(value);
      if (value) {
        await deleteAllMyStories();
      }
    }
  );
  const [hasKeyTransparencyDisabled, onHasKeyTransparencyDisabledChanged] =
    createItemsAccess('hasKeyTransparencyDisabled', false, async value => {
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('hasKeyTransparencyDisabled');
      if (value) {
        await keyTransparency.disable();
      }
    });
  const [hasTextFormatting, onTextFormattingChange] = createItemsAccess(
    'textFormatting',
    true
  );
  const [lastSyncTime, onLastSyncTimeChange] = createItemsAccess(
    'synced_at',
    undefined
  );

  const [selectedCamera, onSelectedCameraChange] = createItemsAccess(
    'preferred-video-input-device',
    undefined
  );
  const [selectedMicrophone, onSelectedMicrophoneChange] = createItemsAccess(
    'preferred-audio-input-device',
    getDefaultAudioPreference(OS.isWindows())
  );
  const [selectedSpeaker, onSelectedSpeakerChange] = createItemsAccess(
    'preferred-audio-output-device',
    getDefaultAudioPreference(OS.isWindows())
  );

  const requestMicrophoneAccess = useCallback(async (): Promise<boolean> => {
    const hasPermission = await requestMicrophonePermissions(true);
    if (!hasPermission) {
      return false;
    }
    try {
      await ensureSystemMediaPermissions('microphone', 'call');
    } catch {
      return false;
    }
    return true;
  }, [ensureSystemMediaPermissions]);

  const [sentMediaQualitySetting, onSentMediaQualityChange] = createItemsAccess(
    'sent-media-quality',
    'standard'
  );

  const [whoCanFindMe, onWhoCanFindMeChange] = createItemsAccess(
    'phoneNumberDiscoverability',
    PhoneNumberDiscoverability.NotDiscoverable,
    async (newValue: PhoneNumberDiscoverability) => {
      await setPhoneNumberDiscoverability(
        newValue === PhoneNumberDiscoverability.Discoverable
      );
      const account = window.ConversationController.getOurConversationOrThrow();
      account.captureChange('phoneNumberDiscoverability');
    }
  );

  const [whoCanSeeMe, onWhoCanSeeMeChange] = createItemsAccess(
    'phoneNumberSharingMode',
    PhoneNumberSharingMode.Nobody,
    async (newValue: PhoneNumberSharingMode) => {
      const account = window.ConversationController.getOurConversationOrThrow();

      if (newValue === PhoneNumberSharingMode.Everybody) {
        onWhoCanFindMeChange(PhoneNumberDiscoverability.Discoverable);
      }
      account.captureChange('phoneNumberSharingMode');

      // Write profile after updating storage so that the write has up-to-date
      // information.
      await writeProfile(getConversation(account), {
        keepAvatar: true,
        reupload: false,
      });
    }
  );

  const internalDeleteAllMegaphones = useCallback(() => {
    return DataWriter.internalDeleteAllMegaphones();
  }, []);

  const __dangerouslyRunAbitraryReadOnlySqlQuery = useCallback(
    (readOnlySqlQuery: string) => {
      return DataReader.__dangerouslyRunAbitraryReadOnlySqlQuery(
        readOnlySqlQuery
      );
    },
    []
  );

  const cqsTestMode = items.cqsTestMode ?? false;

  const setCqsTestMode = useCallback((value: boolean) => {
    drop(itemStorage.put('cqsTestMode', value));
  }, []);

  const setDredDuration = useCallback((value: number | undefined) => {
    drop(itemStorage.put('dredDuration', value));
  }, []);
  const setCallStatsIntervalSecs = useCallback((value: number | undefined) => {
    drop(itemStorage.put('callStatsIntervalSecs', value));
  }, []);
  const setEnableVp9Encode = useCallback((value: boolean | undefined) => {
    drop(itemStorage.put('enableVp9Encode', value));
  }, []);
  const setEnableVp9Decode = useCallback((value: boolean | undefined) => {
    drop(itemStorage.put('enableVp9Decode', value));
  }, []);
  const setDirectMaxBitrate = useCallback((value: number | undefined) => {
    drop(itemStorage.put('directMaxBitrate', value));
  }, []);
  const setGroupMaxBitrate = useCallback((value: number | undefined) => {
    drop(itemStorage.put('groupMaxBitrate', value));
  }, []);
  const setIsGroupSvcEnabled = useCallback((value: boolean | undefined) => {
    drop(itemStorage.put('isGroupSvcEnabled', value));
  }, []);
  const setGroupSvcMode = useCallback((value: string | undefined) => {
    drop(itemStorage.put('groupSvcMode', value));
  }, []);
  const setGroupSvcModeForScreenshare = useCallback(
    (value: string | undefined) => {
      drop(itemStorage.put('groupSvcModeForScreenshare', value));
    },
    []
  );
  const setSfuUrl = useCallback((value: string | undefined) => {
    drop(itemStorage.put('sfuUrl', value));
  }, []);

  const saveAccountKeysPDF = useCallback(async () => {
    const data = await window.Events.generatePDF({
      view: 'account-keys',
      serviceId: me.serviceId,
      backupKey,
    });
    await saveAttachmentToDisk({
      name: 'Signal_AccountKeys.pdf',
      data: { type: 'bytes', bytes: [data] },
    });
  }, [me.serviceId, backupKey]);

  if (currentLocation.tab !== NavTab.Settings) {
    return null;
  }

  const settingsLocation = currentLocation.details;

  const setSettingsLocation = (location: SettingsLocation) => {
    void changeLocation({
      tab: NavTab.Settings,
      details: location,
    });
  };

  return (
    <AppProvider>
      <Preferences
        backupKey={backupKey}
        backupKeyHash={backupKeyHash}
        addCustomColor={addCustomColor}
        autoDownloadAttachment={autoDownloadAttachment}
        availableCameras={availableCameras}
        availableMicrophones={availableMicrophones}
        availableSpeakers={availableSpeakers}
        backupTier={backupLevelFromNumber(backupTier)}
        backupSubscriptionStatus={
          backupSubscriptionStatus ?? { status: 'not-found' }
        }
        backupFreeMediaDays={backupFreeMediaDays}
        backupMediaDownloadStatus={{
          completedBytes: backupMediaDownloadCompletedBytes ?? 0,
          totalBytes: backupMediaDownloadTotalBytes ?? 0,
          isPaused: backupMediaDownloadProgress.isPaused,
          isPausedForCall: backupMediaDownloadProgress.isPausedForCall,
          isIdle: Boolean(attachmentDownloadManagerIdled),
        }}
        badge={badge}
        blockedContactCount={blockedContactCount}
        blockedGroupCount={blockedGroupCount}
        currentChatFoldersCount={currentChatFoldersCount}
        cloudBackupStatus={cloudBackupStatus}
        customChatColors={customChatColors}
        defaultBubbleColor={defaultBubbleColor}
        deviceName={deviceName}
        disableLocalBackups={backupsService.disableLocalBackups}
        disableSignalPin={disableSignalPin}
        emojiSkinToneDefault={emojiSkinToneDefault}
        e164={e164}
        phoneNumber={phoneNumber}
        doDeleteAllData={doDeleteAllData}
        editCustomColor={editCustomColor}
        getConversationsWithCustomColor={getConversationsWithCustomColor}
        getMessageCountBySchemaVersion={
          DataReader.getMessageCountBySchemaVersion
        }
        getMessageSampleForSchemaVersion={
          DataReader.getMessageSampleForSchemaVersion
        }
        hasAllowSealedSenderFromAnyone={hasAllowSealedSenderFromAnyone}
        hasAnyCurrentCustomChatFolders={hasAnyCurrentCustomChatFolders}
        hasAudioNotifications={hasAudioNotifications}
        hasAutoConvertEmoji={hasAutoConvertEmoji}
        hasAutoDownloadUpdate={hasAutoDownloadUpdate}
        hasAutoLaunch={hasAutoLaunch}
        hasKeepMutedChatsArchived={hasKeepMutedChatsArchived}
        hasCallRingtoneNotification={hasCallRingtoneNotification}
        hasContentProtection={hasContentProtection}
        hasCountMutedConversations={hasCountMutedConversations}
        hasFailedStorySends={hasFailedStorySends}
        hasHideMenuBar={hasHideMenuBar}
        hasIncomingCallNotifications={hasIncomingCallNotifications}
        hasKeyTransparencyDisabled={hasKeyTransparencyDisabled}
        hasLinkPreviews={hasLinkPreviews}
        hasMediaCameraPermissions={hasMediaCameraPermissions}
        hasMediaPermissions={hasMediaPermissions}
        hasMessageAudio={hasMessageAudio}
        hasMinimizeToAndStartInSystemTray={hasMinimizeToAndStartInSystemTray}
        hasMinimizeToSystemTray={hasMinimizeToSystemTray}
        hasNotificationAttention={hasNotificationAttention}
        hasNotifications={hasNotifications}
        hasPinReminders={hasPinReminders}
        hasPreferContactAvatars={hasPreferContactAvatars}
        hasReactionNotifications={hasReactionNotifications}
        hasReadReceipts={hasReadReceipts}
        hasRegistrationLock={hasRegistrationLock}
        hasRelayCalls={hasRelayCalls}
        hasSealedSenderIndicators={hasSealedSenderIndicators}
        hasSpellCheck={hasSpellCheck}
        hasStoriesDisabled={hasStoriesDisabled}
        hasSvrPin={hasSvrPin}
        hasTextFormatting={hasTextFormatting}
        hasTypingIndicators={hasTypingIndicators}
        hasUnreadReminders={hasUnreadReminders}
        i18n={i18n}
        initialSpellCheckSetting={initialSpellCheckSetting}
        isAutoDownloadUpdatesSupported={isAutoDownloadUpdatesSupported}
        isAutoLaunchSupported={isAutoLaunchSupported}
        isContentProtectionNeeded={isContentProtectionNeeded}
        isContentProtectionSupported={isContentProtectionSupported}
        isHideMenuBarSupported={isHideMenuBarSupported}
        isKeyTransparencyAvailable={isKeyTransparencyAvailable}
        isMinimizeToAndStartInSystemTraySupported={
          isMinimizeToAndStartInSystemTraySupported
        }
        isNotificationAttentionSupported={isNotificationAttentionSupported}
        isSvrPinPending={isSvrPinPending}
        isSyncSupported={isSyncSupported}
        isSystemTraySupported={isSystemTraySupported}
        isInternalUser={isInternalUser}
        lastLocalBackup={lastLocalBackup}
        lastSyncTime={lastSyncTime}
        localBackupFolder={localBackupFolder}
        localeOverride={localeOverride}
        hourCycleOverride={hourCycleOverride}
        makeSyncRequest={makeSyncRequest}
        me={me}
        navTabsCollapsed={navTabsCollapsed}
        notificationContent={notificationContent}
        notifyWhileMuted={notifyWhileMuted}
        onAllowSealedSenderFromAnyoneChange={
          onAllowSealedSenderFromAnyoneChange
        }
        onAudioNotificationsChange={onAudioNotificationsChange}
        onAutoConvertEmojiChange={onAutoConvertEmojiChange}
        onAutoDownloadAttachmentChange={onAutoDownloadAttachmentChange}
        onAutoDownloadUpdateChange={onAutoDownloadUpdateChange}
        onAutoLaunchChange={onAutoLaunchChange}
        onBackupKeyViewed={onBackupKeyViewed}
        onCallRingtoneNotificationChange={onCallRingtoneNotificationChange}
        onContentProtectionChange={onContentProtectionChange}
        onCountMutedConversationsChange={onCountMutedConversationsChange}
        onEmojiSkinToneDefaultChange={onEmojiSkinToneDefaultChange}
        onHasKeyTransparencyDisabledChanged={
          onHasKeyTransparencyDisabledChanged
        }
        onPinRemindersChange={onPinRemindersChange}
        onHasStoriesDisabledChanged={onHasStoriesDisabledChanged}
        onHideMenuBarChange={onHideMenuBarChange}
        onIncomingCallNotificationsChange={onIncomingCallNotificationsChange}
        onKeepMutedChatsArchivedChange={onKeepMutedChatsArchivedChange}
        onLastSyncTimeChange={onLastSyncTimeChange}
        onLinkPreviewsChange={onLinkPreviewsChange}
        onLocaleChange={onLocaleChange}
        onMediaCameraPermissionsChange={onMediaCameraPermissionsChange}
        onMediaPermissionsChange={onMediaPermissionsChange}
        onMessageAudioChange={onMessageAudioChange}
        onMinimizeToAndStartInSystemTrayChange={
          onMinimizeToAndStartInSystemTrayChange
        }
        onMinimizeToSystemTrayChange={onMinimizeToSystemTrayChange}
        onNotificationAttentionChange={onNotificationAttentionChange}
        onNotificationContentChange={onNotificationContentChange}
        onNotificationsChange={onNotificationsChange}
        onNotifyWhileMutedChange={onNotifyWhileMutedChange}
        onStartUpdate={startUpdate}
        onPreferContactAvatarsChange={onPreferContactAvatarsChange}
        onReactionNotificationsChange={onReactionNotificationsChange}
        onReadReceiptsChange={onReadReceiptsChange}
        onRegistrationLockChange={onRegistrationLockChange}
        onRelayCallsChange={onRelayCallsChange}
        onResetNotificationSettings={onResetNotificationSettings}
        onSealedSenderIndicatorsChange={onSealedSenderIndicatorsChange}
        onSelectedCameraChange={onSelectedCameraChange}
        onSelectedMicrophoneChange={onSelectedMicrophoneChange}
        onSelectedSpeakerChange={onSelectedSpeakerChange}
        onSentMediaQualityChange={onSentMediaQualityChange}
        onSpellCheckChange={onSpellCheckChange}
        onTextFormattingChange={onTextFormattingChange}
        onThemeChange={onThemeChange}
        onHourCycleOverrideChange={setHourCycleOverride}
        onToggleNavTabsCollapse={toggleNavTabsCollapse}
        onTypingIndicatorsChange={onTypingIndicatorsChange}
        onUniversalExpireTimerChange={onUniversalExpireTimerChange}
        onUnreadCountBadgeTypeChange={onUnreadCountBadgeTypeChange}
        onUnreadRemindersChange={onUnreadRemindersChange}
        onWhoCanFindMeChange={onWhoCanFindMeChange}
        onWhoCanSeeMeChange={onWhoCanSeeMeChange}
        onZoomFactorChange={onZoomFactorChange}
        openFileInFolder={openFileInFolder}
        osName={osName}
        otherTabsUnreadCount={otherTabsUnreadCount}
        settingsLocation={settingsLocation}
        pickLocalBackupFolder={pickLocalBackupFolder}
        preferredSystemLocales={preferredSystemLocales}
        preferredWidthFromStorage={preferredWidthFromStorage}
        refreshCloudBackupStatus={refreshCloudBackupStatus}
        refreshBackupSubscriptionStatus={refreshBackupSubscriptionStatus}
        removeCustomColor={removeCustomColor}
        renderDonationsPane={renderDonationsPane}
        renderNotificationProfilesHome={renderNotificationProfilesHome}
        renderNotificationProfilesCreateFlow={
          renderNotificationProfilesCreateFlow
        }
        renderProfileEditor={renderProfileEditor}
        renderToastManager={renderToastManagerWithoutMegaphone}
        renderUpdateDialog={renderUpdateDialog}
        renderPreferencesBlockedPage={renderPreferencesBlockedPage}
        renderPreferencesChatFoldersPage={renderPreferencesChatFoldersPage}
        renderPreferencesEditChatFolderPage={
          renderPreferencesEditChatFolderPage
        }
        renderPreferencesLinkedDevicesPage={renderPreferencesLinkedDevicesPage}
        previouslyViewedBackupKeyHash={previouslyViewedBackupKeyHash}
        promptOSAuth={window.IPC.promptOSAuth}
        resetAllChatColors={resetAllChatColors}
        resetDefaultChatColor={resetDefaultChatColor}
        resolvedLocale={resolvedLocale}
        savePreferredLeftPaneWidth={savePreferredLeftPaneWidth}
        resumeBackupMediaDownload={resumeBackupMediaDownload}
        requestMicrophoneAccess={requestMicrophoneAccess}
        pauseBackupMediaDownload={pauseBackupMediaDownload}
        cancelBackupMediaDownload={cancelBackupMediaDownload}
        selectedCamera={selectedCamera ?? null}
        selectedMicrophone={selectedMicrophone}
        selectedSpeaker={selectedSpeaker}
        sentMediaQualitySetting={sentMediaQualitySetting}
        setGlobalDefaultBubbleColor={setGlobalDefaultBubbleColor}
        setSettingsLocation={setSettingsLocation}
        shouldShowUpdateDialog={shouldShowUpdateDialog}
        showPinChangeModal={showPinChangeModal}
        showToast={showToast}
        startLocalBackupExport={startLocalBackupExport}
        startPlaintextExport={startPlaintextExport}
        theme={theme}
        themeSetting={themeSetting}
        universalExpireTimer={universalExpireTimer}
        unreadCountBadgeType={unreadCountBadgeType}
        validateBackup={validateBackup}
        whoCanFindMe={whoCanFindMe}
        whoCanSeeMe={whoCanSeeMe}
        zoomFactor={zoomFactor}
        donationReceipts={donationReceipts}
        internalAddDonationReceipt={internalAddDonationReceipt}
        saveAttachmentToDisk={saveAttachmentToDisk}
        generateDonationReceiptBlob={generateDonationReceiptBlob}
        addVisibleMegaphone={addVisibleMegaphone}
        internalDeleteAllMegaphones={internalDeleteAllMegaphones}
        __dangerouslyRunAbitraryReadOnlySqlQuery={
          __dangerouslyRunAbitraryReadOnlySqlQuery
        }
        cqsTestMode={cqsTestMode}
        setCqsTestMode={setCqsTestMode}
        dredDuration={items.dredDuration}
        setDredDuration={setDredDuration}
        callStatsIntervalSecs={items.callStatsIntervalSecs}
        setCallStatsIntervalSecs={setCallStatsIntervalSecs}
        enableVp9Encode={items.enableVp9Encode}
        setEnableVp9Encode={setEnableVp9Encode}
        enableVp9Decode={items.enableVp9Decode}
        setEnableVp9Decode={setEnableVp9Decode}
        setDirectMaxBitrate={setDirectMaxBitrate}
        directMaxBitrate={items.directMaxBitrate}
        setGroupMaxBitrate={setGroupMaxBitrate}
        groupMaxBitrate={items.groupMaxBitrate}
        isGroupSvcEnabled={items.isGroupSvcEnabled}
        setIsGroupSvcEnabled={setIsGroupSvcEnabled}
        groupSvcMode={items.groupSvcMode}
        setGroupSvcMode={setGroupSvcMode}
        groupSvcModeForScreenshare={items.groupSvcModeForScreenshare}
        setGroupSvcModeForScreenshare={setGroupSvcModeForScreenshare}
        sfuUrl={items.sfuUrl}
        setSfuUrl={setSfuUrl}
        forceKeyTransparencyCheck={forceKeyTransparencyCheck}
        saveAccountKeysPDF={saveAccountKeysPDF}
        keyTransparencySelfHealth={items.keyTransparencySelfHealth}
        weArePrimaryDevice={weArePrimaryDevice}
      />
    </AppProvider>
  );
}
