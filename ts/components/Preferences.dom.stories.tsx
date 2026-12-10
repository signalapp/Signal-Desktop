// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState } from 'react';
import { action } from '@storybook/addon-actions';
import lodash from 'lodash';
import type { Meta, StoryFn } from '@storybook/react';
import type { MutableRefObject, JSX } from 'react';
import { Preferences } from './Preferences.dom.tsx';
import { DEFAULT_BUBBLE_COLOR } from '../types/ChatStyle.std.ts';
import { PhoneNumberSharingMode } from '../types/PhoneNumberSharingMode.std.ts';
import { PhoneNumberDiscoverability } from '../util/phoneNumberDiscoverability.std.ts';
import { sleep } from '../util/sleep.std.ts';
import {
  DAY,
  DurationInSeconds,
  HOUR,
  WEEK,
} from '../util/durations/index.std.ts';
import { DialogUpdate } from './DialogUpdate.dom.tsx';
import { DialogType } from '../types/Dialogs.std.ts';
import { ThemeType } from '../types/Util.std.ts';
import { HourCyclePreferenceSetting } from '../types/I18N.std.ts';
import {
  getDefaultConversation,
  getDefaultGroup,
} from '../test-helpers/getDefaultConversation.std.ts';
import { ProfileEditor } from './ProfileEditor.dom.tsx';
import {
  UsernameEditState,
  UsernameLinkState,
} from '../state/ducks/usernameEnums.std.ts';
import { NavTab, ProfileEditorPage, SettingsPage } from '../types/Nav.std.ts';
import { PreferencesDonations } from './PreferencesDonations.dom.tsx';
import { strictAssert } from '../util/assert.std.ts';
import { PreferencesChatFoldersPage } from './preferences/chatFolders/PreferencesChatFoldersPage.dom.tsx';
import { PreferencesEditChatFolderPage } from './preferences/chatFolders/PreferencesEditChatFoldersPage.dom.tsx';
import { PreferencesLinkedDevicesPage } from './preferences/linkedDevices/PreferencesLinkedDevicesPage.dom.tsx';
import { CHAT_FOLDER_DEFAULTS } from '../types/ChatFolder.std.ts';
import {
  NotificationProfilesHome,
  NotificationProfilesCreateFlow,
} from './PreferencesNotificationProfiles.dom.tsx';
import { DayOfWeek } from '../types/NotificationProfile.std.ts';
import { BackupLevel } from '../services/backups/types.std.ts';
import { Emoji } from '@signalapp/emoji';
import { BadgeCategory } from '../badges/BadgeCategory.std.ts';
import {
  SVC_DEFAULT_MODE,
  SVC_DEFAULT_MODE_FOR_SCREENSHARE,
} from '../calling/constants.std.ts';
import { PreferencesBlocked } from './preferences/PreferencesBlocked.dom.tsx';
import { CurrentChatFolders } from '../types/CurrentChatFolders.std.ts';

import type { SettingsLocation } from '../types/Nav.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';
import type { PropsType } from './Preferences.dom.tsx';
import type { WidthBreakpoint } from './_util.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import type {
  DonationReceipt,
  DonationWorkflow,
  OneTimeDonationHumanAmounts,
} from '../types/Donations.std.ts';
import type { AnyToast } from '../types/Toast.std.ts';
import type { SmartPreferencesBlockedProps } from '../state/smart/PreferencesBlocked.preload.tsx';
import type { SmartPreferencesChatFoldersPageProps } from '../state/smart/PreferencesChatFoldersPage.preload.tsx';
import type { SmartPreferencesEditChatFolderPageProps } from '../state/smart/PreferencesEditChatFolderPage.preload.tsx';
import type { ExternalProps as SmartNotificationProfilesProps } from '../state/smart/PreferencesNotificationProfiles.preload.tsx';
import type { NotificationProfileIdString } from '../types/NotificationProfile.std.ts';
import type { ExportResultType } from '../services/backups/types.std.ts';
import type { BadgeType } from '../badges/types.std.ts';
import type { AudioDeviceList } from '@signalapp/ringrtc';

const { shuffle } = lodash;

const { i18n } = window.SignalContext;

const me = {
  ...getDefaultConversation(),
  phoneNumber: '(215) 555-2345',
  username: 'someone.243',
};

const conversations = shuffle([
  ...Array.from(Array(20), getDefaultGroup),
  ...Array.from(Array(20), getDefaultConversation),
]);

const [conversation1, conversation2] = conversations;
strictAssert(conversation1, 'Missing conversation1');
strictAssert(conversation2, 'Missing conversation2');

function conversationSelector(conversationId?: string) {
  strictAssert(conversationId, 'Missing conversation id');
  const found = conversations.find(conversation => {
    return conversation.id === conversationId;
  });
  strictAssert(found, 'Missing conversation');
  return found;
}

const availableMicrophones: AudioDeviceList = {
  devices: [
    {
      name: 'DefAuLt (Headphones)',
      uniqueId: 'Default',
    },
  ],
  defaults: {
    isWindows: false,
    device: { name: 'Monitor of UE Boom (Bluetooth)', uniqueId: 'bb.monitor' },
  },
};

const availableSpeakers: AudioDeviceList = {
  devices: [
    {
      name: 'Default',
      uniqueId: 'Default',
    },
    {
      name: "Natalie's Airpods (Bluetooth)",
      uniqueId: 'aa',
    },
    {
      name: 'UE Boom (Bluetooth)',
      uniqueId: 'bb',
    },
  ],
  defaults: {
    isWindows: false,
    device: { name: 'Default', uniqueId: 'Default' },
  },
};

const validateBackupResult: ExportResultType = {
  attachmentBackupJobs: [],
  mediaNames: [],
  totalBytes: 100,
  duration: 10000,
  stats: {
    adHocCalls: 1,
    callLinks: 2,
    conversations: 3,
    chatFolders: 3,
    chats: 4,
    distributionLists: 5,
    favoriteStickers: 3,
    messages: 6,
    notificationProfiles: 2,
    skippedConversations: 0,
    skippedMessages: 7,
    installedStickerPacks: 8,
    hiddenStickerPacks: 2,
    fixedDirectMessages: 9,
    unknownConversationReferences: {},
  },
};

const donationBadge: BadgeType = {
  id: 'BOOST',
  category: BadgeCategory.Donor,
  name: 'Signal Boost',
  descriptionTemplate:
    '{short_name} supported Signal with a donation. Signal is a nonprofit with no advertisers or investors, supported only by people like you.',
  images: [
    {
      dark: {
        localPath: 'fixtures/badges/rocket/rocket-160.svg',
        url: 'file:///fixtures/badges/rocket/rocket-36-dark.svg',
      },
      light: {
        localPath: 'fixtures/badges/rocket/rocket-36-light.svg',
        url: 'file:///fixtures/badges/rocket/rocket-36-light.svg',
      },
    },
    {
      transparent: {
        localPath: 'fixtures/badges/rocket/rocket-160.svg',
        url: 'file:///fixtures/badges/rocket/rocket-160.svg',
      },
    },
  ],
};

const donationAmountsConfig = {
  cad: {
    minimum: 4,
    oneTime: {
      1: [7, 15, 30, 40, 70, 140],
      100: [7],
    },
    supportedPaymentMethods: ['CARD, PAYPAL'],
  },
  jpy: {
    minimum: 400,
    oneTime: {
      '1': [500, 1000, 2000, 3000, 5000, 10000],
      '100': [500],
    },
    supportedPaymentMethods: ['CARD, PAYPAL'],
  },
  usd: {
    minimum: 3,
    oneTime: {
      1: [5, 10, 20, 30, 50, 100],
      100: [5],
    },
    supportedPaymentMethods: ['CARD, PAYPAL'],
  },
  ugx: {
    minimum: 8000,
    oneTime: {
      1: [15000, 35000, 70000, 100000, 150000, 300000],
      100: [15000],
    },
    supportedPaymentMethods: ['CARD'],
  },
} as unknown as OneTimeDonationHumanAmounts;

function renderUpdateDialog(
  props: Readonly<{ containerWidthBreakpoint: WidthBreakpoint }>
): JSX.Element {
  return (
    <DialogUpdate
      i18n={i18n}
      containerWidthBreakpoint={props.containerWidthBreakpoint}
      dialogType={DialogType.DownloadReady}
      downloadSize={100000}
      downloadedSize={50000}
      version="8.99.0"
      currentVersion="8.98.00"
      disableDismiss
      dismissDialog={action('dismissDialog')}
      snoozeUpdate={action('snoozeUpdate')}
      startUpdate={action('startUpdate')}
    />
  );
}
function renderProfileEditor(): JSX.Element {
  return (
    <ProfileEditor
      aboutEmoji={undefined}
      aboutText={undefined}
      color={undefined}
      conversationId="something"
      deleteAvatarFromDisk={action('deleteAvatarFromDisk')}
      deleteUsername={action('deleteUsername')}
      familyName={me.familyName}
      firstName={me.firstName ?? ''}
      hasCompletedUsernameLinkOnboarding={false}
      i18n={i18n}
      editState={ProfileEditorPage.None}
      markCompletedUsernameLinkOnboarding={action(
        'markCompletedUsernameLinkOnboarding'
      )}
      onProfileChanged={action('onProfileChanged')}
      openUsernameReservationModal={action('openUsernameReservationModal')}
      profileAvatarUrl={undefined}
      renderUsernameEditor={() => <div />}
      replaceAvatar={action('replaceAvatar')}
      resetUsernameLink={action('resetUsernameLink')}
      saveAttachmentToDisk={action('saveAttachmentToDisk')}
      saveAvatarToDisk={action('saveAvatarToDisk')}
      setEditState={action('setEditState')}
      setUsernameEditState={action('setUsernameEditState')}
      setUsernameLinkColor={action('setUsernameLinkColor')}
      showToast={action('showToast')}
      emojiSkinToneDefault={null}
      userAvatarData={[]}
      username={undefined}
      usernameCorrupted={false}
      usernameEditState={UsernameEditState.Editing}
      usernameLink={undefined}
      usernameLinkColor={undefined}
      usernameLinkCorrupted={false}
      usernameLinkState={UsernameLinkState.Ready}
    />
  );
}

function renderDonationsPane(props: {
  contentsRef: MutableRefObject<HTMLDivElement | null>;
  settingsLocation: SettingsLocation;
  setSettingsLocation: (settingsLocation: SettingsLocation) => void;
  me: typeof me;
  donationReceipts: ReadonlyArray<DonationReceipt>;
  saveAttachmentToDisk: (options: {
    data: { type: 'bytes'; bytes: Iterable<Uint8Array<ArrayBuffer>> };
    name: string;
    baseDir?: string | undefined;
  }) => Promise<{ fullPath: string; name: string } | null>;
  generateDonationReceiptBlob: (
    receipt: DonationReceipt,
    i18n: LocalizerType
  ) => Promise<Blob>;
  showToast: (toast: AnyToast) => void;
  workflow?: DonationWorkflow;
}): JSX.Element {
  return (
    <PreferencesDonations
      applyDonationBadge={action('applyDonationBadge')}
      i18n={i18n}
      contentsRef={props.contentsRef}
      clearWorkflow={action('clearWorkflow')}
      initialCurrency="usd"
      resumeWorkflow={action('resumeWorkflow')}
      isOnline
      settingsLocation={props.settingsLocation}
      setSettingsLocation={props.setSettingsLocation}
      submitDonation={action('submitDonation')}
      lastError={undefined}
      workflow={props.workflow}
      didResumeWorkflowAtStartup={false}
      myBadge={undefined}
      color={props.me.color}
      firstName={props.me.firstName}
      profileAvatarUrl={props.me.profileAvatarUrl}
      donationAmountsConfig={donationAmountsConfig}
      validCurrencies={Object.keys(donationAmountsConfig)}
      donationReceipts={props.donationReceipts}
      saveAttachmentToDisk={props.saveAttachmentToDisk}
      generateDonationReceiptBlob={props.generateDonationReceiptBlob}
      showToast={props.showToast}
      theme={ThemeType.light}
      updateLastError={action('updateLastError')}
      donationBadge={donationBadge}
      fetchBadgeData={async () => undefined}
      me={props.me}
      myProfileChanged={action('myProfileChanged')}
    />
  );
}

function renderToastManager(): JSX.Element {
  return <div />;
}

function renderPreferencesBlockedPage(
  props: SmartPreferencesBlockedProps
): JSX.Element {
  return (
    <PreferencesBlocked
      i18n={i18n}
      blockedContacts={[]}
      blockedGroups={[]}
      conversationsNotBlocked={[]}
      getPreferredBadge={() => undefined}
      onBlock={action('onBlock')}
      onUnblock={action('onUnblock')}
      theme={ThemeType.light}
      goBack={props.goBack}
    />
  );
}

function renderPreferencesChatFoldersPage(
  props: SmartPreferencesChatFoldersPageProps
): JSX.Element {
  return (
    <PreferencesChatFoldersPage
      i18n={i18n}
      previousLocation={props.previousLocation}
      settingsPaneRef={props.settingsPaneRef}
      changeLocation={action('changeLocation')}
      currentChatFolders={CurrentChatFolders.createEmpty()}
      onOpenEditChatFoldersPage={props.onOpenEditChatFoldersPage}
      onCreateChatFolder={action('onCreateChatFolder')}
      onDeleteChatFolder={action('onDeletChatFolder')}
      onUpdateChatFoldersPositions={action('onUpdateChatFoldersPositions')}
    />
  );
}

function renderPreferencesEditChatFolderPage(
  props: SmartPreferencesEditChatFolderPageProps
): JSX.Element {
  return (
    <PreferencesEditChatFolderPage
      i18n={i18n}
      theme={ThemeType.light}
      previousLocation={{
        tab: NavTab.Settings,
        details: { page: SettingsPage.ChatFolders, previousLocation: null },
      }}
      settingsPaneRef={props.settingsPaneRef}
      existingChatFolderId={props.existingChatFolderId}
      initChatFolderParams={CHAT_FOLDER_DEFAULTS}
      changeLocation={action('changeLocation')}
      onCreateChatFolder={action('onCreateChatFolder')}
      onUpdateChatFolder={action('onUpdateChatFolder')}
      onDeleteChatFolder={action('onDeleteChatFolder')}
      conversations={conversations}
      conversationSelector={conversationSelector}
      preferredBadgeSelector={() => undefined}
    />
  );
}

function renderPreferencesLinkedDevicesPage() {
  return (
    <PreferencesLinkedDevicesPage
      cancelLinking={action('cancelLinking')}
      contactSupport={async (...props) => action('contactSupport')(...props)}
      devices={[]}
      goToQRCodeScanning={action('goToQRCodeScanning')}
      i18n={i18n}
      moveToChoosingTransferMessages={action('moveToChoosingTransferMessages')}
      preferredCameraId={undefined}
      refreshDevices={action('refreshDevices')}
      removeDevice={action('removeDevice')}
      renameDevice={action('renameDevice')}
      resolveTransferMessagesError={async (...args) => {
        action('resolveTransferMessagesError')(...args);
      }}
      sendInfoForLink={action('sendInfoForLink')}
      startLinking={action('startLinking')}
      theme={ThemeType.light}
      viewDebugLog={action('viewDebugLog')}
      workflow={undefined}
    />
  );
}

function renderNotificationProfilesCreateFlow(
  props: SmartNotificationProfilesProps
): JSX.Element {
  return (
    <NotificationProfilesCreateFlow
      contentsRef={props.contentsRef}
      conversations={conversations}
      conversationSelector={conversationSelector}
      createProfile={action('createProfile')}
      i18n={i18n}
      preferredBadgeSelector={() => undefined}
      setSettingsLocation={props.setSettingsLocation}
      theme={ThemeType.light}
    />
  );
}

function renderNotificationProfilesHome(
  props: SmartNotificationProfilesProps
): JSX.Element {
  return (
    <NotificationProfilesHome
      activeProfileId={undefined}
      allProfiles={[]}
      contentsRef={props.contentsRef}
      conversations={conversations}
      conversationSelector={conversationSelector}
      doWeHaveOtherDevices
      hasOnboardingBeenSeen={false}
      i18n={i18n}
      isSyncEnabled
      loading={false}
      markProfileDeleted={action('markProfileDeleted')}
      preferredBadgeSelector={() => undefined}
      setHasOnboardingBeenSeen={action('setHasOnboardingBeenSeen')}
      setIsSyncEnabled={action('setIsSyncEnabled')}
      setSettingsLocation={props.setSettingsLocation}
      setProfileOverride={action('setProfileOverride')}
      theme={ThemeType.light}
      updateProfile={action('updateProfile')}
    />
  );
}

export default {
  title: 'Components/Preferences',
  component: Preferences,
  parameters: {
    layout: 'fullscreen',
  },
  args: {
    i18n,
    backupKey:
      'uy38jh2778hjjhj8lk19ga61s672jsj089r023s6a57809bap92j2yh5t326vv7t',
    backupKeyHash: 'backupkeyhash',
    autoDownloadAttachment: {
      photos: true,
      videos: false,
      audio: false,
      documents: false,
    },
    availableCameras: [
      {
        deviceId:
          'dfbe6effe70b0611ba0fdc2a9ea3f39f6cb110e6687948f7e5f016c111b7329c',
        label: 'FaceTime HD Camera (Built-in) (9fba:bced)',
      },
      {
        deviceId:
          'e2db196a31d50ff9b135299dc0beea67f65b1a25a06d8a4ce76976751bb7a08d',
        label: 'Logitech Webcam (4e72:9058)',
      },
    ],
    availableMicrophones,
    availableSpeakers,
    backupFreeMediaDays: 45,
    backupSubscriptionStatus: { status: 'not-found' },
    backupTier: null,
    badge: undefined,
    blockedContactCount: 0,
    blockedGroupCount: 0,
    currentChatFoldersCount: 0,
    customChatColors: [],
    defaultBubbleColor: DEFAULT_BUBBLE_COLOR,
    deviceName: 'Work Windows ME',
    emojiSkinToneDefault: Emoji.SkinTone.None,
    phoneNumber: '+1 555 123-4567',
    e164: '+15551234567',
    hasAllowSealedSenderFromAnyone: false,
    hasAnyCurrentCustomChatFolders: false,
    hasAudioNotifications: true,
    hasAutoConvertEmoji: true,
    hasAutoDownloadUpdate: true,
    hasAutoLaunch: true,
    hasCallRingtoneNotification: false,
    hasContentProtection: false,
    hasCountMutedConversations: false,
    hasFailedStorySends: false,
    hasHideMenuBar: false,
    hasIncomingCallNotifications: true,
    hasKeyTransparencyDisabled: false,
    hasLinkPreviews: true,
    hasMediaCameraPermissions: true,
    hasMediaPermissions: true,
    hasMessageAudio: true,
    hasMinimizeToAndStartInSystemTray: true,
    hasMinimizeToSystemTray: true,
    hasNotificationAttention: false,
    hasNotifications: true,
    hasPinReminders: false,
    hasPreferContactAvatars: true,
    hasReactionNotifications: true,
    hasReadReceipts: true,
    hasRegistrationLock: false,
    hasRelayCalls: false,
    hasSealedSenderIndicators: true,
    hasSpellCheck: true,
    hasStoriesDisabled: false,
    hasSvrPin: false,
    hasTextFormatting: true,
    hasTypingIndicators: true,
    hasUnreadReminders: true,
    hasKeepMutedChatsArchived: false,
    hourCyclePreferenceSetting: HourCyclePreferenceSetting.FollowSystem,
    initialSpellCheckSetting: true,
    isAutoDownloadUpdatesSupported: true,
    isAutoLaunchSupported: true,
    isHideMenuBarSupported: true,
    isKeyTransparencyAvailable: true,
    isNotificationAttentionSupported: true,
    isSvrPinPending: false,
    isSyncSupported: true,
    isSystemTraySupported: true,
    isInternalUser: false,
    isContentProtectionSupported: true,
    isContentProtectionNeeded: true,
    isMinimizeToAndStartInSystemTraySupported: true,
    lastLocalBackup: undefined,
    lastSyncTime: Date.now(),
    localeOverride: null,
    localBackupFolder: undefined,
    me,
    navTabsCollapsed: false,
    notificationContent: 'name',
    notifyWhileMuted: { calls: false, mentions: true, replies: true },
    osName: 'windows',
    otherTabsUnreadCount: 0,
    settingsLocation: {
      page: SettingsPage.Profile,
      state: ProfileEditorPage.None,
    },
    preferredSystemLocales: ['en'],
    preferredWidthFromStorage: 300,
    previouslyViewedBackupKeyHash: 'hash',
    resolvedLocale: 'en',
    selectedCamera:
      'dfbe6effe70b0611ba0fdc2a9ea3f39f6cb110e6687948f7e5f016c111b7329c',
    selectedMicrophone: { type: 'nonWindowsDefault' },
    selectedSpeaker: {
      type: 'specificDevice',
      // oxlint-disable-next-line typescript/no-non-null-assertion
      device: availableSpeakers.devices[1]!,
    },
    sentMediaQualitySetting: 'standard',
    shouldShowUpdateDialog: false,
    themeSetting: 'system',
    theme: ThemeType.light,
    universalExpireTimer: DurationInSeconds.HOUR,
    unreadCountBadgeType: 'unread-messages',
    weArePrimaryDevice: false,
    whoCanFindMe: PhoneNumberDiscoverability.Discoverable,
    whoCanSeeMe: PhoneNumberSharingMode.Everybody,
    zoomFactor: 1,

    renderDonationsPane: ({
      contentsRef,
      settingsLocation,
      setSettingsLocation,
    }: {
      contentsRef: MutableRefObject<HTMLDivElement | null>;
      settingsLocation: SettingsLocation;
      setSettingsLocation: (settingsLocation: SettingsLocation) => void;
    }) =>
      renderDonationsPane({
        contentsRef,
        settingsLocation,
        setSettingsLocation,
        me,
        donationReceipts: [],
        saveAttachmentToDisk: async () => {
          action('saveAttachmentToDisk')();
          return { fullPath: '/mock/path/to/file.png', name: 'file.png' };
        },

        generateDonationReceiptBlob: async () => {
          action('generateDonationReceiptBlob')();
          return new Blob();
        },
        showToast: action('showToast'),
      }),
    renderNotificationProfilesCreateFlow,
    renderNotificationProfilesHome,
    renderProfileEditor,
    renderToastManager,
    renderUpdateDialog,
    renderPreferencesBlockedPage,
    renderPreferencesChatFoldersPage,
    renderPreferencesEditChatFolderPage,
    renderPreferencesLinkedDevicesPage,
    getConversationsWithCustomColor: () => [],

    addCustomColor: action('addCustomColor'),
    doDeleteAllData: action('doDeleteAllData'),
    editCustomColor: action('editCustomColor'),
    getMessageCountBySchemaVersion: async () => [
      { schemaVersion: 10, count: 1024 },
      { schemaVersion: 8, count: 256 },
    ],
    getMessageSampleForSchemaVersion: async () => [
      { id: 'messageId' } as MessageAttributesType,
    ],
    makeSyncRequest: action('makeSyncRequest'),
    onAllowSealedSenderFromAnyoneChange: action(
      'onAllowSealedSenderFromAnyoneChange'
    ),
    onAudioNotificationsChange: action('onAudioNotificationsChange'),
    onAutoConvertEmojiChange: action('onAutoConvertEmojiChange'),
    onAutoDownloadAttachmentChange: action('onAutoDownloadAttachmentChange'),
    onAutoDownloadUpdateChange: action('onAutoDownloadUpdateChange'),
    onAutoLaunchChange: action('onAutoLaunchChange'),
    onBackupKeyViewed: action('onBackupKeyViewed'),
    onCallRingtoneNotificationChange: action(
      'onCallRingtoneNotificationChange'
    ),
    onContentProtectionChange: action('onContentProtectionChange'),
    onCountMutedConversationsChange: action('onCountMutedConversationsChange'),
    onEmojiSkinToneDefaultChange: action('onEmojiSkinToneDefaultChange'),
    onHasKeyTransparencyDisabledChanged: action(
      'onHasKeyTransparencyDisabledChanged'
    ),
    onHasStoriesDisabledChanged: action('onHasStoriesDisabledChanged'),
    onHideMenuBarChange: action('onHideMenuBarChange'),
    onIncomingCallNotificationsChange: action(
      'onIncomingCallNotificationsChange'
    ),
    onKeepMutedChatsArchivedChange: action('onKeepMutedChatsArchivedChange'),
    onPinRemindersChange: action('onHasPinRemindersChange'),
    onLocaleChange: action('onLocaleChange'),
    onHourCyclePreferenceChange: action('onHourCyclePreferenceChange'),
    onLastSyncTimeChange: action('onLastSyncTimeChange'),
    onLinkPreviewsChange: action('onLinkPreviewsChange'),
    onMediaCameraPermissionsChange: action('onMediaCameraPermissionsChange'),
    onMediaPermissionsChange: action('onMediaPermissionsChange'),
    onMessageAudioChange: action('onMessageAudioChange'),
    onMinimizeToAndStartInSystemTrayChange: action(
      'onMinimizeToAndStartInSystemTrayChange'
    ),
    onMinimizeToSystemTrayChange: action('onMinimizeToSystemTrayChange'),
    onNotificationAttentionChange: action('onNotificationAttentionChange'),
    onNotificationContentChange: action('onNotificationContentChange'),
    onNotificationsChange: action('onNotificationsChange'),
    onNotifyWhileMutedChange: action('onNotifyWhileMutedChange'),
    onPreferContactAvatarsChange: action('onPreferContactAvatarsChange'),
    onReactionNotificationsChange: action('onReactionNotificationsChange'),
    onReadReceiptsChange: action('onReadReceiptsChange'),
    onRegistrationLockChange: action('onRegistrationLockChange'),
    onRelayCallsChange: action('onRelayCallsChange'),
    onResetNotificationSettings: action('onResetNotificationSettings'),
    onSealedSenderIndicatorsChange: action('onSealedSenderIndicatorsChange'),
    onSelectedCameraChange: action('onSelectedCameraChange'),
    onSelectedMicrophoneChange: action('onSelectedMicrophoneChange'),
    onSelectedSpeakerChange: action('onSelectedSpeakerChange'),
    onSentMediaQualityChange: action('onSentMediaQualityChange'),
    onSpellCheckChange: action('onSpellCheckChange'),
    onStartUpdate: action('onStartUpdate'),
    onTextFormattingChange: action('onTextFormattingChange'),
    onThemeChange: action('onThemeChange'),
    onToggleNavTabsCollapse: action('onToggleNavTabsCollapse'),
    onTypingIndicatorsChange: action('onTypingIndicatorsChange'),
    onUniversalExpireTimerChange: action('onUniversalExpireTimerChange'),
    onUnreadCountBadgeTypeChange: action('onUnreadCountBadgeTypeChange'),
    onUnreadRemindersChange: action('onUnreadRemindersChange'),
    onWhoCanFindMeChange: action('onWhoCanFindMeChange'),
    onWhoCanSeeMeChange: action('onWhoCanSeeMeChange'),
    onZoomFactorChange: action('onZoomFactorChange'),
    openFileInFolder: action('openFileInFolder'),
    pickLocalBackupFolder: () =>
      Promise.resolve('/home/signaluser/Signal Backups/'),
    disableLocalBackups: () => Promise.resolve(),
    disableSignalPin: () => Promise.resolve(),
    promptOSAuth: async () => {
      await sleep(1000);
      return 'success';
    },
    refreshCloudBackupStatus: action('refreshCloudBackupStatus'),
    refreshBackupSubscriptionStatus: action('refreshBackupSubscriptionStatus'),
    removeCustomColor: action('removeCustomColor'),
    resumeBackupMediaDownload: action('resumeBackupMediaDownload'),
    pauseBackupMediaDownload: action('pauseBackupMediaDownload'),
    cancelBackupMediaDownload: action('cancelBackupMediaDownload'),
    resetAllChatColors: action('resetAllChatColors'),
    resetDefaultChatColor: action('resetDefaultChatColor'),
    savePreferredLeftPaneWidth: action('savePreferredLeftPaneWidth'),
    setGlobalDefaultBubbleColor: action('setGlobalDefaultBubbleColor'),
    setSettingsLocation: action('setSettingsLocation'),
    showPinChangeModal: action('showPinChangeModal'),
    showToast: action('showToast'),
    startLocalBackupExport: action('startLocalBackupExport'),
    startPlaintextExport: action('startPlaintextExport'),
    validateBackup: async () => {
      return {
        result: validateBackupResult,
      };
    },
    donationReceipts: [],
    internalAddDonationReceipt: action('internalAddDonationReceipt'),
    saveAttachmentToDisk: async () => {
      action('saveAttachmentToDisk')();
      return { fullPath: '/mock/path/to/file.png', name: 'file.png' };
    },
    generateDonationReceiptBlob: async () => {
      action('generateDonationReceiptBlob')();
      return new Blob();
    },
    addVisibleMegaphone: async () => Promise.resolve(),
    internalDeleteAllMegaphones: async () => {
      return Promise.resolve(0);
    },
    __dangerouslyRunAbitraryReadOnlySqlQuery: async () => {
      return Promise.resolve([]);
    },
    cqsTestMode: false,
    setCqsTestMode: action('setCqsTestMode'),
    dredDuration: 0,
    setDredDuration: action('setDredDuration'),
    callStatsIntervalSecs: undefined,
    setCallStatsIntervalSecs: action('setCallStatsIntervalSecs'),
    directMaxBitrate: 1000000,
    setDirectMaxBitrate: action('setDirectMaxBitrate'),
    enableVp9Encode: true,
    setEnableVp9Encode: action('setEnableVp9Encode'),
    enableVp9Decode: true,
    setEnableVp9Decode: action('setEnableVp9Decode'),
    groupMaxBitrate: undefined,
    setGroupMaxBitrate: action('setGroupMaxBitrate'),
    isGroupSvcEnabled: false,
    setIsGroupSvcEnabled: action('setIsGroupSvcEnabled'),
    groupSvcMode: SVC_DEFAULT_MODE,
    setGroupSvcMode: action('setGroupSvcMode'),
    groupSvcModeForScreenshare: SVC_DEFAULT_MODE_FOR_SCREENSHARE,
    setGroupSvcModeForScreenshare: action('setGroupSvcModeForScreenshare'),
    sfuUrl: 'https://sfu.voip.signal.org',
    setSfuUrl: action('setSfuUrl'),
    saveAccountKeysPDF: async () => {
      await sleep(1000);
    },
    forceKeyTransparencyCheck: async () => {
      await sleep(1000);
    },
    keyTransparencySelfHealth: 'ok',
  } satisfies PropsType,
} satisfies Meta<PropsType>;

const Template: StoryFn<PropsType> = args => {
  const [settingsLocation, setSettingsLocation] = useState(
    args.settingsLocation
  );
  return (
    <Preferences
      {...args}
      settingsLocation={settingsLocation}
      setSettingsLocation={(newSettingsLocation: SettingsLocation) => {
        // oxlint-disable-next-line no-console
        console.log('setSettingsLocation:', newSettingsLocation);
        setSettingsLocation(newSettingsLocation);
      }}
    />
  );
};

export const _Preferences = Template.bind({});

export const Account = Template.bind({});
Account.args = {
  settingsLocation: { page: SettingsPage.Account },
};
export const AccountE164Less = Template.bind({});
AccountE164Less.args = {
  phoneNumber: undefined,
  me: { ...me, phoneNumber: undefined },
  settingsLocation: { page: SettingsPage.Account },
};
export const AccountKeys = Template.bind({});
AccountKeys.args = {
  phoneNumber: undefined,
  me: { ...me, phoneNumber: undefined },
  settingsLocation: { page: SettingsPage.AccountKeys },
};
export const General = Template.bind({});
General.args = {
  settingsLocation: { page: SettingsPage.General },
};
export const Appearance = Template.bind({});
Appearance.args = {
  settingsLocation: { page: SettingsPage.Appearance },
};
export const Chats = Template.bind({});
Chats.args = {
  settingsLocation: { page: SettingsPage.Chats },
};
export const ChatFolders = Template.bind({});
ChatFolders.args = {
  settingsLocation: {
    page: SettingsPage.ChatFolders,
    previousLocation: null,
  },
};
export const EditChatFolder = Template.bind({});
EditChatFolder.args = {
  settingsLocation: {
    page: SettingsPage.EditChatFolder,
    chatFolderId: null,
    initChatFolderParams: null,
    previousLocation: null,
  },
};
export const Calls = Template.bind({});
Calls.args = {
  settingsLocation: { page: SettingsPage.Calls },
};
export const Notifications = Template.bind({});
Notifications.args = {
  settingsLocation: { page: SettingsPage.Notifications },
};
export const NotificationsDisabled = Template.bind({});
NotificationsDisabled.args = {
  settingsLocation: { page: SettingsPage.Notifications },
  hasNotifications: false,
  notificationContent: 'off',
};
export const NotificationsWhileMuted = Template.bind({});
NotificationsWhileMuted.args = {
  settingsLocation: { page: SettingsPage.WhileMuted },
};
export const Privacy = Template.bind({});
Privacy.args = {
  settingsLocation: { page: SettingsPage.Privacy },
};
export const DataUsage = Template.bind({});
DataUsage.args = {
  settingsLocation: { page: SettingsPage.DataUsage },
};
export const Donations = Template.bind({});
Donations.args = {
  settingsLocation: { page: SettingsPage.Donations },
};
export const NotificationsPageWithThreeProfiles = Template.bind({});
const threeProfiles = [
  {
    id: 'Weekday' as NotificationProfileIdString,
    name: 'Weekday',
    emoji: Emoji.assertVariant('😬'),
    color: 0xffe3e3fe,

    createdAtMs: Date.now(),

    allowAllCalls: true,
    allowAllMentions: true,

    allowedMembers: new Set([conversation1.id, conversation2.id]),
    scheduleEnabled: true,

    scheduleStartTime: 1800,
    scheduleEndTime: 2300,

    scheduleDaysEnabled: {
      [DayOfWeek.SUNDAY]: false,
      [DayOfWeek.MONDAY]: true,
      [DayOfWeek.TUESDAY]: true,
      [DayOfWeek.WEDNESDAY]: true,
      [DayOfWeek.THURSDAY]: true,
      [DayOfWeek.FRIDAY]: true,
      [DayOfWeek.SATURDAY]: false,
    },
    deletedAtTimestampMs: undefined,
    storageNeedsSync: true,
  },
  {
    id: 'Weekend' as NotificationProfileIdString,
    name: 'Weekend',
    emoji: Emoji.assertVariant('❤️‍🔥'),
    color: 0xffd7d7d9,

    createdAtMs: Date.now(),

    allowAllCalls: true,
    allowAllMentions: true,

    allowedMembers: new Set([conversation1.id, conversation2.id]),
    scheduleEnabled: true,

    scheduleStartTime: 100,
    scheduleEndTime: 1200,

    scheduleDaysEnabled: {
      [DayOfWeek.SUNDAY]: true,
      [DayOfWeek.MONDAY]: false,
      [DayOfWeek.TUESDAY]: false,
      [DayOfWeek.WEDNESDAY]: false,
      [DayOfWeek.THURSDAY]: false,
      [DayOfWeek.FRIDAY]: false,
      [DayOfWeek.SATURDAY]: true,
    },
    deletedAtTimestampMs: undefined,
    storageNeedsSync: true,
  },
  {
    id: 'Random' as NotificationProfileIdString,
    name: 'Random',
    emoji: undefined,
    color: 0xfffef5d0,

    createdAtMs: Date.now(),

    allowAllCalls: true,
    allowAllMentions: true,

    allowedMembers: new Set([conversation1.id, conversation2.id]),
    scheduleEnabled: true,

    scheduleStartTime: 1800,
    scheduleEndTime: 2300,

    scheduleDaysEnabled: {
      [DayOfWeek.SUNDAY]: true,
      [DayOfWeek.MONDAY]: false,
      [DayOfWeek.TUESDAY]: true,
      [DayOfWeek.WEDNESDAY]: false,
      [DayOfWeek.THURSDAY]: true,
      [DayOfWeek.FRIDAY]: false,
      [DayOfWeek.SATURDAY]: true,
    },
    deletedAtTimestampMs: undefined,
    storageNeedsSync: true,
  },
] as const;

NotificationsPageWithThreeProfiles.args = {
  settingsLocation: { page: SettingsPage.Notifications },
  renderNotificationProfilesCreateFlow: (
    props: SmartNotificationProfilesProps
  ) => {
    return (
      <NotificationProfilesCreateFlow
        contentsRef={props.contentsRef}
        conversations={conversations}
        conversationSelector={conversationSelector}
        createProfile={action('createProfile')}
        i18n={i18n}
        setSettingsLocation={props.setSettingsLocation}
        preferredBadgeSelector={() => undefined}
        theme={ThemeType.light}
      />
    );
  },
  renderNotificationProfilesHome: (props: SmartNotificationProfilesProps) => {
    return (
      <NotificationProfilesHome
        activeProfileId={threeProfiles[0].id}
        allProfiles={threeProfiles}
        contentsRef={props.contentsRef}
        conversations={conversations}
        conversationSelector={conversationSelector}
        doWeHaveOtherDevices
        hasOnboardingBeenSeen
        i18n={i18n}
        isSyncEnabled
        loading={false}
        markProfileDeleted={action('markProfileDeleted')}
        preferredBadgeSelector={() => undefined}
        setHasOnboardingBeenSeen={action('setHasOnboardingBeenSeen')}
        setIsSyncEnabled={action('setIsSyncEnabled')}
        setSettingsLocation={props.setSettingsLocation}
        setProfileOverride={action('setProfileOverride)')}
        theme={ThemeType.light}
        updateProfile={action('updateProfile')}
      />
    );
  },
};

export const NotificationsPageWithThreeProfilesAndNoOtherDevices =
  Template.bind({});
NotificationsPageWithThreeProfilesAndNoOtherDevices.args = {
  settingsLocation: { page: SettingsPage.Notifications },
  renderNotificationProfilesCreateFlow: (
    props: SmartNotificationProfilesProps
  ) => {
    return (
      <NotificationProfilesCreateFlow
        contentsRef={props.contentsRef}
        conversations={conversations}
        conversationSelector={conversationSelector}
        createProfile={action('createProfile')}
        i18n={i18n}
        setSettingsLocation={props.setSettingsLocation}
        preferredBadgeSelector={() => undefined}
        theme={ThemeType.light}
      />
    );
  },
  renderNotificationProfilesHome: (props: SmartNotificationProfilesProps) => {
    return (
      <NotificationProfilesHome
        activeProfileId={threeProfiles[0].id}
        allProfiles={threeProfiles}
        contentsRef={props.contentsRef}
        conversations={conversations}
        conversationSelector={conversationSelector}
        doWeHaveOtherDevices={false}
        hasOnboardingBeenSeen
        i18n={i18n}
        isSyncEnabled
        loading={false}
        markProfileDeleted={action('markProfileDeleted')}
        preferredBadgeSelector={() => undefined}
        setHasOnboardingBeenSeen={action('setHasOnboardingBeenSeen')}
        setIsSyncEnabled={action('setIsSyncEnabled')}
        setSettingsLocation={props.setSettingsLocation}
        setProfileOverride={action('setProfileOverride)')}
        theme={ThemeType.light}
        updateProfile={action('updateProfile')}
      />
    );
  },
};

export const DonationsDonateFlow = Template.bind({});
DonationsDonateFlow.args = {
  settingsLocation: { page: SettingsPage.DonationsDonateFlow },
  renderDonationsPane: ({
    contentsRef,
  }: {
    contentsRef: MutableRefObject<HTMLDivElement | null>;
    settingsLocation: SettingsLocation;
    setSettingsLocation: (settingsLocation: SettingsLocation) => void;
  }) =>
    renderDonationsPane({
      contentsRef,
      me,
      donationReceipts: [],
      settingsLocation: { page: SettingsPage.DonationsDonateFlow },
      setSettingsLocation: action('setSettingsLocation'),
      saveAttachmentToDisk: async () => {
        action('saveAttachmentToDisk')();
        return { fullPath: '/mock/path/to/file.png', name: 'file.png' };
      },
      generateDonationReceiptBlob: async () => {
        action('generateDonationReceiptBlob')();
        return new Blob();
      },
      showToast: action('showToast'),
    }),
};
export const DonationReceipts = Template.bind({});
DonationReceipts.args = {
  settingsLocation: { page: SettingsPage.DonationsDonateFlow },
  renderDonationsPane: ({
    contentsRef,
  }: {
    contentsRef: MutableRefObject<HTMLDivElement | null>;
    settingsLocation: SettingsLocation;
    setSettingsLocation: (settingsLocation: SettingsLocation) => void;
  }) =>
    renderDonationsPane({
      contentsRef,
      me,
      donationReceipts: [
        {
          id: '9f9288a1-acb6-4d2e-a4fe-0a736a318a26',
          currencyType: 'usd',
          paymentAmount: 1000,
          timestamp: 1754000413436,
        },
        {
          id: '22defee0-8797-4a49-bac8-1673232706fa',
          currencyType: 'jpy',
          paymentAmount: 1000,
          timestamp: 1753995255509,
        },
      ],
      settingsLocation: { page: SettingsPage.DonationsReceiptList },
      setSettingsLocation: action('setSettingsLocation'),
      saveAttachmentToDisk: async () => {
        action('saveAttachmentToDisk')();
        return { fullPath: '/mock/path/to/file.png', name: 'file.png' };
      },
      generateDonationReceiptBlob: async () => {
        action('generateDonationReceiptBlob')();
        return new Blob();
      },
      showToast: action('showToast'),
    }),
};
export const DonationsHomeWithInProgressDonation = Template.bind({});
DonationsHomeWithInProgressDonation.args = {
  settingsLocation: { page: SettingsPage.Donations },
  renderDonationsPane: ({
    contentsRef,
  }: {
    contentsRef: MutableRefObject<HTMLDivElement | null>;
  }) =>
    renderDonationsPane({
      contentsRef,
      me,
      donationReceipts: [],
      settingsLocation: { page: SettingsPage.Donations },
      setSettingsLocation: action('setSettingsLocation'),
      saveAttachmentToDisk: async () => {
        action('saveAttachmentToDisk')();
        return { fullPath: '/mock/path/to/file.png', name: 'file.png' };
      },
      generateDonationReceiptBlob: async () => {
        action('generateDonationReceiptBlob')();
        return new Blob();
      },
      showToast: action('showToast'),
      workflow: {
        type: 'INTENT_METHOD',
        timestamp: Date.now() - 60,
        paymentMethodId: 'a',
        paymentAmount: 500,
        currencyType: 'USD',
        clientSecret: 'a',
        paymentIntentId: 'a',
        id: 'a',
        returnToken: 'a',
      },
    }),
};

export const DonationsPaypalInProgress = Template.bind({});
DonationsPaypalInProgress.args = {
  settingsLocation: { page: SettingsPage.DonationsDonateFlow },
  renderDonationsPane: ({
    contentsRef,
  }: {
    contentsRef: MutableRefObject<HTMLDivElement | null>;
  }) =>
    renderDonationsPane({
      contentsRef,
      me,
      donationReceipts: [],
      settingsLocation: { page: SettingsPage.DonationsDonateFlow },
      setSettingsLocation: action('setSettingsLocation'),
      saveAttachmentToDisk: async () => {
        action('saveAttachmentToDisk')();
        return { fullPath: '/mock/path/to/file.png', name: 'file.png' };
      },
      generateDonationReceiptBlob: async () => {
        action('generateDonationReceiptBlob')();
        return new Blob();
      },
      showToast: action('showToast'),
      workflow: {
        type: 'PAYPAL_INTENT',
        timestamp: Date.now() - 60,
        paypalPaymentId: 'a',
        paymentAmount: 500,
        currencyType: 'USD',
        id: 'a',
        returnToken: 'a',
        approvalUrl: 'https://www.signal.org',
      },
    }),
};

export const Internal = Template.bind({});
Internal.args = {
  settingsLocation: { page: SettingsPage.Internal },
  isInternalUser: true,
};

export const PrivacyPrimaryDevice = Template.bind({});
PrivacyPrimaryDevice.args = {
  weArePrimaryDevice: true,
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PrivacyBlocked1Contact = Template.bind({});
PrivacyBlocked1Contact.args = {
  blockedContactCount: 1,
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PrivacyBlocked1Group = Template.bind({});
PrivacyBlocked1Group.args = {
  blockedGroupCount: 1,
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PrivacyBlocked1BothWithBlockedAt = Template.bind({});
PrivacyBlocked1BothWithBlockedAt.args = {
  blockedContactCount: 1,
  blockedGroupCount: 1,
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PrivacyBlockedManyContacts = Template.bind({});
PrivacyBlockedManyContacts.args = {
  blockedContactCount: 55,
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PrivacyBlockedManyGroups = Template.bind({});
PrivacyBlockedManyGroups.args = {
  blockedGroupCount: 55,
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PrivacyBlockedManyBoth = Template.bind({});
PrivacyBlockedManyBoth.args = {
  blockedContactCount: 20,
  blockedGroupCount: 20,
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PrivacyWhenPrimary = Template.bind({});
PrivacyWhenPrimary.args = {
  settingsLocation: { page: SettingsPage.Privacy },
  hasSvrPin: true,
  weArePrimaryDevice: true,
};

export const GeneralWhenPrimary = Template.bind({});
GeneralWhenPrimary.args = {
  settingsLocation: { page: SettingsPage.General },
  hasSvrPin: true,
  weArePrimaryDevice: true,
};

export const GeneralWhenPrimaryWithRegLock = Template.bind({});
GeneralWhenPrimaryWithRegLock.args = {
  settingsLocation: { page: SettingsPage.General },
  hasSvrPin: true,
  hasRegistrationLock: true,
  weArePrimaryDevice: true,
};

export const GeneralWhenPrimaryWithoutSignalPin = Template.bind({});
GeneralWhenPrimaryWithoutSignalPin.args = {
  settingsLocation: { page: SettingsPage.General },
  hasSvrPin: false,
  weArePrimaryDevice: true,
};

export const GeneralWhenPrimaryAdvancedPinSettings = Template.bind({});
GeneralWhenPrimaryAdvancedPinSettings.args = {
  settingsLocation: { page: SettingsPage.SignalPinAdvanced },
  hasSvrPin: true,
  weArePrimaryDevice: true,
};

export const GeneralWhenPrimaryAdvancedPinSettingsBackups = Template.bind({});
GeneralWhenPrimaryAdvancedPinSettingsBackups.args = {
  settingsLocation: { page: SettingsPage.SignalPinAdvanced },
  backupTier: BackupLevel.Free,
  hasSvrPin: true,
  weArePrimaryDevice: true,
};

export const GeneralWhenPrimaryAdvancedPinSettingsRegLock = Template.bind({});
GeneralWhenPrimaryAdvancedPinSettingsRegLock.args = {
  settingsLocation: { page: SettingsPage.SignalPinAdvanced },
  hasRegistrationLock: true,
  hasSvrPin: true,
  weArePrimaryDevice: true,
};

export const GeneralWhenPrimaryAdvancedPinSettingsWithoutPin = Template.bind(
  {}
);
GeneralWhenPrimaryAdvancedPinSettingsWithoutPin.args = {
  settingsLocation: { page: SettingsPage.SignalPinAdvanced },
  hasSvrPin: false,
  weArePrimaryDevice: true,
};

export const CustomUniversalExpireTimer = Template.bind({});
CustomUniversalExpireTimer.args = {
  universalExpireTimer: DurationInSeconds.fromSeconds(9000),
  settingsLocation: { page: SettingsPage.Privacy },
};

export const PNPSharingDisabled = Template.bind({});
PNPSharingDisabled.args = {
  whoCanSeeMe: PhoneNumberSharingMode.Nobody,
  whoCanFindMe: PhoneNumberDiscoverability.Discoverable,
  settingsLocation: { page: SettingsPage.PNP },
};

export const PNPDiscoverabilityDisabled = Template.bind({});
PNPDiscoverabilityDisabled.args = {
  whoCanSeeMe: PhoneNumberSharingMode.Nobody,
  whoCanFindMe: PhoneNumberDiscoverability.NotDiscoverable,
  settingsLocation: { page: SettingsPage.PNP },
};

export const BackupDetailsMediaDownloadActive = Template.bind({});
BackupDetailsMediaDownloadActive.args = {
  settingsLocation: { page: SettingsPage.BackupsDetails },
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
  backupTier: BackupLevel.Paid,
  backupSubscriptionStatus: {
    status: 'active',
    cost: {
      amount: 22.99,
      currencyCode: 'USD',
    },
    renewalTimestamp: Date.now() + 20 * DAY,
  },
  backupMediaDownloadStatus: {
    completedBytes: 123_456_789,
    totalBytes: 987_654_321,
    isPaused: false,
    isPausedForCall: false,
    isIdle: false,
  },
};
export const BackupDetailsMediaDownloadPaused = Template.bind({});
BackupDetailsMediaDownloadPaused.args = {
  settingsLocation: { page: SettingsPage.BackupsDetails },
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
  backupTier: BackupLevel.Paid,
  backupSubscriptionStatus: {
    status: 'active',
    cost: {
      amount: 22.99,
      currencyCode: 'USD',
    },
    renewalTimestamp: Date.now() + 20 * DAY,
  },
  backupMediaDownloadStatus: {
    completedBytes: 123_456_789,
    totalBytes: 987_654_321,
    isPaused: true,
    isPausedForCall: false,
    isIdle: false,
  },
};

export const BackupDetailsMediaDownloadPausedForCall = Template.bind({});
BackupDetailsMediaDownloadPausedForCall.args = {
  ...BackupDetailsMediaDownloadPaused.args,
  backupMediaDownloadStatus: {
    completedBytes: 123_456_789,
    totalBytes: 987_654_321,
    isPaused: false,
    isPausedForCall: true,
    isIdle: false,
  },
};

export const BackupDetailsFree = Template.bind({});
BackupDetailsFree.args = {
  settingsLocation: { page: SettingsPage.BackupsDetails },
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
  backupTier: BackupLevel.Free,
  backupSubscriptionStatus: {
    status: 'not-found',
    lastFetchedAtMs: Date.now(),
  },
};

export const BackupsPaidActive = Template.bind({});
BackupsPaidActive.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupTier: BackupLevel.Paid,
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
  backupSubscriptionStatus: {
    status: 'active',
    cost: {
      amount: 22.99,
      currencyCode: 'USD',
    },
    renewalTimestamp: Date.now() + 20 * DAY,
  },
};

export const BackupsPaidLoadingSubscription = Template.bind({});
BackupsPaidLoadingSubscription.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupTier: BackupLevel.Paid,
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
  backupSubscriptionStatus: {
    status: 'active',
    cost: {
      amount: 22.99,
      currencyCode: 'USD',
    },
    renewalTimestamp: Date.now() + 20 * DAY,
    isFetching: true,
    lastFetchedAtMs: Date.now() - HOUR,
  },
};

export const BackupsPaidLoadingFirstTime = Template.bind({});
BackupsPaidLoadingFirstTime.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupTier: BackupLevel.Paid,
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
  backupSubscriptionStatus: {
    status: 'not-found',
    isFetching: true,
  },
};

export const BackupsPaidCanceled = Template.bind({});
BackupsPaidCanceled.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupTier: BackupLevel.Paid,
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
  backupSubscriptionStatus: {
    status: 'pending-cancellation',
    cost: {
      amount: 22.99,
      currencyCode: 'USD',
    },
    expiryTimestamp: Date.now() + 20 * DAY,
  },
};

export const BackupsFree = Template.bind({});
BackupsFree.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupTier: BackupLevel.Free,
};
export const BackupsOff = Template.bind({});
BackupsOff.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupTier: null,
};

export const BackupsLocalBackups = Template.bind({});
BackupsLocalBackups.args = {
  settingsLocation: { page: SettingsPage.Backups },
};

export const BackupsPaidSubscriptionNotFound = Template.bind({});
BackupsPaidSubscriptionNotFound.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupSubscriptionStatus: {
    status: 'not-found',
  },
  backupTier: BackupLevel.Paid,
  cloudBackupStatus: {
    protoSize: 100_000_000,
    createdTimestamp: Date.now() - WEEK,
  },
};

export const BackupsSubscriptionExpired = Template.bind({});
BackupsSubscriptionExpired.args = {
  settingsLocation: { page: SettingsPage.Backups },
  backupTier: null,
  backupSubscriptionStatus: {
    status: 'expired',
  },
};

export const LocalBackups = Template.bind({});
LocalBackups.args = {
  settingsLocation: { page: SettingsPage.LocalBackups },
  previouslyViewedBackupKeyHash: 'hash',
  lastLocalBackup: {
    timestamp: Date.now() - DAY,
    backupsFolder: 'backups',
    snapshotDir: 'backups/snapshot',
  },
  localBackupFolder: '/home/signaluser/Signal Backups/',
};

export const LocalBackupsNeverBackedUp = Template.bind({});
LocalBackupsNeverBackedUp.args = {
  settingsLocation: { page: SettingsPage.LocalBackups },
  previouslyViewedBackupKeyHash: 'hash',
  lastLocalBackup: undefined,
  localBackupFolder: '/home/signaluser/Signal Backups/',
};

export const LocalBackupsSetupChooseFolder = Template.bind({});
LocalBackupsSetupChooseFolder.args = {
  settingsLocation: { page: SettingsPage.LocalBackups },
};

export const LocalBackupsSetupViewBackupKey = Template.bind({});
LocalBackupsSetupViewBackupKey.args = {
  settingsLocation: { page: SettingsPage.LocalBackups },
  localBackupFolder: '/home/signaluser/Signal Backups/',
};

export const ShowingUpdateDialog = Template.bind({});
ShowingUpdateDialog.args = {
  shouldShowUpdateDialog: true,
};

export const NavTabsCollapsed = Template.bind({});
NavTabsCollapsed.args = {
  navTabsCollapsed: true,
};

export const NavTabsCollapsedWithBadges = Template.bind({});
NavTabsCollapsedWithBadges.args = {
  navTabsCollapsed: true,
  hasFailedStorySends: false,
  otherTabsUnreadCount: 1,
};

export const NavTabsCollapsedWithExclamation = Template.bind({});
NavTabsCollapsedWithExclamation.args = {
  navTabsCollapsed: true,
  hasFailedStorySends: true,
  otherTabsUnreadCount: 1,
};
