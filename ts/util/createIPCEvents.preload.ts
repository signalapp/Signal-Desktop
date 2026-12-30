// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// TODO: All IPC calls should live in phase0-sandbox.sandbox.ts
// oxlint-disable signal-desktop/enforce-file-suffix
import { ipcRenderer } from 'electron';
import type { SystemPreferences } from 'electron';
import lodash from 'lodash';

import type { ZoomFactorType } from '../types/StorageKeys.std.ts';
import * as Errors from '../types/errors.std.ts';
import * as Stickers from '../types/Stickers.preload.ts';
import * as Settings from '../types/Settings.std.ts';

import { resolveUsernameByLinkBase64 } from '../services/username.preload.ts';
import { isInCall } from '../state/selectors/calling.std.ts';

import * as Registration from './registration.dom.ts';
import { lookupConversationWithoutServiceId } from './lookupConversationWithoutServiceId.preload.ts';
import { createLogger } from '../logging/log.std.ts';
import {
  notificationService,
  type ProcessedNotificationData,
} from '../services/notifications.dom.ts';
import { startJoinViaLink } from '../groups.preload.ts';
import {
  StoryViewModeType,
  StoryViewTargetType,
} from '../types/Stories.std.ts';
import { isValidE164 } from './isValidE164.std.ts';
import { fromWebSafeBase64 } from './webSafeBase64.std.ts';
import { showConfirmationDialog } from './showConfirmationDialog.dom.tsx';
import type {
  EphemeralSettings,
  SettingsValuesType,
  SignalContextSettingName,
  ThemeType,
} from './preload.sandbox.ts';
import { SystemTraySetting } from '../types/SystemTraySetting.std.ts';
import { putStickers } from '../textsecure/WebAPI.preload.ts';
import type { PDFWindowPropsType } from '../windows/pdf/types.std.ts';
import OS from './os/osPreload.dom.ts';
import { NotificationType } from '../types/notifications.std.ts';
import { NavTab, SettingsPage } from '../types/Nav.std.ts';
import type { SharePickerItemsType } from '../types/Share.std.ts';

const { noop } = lodash;

const log = createLogger('createIPCEvents');
const { i18n } = window.SignalContext;

export type IPCEventsValuesType = {
  // IPC-mediated
  autoLaunch: boolean;
  mediaPermissions: boolean;
  mediaCameraPermissions: boolean | undefined;
  zoomFactor: ZoomFactorType;
};

export type IPCEventsCallbacksType = {
  addDarkOverlay: () => void;
  removeDarkOverlay: () => void;

  cleanupDownloads: () => Promise<void>;
  getIsInCall: () => boolean;
  getMediaAccessStatus: (
    mediaType: 'screen' | 'microphone' | 'camera'
  ) => Promise<ReturnType<SystemPreferences['getMediaAccessStatus']>>;
  installStickerPack: (packId: string, key: string) => Promise<void>;
  generatePDF: (args: PDFWindowPropsType) => Promise<Uint8Array<ArrayBuffer>>;
  requestCloseConfirmation: () => Promise<boolean>;
  setMediaPlaybackDisabled: (playbackDisabled: boolean) => void;
  showConversationViaNotification: (data: ProcessedNotificationData) => void;
  showConversationViaToken: (token: string) => void;
  showLinkedDeviceViaToken: (token: string) => void;
  showConversationViaSignalDotMe: (
    kind: string,
    value: string
  ) => Promise<void>;
  showKeyboardShortcuts: () => void;
  showGroupViaLink: (value: string) => Promise<void>;
  showReleaseNotes: () => void;
  showSharePicker: (items: SharePickerItemsType) => void;
  showStickerPack: (packId: string, key: string) => void;
  shutdown: () => Promise<void>;
  startCallingLobbyViaToken: (token: string) => void;
  unknownSignalLink: () => void;
  uploadStickerPack: (
    manifest: Uint8Array<ArrayBuffer>,
    stickers: ReadonlyArray<Uint8Array<ArrayBuffer>>
  ) => Promise<string>;
};

// oxlint-disable-next-line typescript/no-generated-empty-object-type
type ValuesWithGetters = Omit<
  SettingsValuesType,
  // Async - we'll redefine these in IPCEventsGettersType
  | 'autoLaunch'
  | SignalContextSettingName
  | 'localeOverride'
  | 'mediaPermissions'
  | 'mediaCameraPermissions'
  | 'spellCheck'
  | 'contentProtection'
  | 'systemTraySetting'
  | 'themeSetting'
  | 'zoomFactor'
>;

type ValuesWithSetters = Omit<SettingsValuesType, SignalContextSettingName>;

export type IPCEventsUpdatersType = {
  [Key in keyof EphemeralSettings as IPCEventUpdaterType<Key>]?: (
    value: EphemeralSettings[Key]
  ) => void;
};

export type IPCEventGetterType<Key extends keyof SettingsValuesType> =
  `get${Capitalize<Key>}`;

export type IPCEventSetterType<Key extends keyof SettingsValuesType> =
  `set${Capitalize<Key>}`;

export type IPCEventUpdaterType<Key extends keyof SettingsValuesType> =
  `update${Capitalize<Key>}`;

export type ZoomFactorChangeCallback = (zoomFactor: ZoomFactorType) => void;
export type IPCEventsGettersType = {
  [
    Key in keyof ValuesWithGetters as IPCEventGetterType<Key>
  ]: () => ValuesWithGetters[Key];
} & {
  // Async
  getAutoLaunch: () => Promise<boolean>;
  getLocaleOverride: () => Promise<string | null>;
  getMediaPermissions: () => Promise<boolean>;
  getMediaCameraPermissions: () => Promise<boolean>;
  getSpellCheck: () => Promise<boolean>;
  getContentProtection: () => Promise<boolean>;
  getSystemTraySetting: () => Promise<SystemTraySetting>;
  getThemeSetting: () => Promise<ThemeType>;
  getZoomFactor: () => Promise<ZoomFactorType>;
  // Events
  onZoomFactorChange: (callback: ZoomFactorChangeCallback) => void;
  offZoomFactorChange: (callback: ZoomFactorChangeCallback) => void;
};

export type IPCEventsSettersType = {
  [Key in keyof ValuesWithSetters as IPCEventSetterType<Key>]: (
    value: NonNullable<ValuesWithSetters[Key]>
  ) => Promise<void>;
} & {
  setLocaleOverride: (value: string | null) => Promise<void>;
  setMediaPermissions?: (value: boolean) => Promise<void>;
  setMediaCameraPermissions?: (value: boolean) => Promise<void>;
};

export type IPCEventsType = IPCEventsGettersType &
  IPCEventsSettersType &
  IPCEventsUpdatersType &
  IPCEventsCallbacksType;

export function createIPCEvents(
  overrideEvents: Partial<IPCEventsType> = {}
): IPCEventsType {
  let zoomFactorChangeCallbacks: Array<ZoomFactorChangeCallback> = [];
  ipcRenderer.on('zoomFactorChanged', (_event, zoomFactor) => {
    zoomFactorChangeCallbacks.forEach(callback => callback(zoomFactor));
  });

  return {
    // From IPCEventsValuesType
    getAutoLaunch: async () => {
      return (await window.IPC.getAutoLaunch()) ?? false;
    },
    setAutoLaunch: async (value: boolean) => {
      await window.IPC.setAutoLaunch(value);
    },
    getMediaCameraPermissions: async () => {
      return (await window.IPC.getMediaCameraPermissions()) ?? false;
    },
    setMediaCameraPermissions: async () => {
      const forCamera = true;
      await window.IPC.showPermissionsPopup(false, forCamera);
    },
    getMediaPermissions: async () => {
      return (await window.IPC.getMediaPermissions()) ?? false;
    },
    setMediaPermissions: async () => {
      const forCalling = true;
      await window.IPC.showPermissionsPopup(forCalling, false);
    },
    getZoomFactor: () => {
      return ipcRenderer.invoke('getZoomFactor');
    },
    setZoomFactor: async zoomFactor => {
      ipcRenderer.send('setZoomFactor', zoomFactor);
    },

    // From IPCEventsGettersType
    onZoomFactorChange: callback => {
      zoomFactorChangeCallbacks.push(callback);
    },
    offZoomFactorChange: toRemove => {
      zoomFactorChangeCallbacks = zoomFactorChangeCallbacks.filter(
        callback => toRemove !== callback
      );
    },

    // From EphemeralSettings
    getLocaleOverride: async () => {
      return (await getEphemeralSetting('localeOverride')) ?? null;
    },
    setLocaleOverride: async (value: string | null) => {
      await setEphemeralSetting('localeOverride', value);
      window.SignalContext.restartApp();
    },
    getContentProtection: async () => {
      return (
        !window.SignalContext.config.disableScreenSecurity &&
        ((await getEphemeralSetting('contentProtection')) ??
          Settings.isContentProtectionEnabledByDefault(
            OS,
            window.SignalContext.config.osRelease
          ))
      );
    },
    setContentProtection: async (value: boolean) => {
      await setEphemeralSetting('contentProtection', value);
    },
    getSpellCheck: async () => {
      return (await getEphemeralSetting('spellCheck')) ?? false;
    },
    setSpellCheck: async (value: boolean) => {
      await setEphemeralSetting('spellCheck', value);
    },
    getSystemTraySetting: async () => {
      return (
        (await getEphemeralSetting('systemTraySetting')) ??
        SystemTraySetting.Uninitialized
      );
    },
    setSystemTraySetting: async (value: SystemTraySetting) => {
      await setEphemeralSetting('systemTraySetting', value);
    },
    getThemeSetting: async () => {
      return (await getEphemeralSetting('themeSetting')) ?? 'system';
    },
    setThemeSetting: async (value: ThemeType) => {
      await setEphemeralSetting('themeSetting', value);
    },

    // From IPCEventsCallbacksType
    addDarkOverlay: () => {
      const elems = document.querySelectorAll('.dark-overlay');
      if (elems.length) {
        return;
      }
      const newOverlay = document.createElement('div');
      newOverlay.className = 'dark-overlay';
      newOverlay.addEventListener('click', () => {
        newOverlay.remove();
      });
      document.body.prepend(newOverlay);
    },
    removeDarkOverlay: () => {
      const elems = document.querySelectorAll('.dark-overlay');

      for (const elem of elems) {
        elem.remove();
      }
    },
    cleanupDownloads: async () => {
      await ipcRenderer.invoke('cleanup-downloads');
    },
    getIsInCall: (): boolean => {
      return isInCall(window.reduxStore.getState());
    },
    getMediaAccessStatus: async (
      mediaType: 'screen' | 'microphone' | 'camera'
    ) => {
      return window.IPC.getMediaAccessStatus(mediaType);
    },
    installStickerPack: async (packId, key) => {
      void Stickers.downloadStickerPack(packId, key, {
        finalStatus: 'installed',
        actionSource: 'ui',
      });
    },
    generatePDF: (args: PDFWindowPropsType) => {
      return ipcRenderer.invoke('pdf:generate', args);
    },
    requestCloseConfirmation: async (): Promise<boolean> => {
      try {
        await new Promise<void>((resolve, reject) => {
          showConfirmationDialog({
            cancelText: i18n(
              'icu:ConfirmationDialog__Title--close-requested-not-now'
            ),
            confirmStyle: 'strong-destructive',
            title: i18n(
              'icu:ConfirmationDialog__Title--in-call-close-requested'
            ),
            // @ts-expect-error ConfirmationDialog migration: Needs title
            description: null,
            okText: i18n('icu:close'),
            reject: () => reject(),
            resolve: () => resolve(),
          });
        });
        log.info('requestCloseConfirmation: Close confirmed by user.');
        window.reduxActions.calling.hangUpActiveCall(
          'User confirmed in-call close.'
        );
        return true;
      } catch {
        log.info('requestCloseConfirmation: Close canceled by user.');
        return false;
      }
    },
    setMediaPlaybackDisabled: (playbackDisabled: boolean) => {
      window.reduxActions?.lightbox.setPlaybackDisabled(playbackDisabled);
      if (playbackDisabled) {
        window.reduxActions?.audioPlayer.pauseVoiceNotePlayer();
      }
    },
    showConversationViaNotification(data: ProcessedNotificationData) {
      const { type, conversationId } = data;

      if (!conversationId) {
        window.reduxActions.app.openInbox();
        return;
      }

      if (type === NotificationType.UnreadReminder) {
        window.reduxActions.conversations.showConversation({ conversationId });
        return;
      }

      if (
        type !== NotificationType.Message &&
        type !== NotificationType.Reaction
      ) {
        window.reduxActions.app.openInbox();
        return;
      }

      const { messageId, storyId } = data;

      if (storyId) {
        window.reduxActions.stories.viewStory({
          storyId,
          storyViewMode: StoryViewModeType.Single,
          viewTarget: StoryViewTargetType.Replies,
        });
      } else {
        window.reduxActions.conversations.showConversation({
          conversationId,
          messageId: messageId ?? undefined,
        });
      }
    },
    showConversationViaToken(token: string) {
      const data = notificationService.resolveToken(token);
      if (!data) {
        window.reduxActions.app.openInbox();
      } else {
        window.Events.showConversationViaNotification(data);
      }
    },
    showLinkedDeviceViaToken(token: string) {
      const data = notificationService.resolveToken(token);
      if (data?.type !== NotificationType.LinkedDevice) {
        window.reduxActions.app.openInbox();
        return;
      }

      window.reduxActions.nav.changeLocation({
        tab: NavTab.Settings,
        details: {
          page: SettingsPage.LinkedDevices,
          showDevice: {
            deviceId: data.deviceId,
            createdAt: data.createdAt,
          },
        },
      });
    },
    async showConversationViaSignalDotMe(kind: string, value: string) {
      if (!Registration.everDone()) {
        log.info(
          'showConversationViaSignalDotMe: Not registered, returning early'
        );
        return;
      }

      const { showUserNotFoundModal } = window.reduxActions.globalModals;

      let conversationId: string | undefined;

      try {
        if (kind === 'phoneNumber') {
          if (isValidE164(value, true)) {
            conversationId = await lookupConversationWithoutServiceId({
              type: 'e164',
              e164: value,
              phoneNumber: value,
              showUserNotFoundModal,
              setIsFetchingUUID: noop,
            });
          }
        } else if (kind === 'encryptedUsername') {
          const usernameBase64 = fromWebSafeBase64(value);
          const username = await resolveUsernameByLinkBase64(usernameBase64);
          if (username != null) {
            conversationId = await lookupConversationWithoutServiceId({
              type: 'username',
              username,
              showUserNotFoundModal,
              setIsFetchingUUID: noop,
            });
          }
        }

        if (conversationId != null) {
          window.reduxActions.conversations.showConversation({
            conversationId,
          });
          return;
        }
      } catch (error) {
        log.warn(
          'showConversationViaSignalDotMe: got error',
          Errors.toLogFormat(error)
        );
        showUnknownSgnlLinkModal();
        return;
      }

      log.info('showConversationViaSignalDotMe: invalid E164');
      showUnknownSgnlLinkModal();
    },
    showKeyboardShortcuts: () =>
      window.reduxActions.globalModals.showShortcutGuideModal(),
    showGroupViaLink: async value => {
      // We can get these events even if the user has never linked this instance.
      if (!Registration.everDone()) {
        log.warn('showGroupViaLink: Not registered, returning early');
        return;
      }
      try {
        await startJoinViaLink(value);
      } catch (error) {
        log.error(
          'showGroupViaLink: Ran into an error!',
          Errors.toLogFormat(error)
        );
        window.reduxActions.globalModals.showErrorModal({
          title: i18n('icu:GroupV2--join--general-join-failure--title'),
          description: i18n('icu:GroupV2--join--general-join-failure'),
        });
      }
    },
    showReleaseNotes: () => {
      const { showWhatsNewModal } = window.reduxActions.globalModals;
      showWhatsNewModal();
    },
    showStickerPack: (packId, key) => {
      // We can get these events even if the user has never linked this instance.
      if (!Registration.everDone()) {
        log.warn('showStickerPack: Not registered, returning early');
        return;
      }
      window.reduxActions.globalModals.showStickerPackPreview(packId, key);
    },
    showSharePicker: items => {
      // We can get these events even if the user has never linked this instance.
      if (!Registration.everDone()) {
        log.warn('showSharePicker: Not registered, returning early');
        return;
      }
      window.reduxActions.globalModals.toggleSharePicker(items);
    },
    shutdown: () => Promise.resolve(),
    startCallingLobbyViaToken(token: string) {
      const data = notificationService.resolveToken(token);
      if (!data) {
        return;
      }
      window.reduxActions?.calling?.startCallingLobby({
        conversationId: data.conversationId,
        isVideoCall: true,
      });
    },
    unknownSignalLink: () => {
      log.warn('unknownSignalLink: Showing error dialog');
      showUnknownSgnlLinkModal();
    },
    uploadStickerPack: (
      manifest: Uint8Array<ArrayBuffer>,
      stickers: ReadonlyArray<Uint8Array<ArrayBuffer>>
    ): Promise<string> => {
      return putStickers(manifest, stickers, () =>
        ipcRenderer.send('art-creator:onUploadProgress')
      );
    },
    ...overrideEvents,
  };
}

function showUnknownSgnlLinkModal(): void {
  window.reduxActions.globalModals.showErrorModal({
    title: i18n('icu:ErrorModal--title'),
    description: i18n('icu:unknown-sgnl-link'),
  });
}

function getEphemeralSetting<Name extends keyof EphemeralSettings>(
  name: Name
): Promise<EphemeralSettings[Name]> {
  return ipcRenderer.invoke(`settings:get:${name}`);
}

function setEphemeralSetting<Name extends keyof EphemeralSettings>(
  name: Name,
  value: EphemeralSettings[Name]
): Promise<void> {
  return ipcRenderer.invoke(`settings:set:${name}`, value);
}
