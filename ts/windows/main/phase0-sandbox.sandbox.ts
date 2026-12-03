// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ipcRenderer as ipc } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { mapValues, throttle } from 'lodash';

import { ToastType } from '../../types/Toast.std.ts';
import * as Errors from '../../types/errors.std.ts';
import { createLogger } from '../../logging/log.std.ts';
import { formatCountForLogging } from '../../logging/formatCountForLogging.std.ts';
import type { IPCType } from '../../window.d.ts';
import { startUpdate, forceCheck } from '../../shims/updateIpc.sandbox.ts';
import type { IpcResponseType as DesktopCapturerResponseType } from '../../util/desktopCapturer.preload.ts';
import { promptOSAuth } from '../../util/promptOSAuth.sandbox.ts';
import { isProduction } from '../../util/version.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { drop } from '../../util/drop.std.ts';
import { explodePromise } from '../../util/explodePromise.std.ts';
import { getSignalConnections } from '../../util/getSignalConnections.dom.ts';
import * as sqlChannels from '../../sql/channels.sandbox.ts';
import type { WindowsNotificationData } from '../../services/notifications.dom.ts';
import { BackupLevel } from '../../services/backups/types.std.ts';
import { isEnabled } from '../../RemoteConfig.std.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { UNAUTHENTICATED_CHANNEL_NAME } from '../../textsecure/constants.std.ts';
import { AggregatedStats } from '../../textsecure/AggregatedStats.std.ts';
import { Environment } from '../../environment.std.ts';
import type { Unsubscribe } from '../../services/expiring/createExpiringEntityCleanupService.std.ts';

const log = createLogger('phase0-sandbox');

let preloadConnectTime = 0;
window.logAuthenticatedConnect = () => {
  if (preloadConnectTime === 0) {
    preloadConnectTime = Date.now();
  }
};

function addIpcListener(
  channel: string,
  // oxlint-disable-next-line typescript/no-explicit-any
  listener: (event: IpcRendererEvent, ...args: Array<any>) => void
): Unsubscribe {
  ipc.on(channel, listener);
  return () => {
    ipc.removeListener(channel, listener);
  };
}

const IPC: IPCType = {
  addSetupMenuItems: () => ipc.send('add-setup-menu-items'),
  clearAllWindowsNotifications: async () => {
    log.info('show window');
    return ipc.invoke('windows-notifications:clear-all');
  },
  closeAbout: () => ipc.send('close-about'),
  updater: {
    startUpdate,
    forceCheck,
    onShowUpdateDialog: fn => {
      ipc.on('show-update-dialog', (_, dialogType, options = {}) => {
        fn(dialogType, options);
      });
    },
  },
  openFileInFolder: (target: string) => {
    ipc.send('show-item-in-folder', target);
  },
  deleteAllLogs: () => ipc.invoke('delete-all-logs'),
  promptOSAuth,
  showSaveDialog: (
    defaultPath: string
  ): Promise<{
    canceled: boolean;
    filePath?: string;
  }> => {
    return ipc.invoke('show-save-dialog', { defaultPath });
  },
  saveHeapSnapshot: () => ipc.invoke('save-heap-snapshot'),
  prepareAttachmentClipboard: () => ipc.invoke('attachment-clipboard:prepare'),
  writeAttachmentClipboardFiles: fileNames =>
    ipc.invoke('attachment-clipboard:write-files', fileNames),
  showOpenFolderDialog: ({
    useMainWindow = false,
    title: dialogTitle,
    buttonLabel,
  } = {}) =>
    ipc.invoke('show-open-folder-dialog', {
      useMainWindow,
      title: dialogTitle,
      buttonLabel,
    }),
  shareDebugLog: async () => {
    const logData = await ipc.invoke('fetch-log');
    const logs: string = await ipc.invoke(
      'DebugLogs.getLogs',
      logData,
      window.navigator.userAgent
    );
    return ipc.invoke('DebugLogs.upload', logs);
  },
  crashReports: {
    getCount: () => ipc.invoke('crash-reports:get-count'),
    writeToLog: () => ipc.invoke('crash-reports:write-to-log'),
    erase: () => ipc.invoke('crash-reports:erase'),
  },
  drawAttention: () => {
    log.info('draw attention');
    ipc.send('draw-attention');
  },
  getAutoLaunch: () => ipc.invoke('get-auto-launch'),
  getMediaAccessStatus: mediaType =>
    ipc.invoke('get-media-access-status', mediaType),
  openSystemMediaPermissions: mediaType =>
    ipc.invoke('open-system-media-permissions', mediaType),
  getMediaPermissions: () => ipc.invoke('settings:get:mediaPermissions'),
  getMediaCameraPermissions: () =>
    ipc.invoke('settings:get:mediaCameraPermissions'),
  logAppLoadedEvent: ({ processedCount }) =>
    ipc.send('signal-app-loaded', {
      // Sequence of events:
      // 1. Preload compile start
      // 2. Preload start
      // 3. Preload end
      //
      // Compile time is thus: start - compileStart
      preloadCompileTime:
        window.preloadStartTime - window.preloadCompileStartTime,

      // Preload time is: end - start
      preloadTime: window.preloadEndTime - window.preloadStartTime,
      connectTime: preloadConnectTime - window.preloadEndTime,
      processedCount,
    }),
  readyForUpdates: () => {
    window.SignalCI?.handleEvent('ready-for-updates', null);
    ipc.send('ready-for-updates');
  },
  removeSetupMenuItems: () => ipc.send('remove-setup-menu-items'),
  setAutoHideMenuBar: autoHide => ipc.send('set-auto-hide-menu-bar', autoHide),
  setAutoLaunch: value => ipc.invoke('set-auto-launch', value),
  setBadgeCount: badgeCount => ipc.send('set-badge-count', badgeCount),
  setMenuBarVisibility: visibility =>
    ipc.send('set-menu-bar-visibility', visibility),
  showDebugLog: (options?: { mode?: 'submit' | 'close' }) => {
    log.info('showDebugLog', options);
    ipc.send('show-debug-log', options);
  },
  showCallDiagnostic: () => {
    log.info('showCallDiagnostic');
    ipc.send('show-call-diagnostic');
  },
  closeCallDiagnostic: () => {
    ipc.send('close-call-diagnostic');
  },
  closeDebugLog: () => {
    ipc.send('close-debug-log');
  },
  updateCallDiagnosticData: (data: string) => {
    ipc.send('update-call-diagnostic-data', data);
  },
  showPermissionsPopup: (forCalling, forCamera) =>
    ipc.invoke('show-permissions-popup', forCalling, forCamera),
  setMediaPermissions: (value: boolean) =>
    ipc.invoke('settings:set:mediaPermissions', value),
  setMediaCameraPermissions: (value: boolean) =>
    ipc.invoke('settings:set:mediaCameraPermissions', value),
  showSettings: () => ipc.send('show-settings'),
  showWindow: () => {
    log.info('show window');
    ipc.send('show-window');
  },
  showWindowsNotification: async (data: WindowsNotificationData) => {
    return ipc.invoke('windows-notifications:show', data);
  },
  shutdown: () => {
    log.info('shutdown');
    ipc.send('shutdown');
  },
  startTrackingQueryStats: () => {
    ipc.send('start-tracking-query-stats');
  },
  stopTrackingQueryStats: options => {
    ipc.send('stop-tracking-query-stats', options);
  },
  titleBarDoubleClick: () => {
    ipc.send('title-bar-double-click');
  },
  updateTrayIcon: unreadCount => ipc.send('update-tray-icon', unreadCount),
  whenWindowVisible,
  onStopScreenShare: fn => ipc.on('stop-screen-share', fn),
  onSetupAsNewDevice: listener =>
    addIpcListener('set-up-as-new-device', () => listener()),
  onSetupAsStandalone: listener =>
    addIpcListener('set-up-as-standalone', () => listener()),
  onStageLocalBackupForImport: listener =>
    addIpcListener('stage-local-backup-for-import', () => listener()),
  onSetMenuOptions: listener =>
    addIpcListener('window:set-menu-options', (_event, options) =>
      listener(options)
    ),
  onPowerMonitorSuspend: listener =>
    addIpcListener('power-channel:suspend', () => listener()),
  onPowerMonitorResume: listener =>
    addIpcListener('power-channel:resume', () => listener()),
  onPowerMonitorLockScreen: listener =>
    addIpcListener('power-channel:lock-screen', () => listener()),
  onOpenSettingsTab: listener =>
    addIpcListener('open-settings-tab', () => listener()),
  onChallengeResponse: listener =>
    addIpcListener('challenge:response', (_event, response) =>
      listener(response)
    ),
  screenShareStatusChange: status =>
    ipc.send('screen-share:status-change', status),
  showScreenShare: source => ipc.send('show-screen-share', source),
  setIsCallActive: isCallActive => ipc.send('set-is-call-active', isCallActive),
  getOptionalResourceData: name =>
    ipc.invoke('OptionalResourceService:getData', name),
  getFreeDiskSpace: () => ipc.invoke('get-free-disk-space'),
  preferencesChanged: () => ipc.send('preferences-changed'),
  bounceAppIconStart: (isCritical = false) =>
    ipc.send('bounce-app-icon-start', isCritical),
  bounceAppIconStop: () => ipc.send('bounce-app-icon-stop'),
  convertHeicImage: (uuid, bytes) => ipc.invoke('convert-image', uuid, bytes),
  selectCaptureSources: selector => {
    ipc.on(
      'select-capture-sources',
      async (_, { id, sources }: DesktopCapturerResponseType) => {
        const selected = await selector(sources);
        ipc.send(`select-capture-sources:${id}:response`, selected);
      }
    );
  },
  sqlChannels,
  resolveHost: (hostname, queryType) =>
    ipc.invoke('net.resolveHost', hostname, queryType),
  donations: {
    onValidationComplete: handler => {
      ipc.on('donation-validation-complete', (_event, { token }) => {
        drop(handler(token));
      });
    },
    onPaypalApproved: handler => {
      ipc.on(
        'donation-paypal-approved',
        (_event, { payerId, paymentToken, returnToken }) => {
          drop(handler({ payerId, paymentToken, returnToken }));
        }
      );
    },
    onPaypalCanceled: handler => {
      ipc.on('donation-paypal-canceled', (_event, { returnToken }) => {
        drop(handler(returnToken));
      });
    },
  },
  CI:
    window.SignalContext.config.ciMode !== false ||
    window.SignalContext.config.environment === Environment.Test
      ? {
          getArgs: () => ipc.sendSync('ci:test-electron:getArgs'),
          testEvent: event => ipc.invoke('ci:test-electron:event', event),
          debug: info => ipc.invoke('ci:test-electron:debug', info),
          onEvent: handler =>
            ipc.on('ci:event', (_, event, data) => {
              handler(event, data);
            }),
        }
      : undefined,
  copyAttachment: options => ipc.invoke('copyAttachment', options),
};

window.IPC = IPC;

const { promise: windowVisible, resolve: resolveWindowVisible } =
  explodePromise<void>();

ipc.on('activate', () => {
  resolveWindowVisible();
});

async function whenWindowVisible(): Promise<void> {
  await windowVisible;
}

window.sendChallengeRequest = request => ipc.send('challenge:request', request);

// Settings-related events

ipc.on('show-keyboard-shortcuts', () => {
  window.Events.showKeyboardShortcuts();
});
ipc.on('add-dark-overlay', () => {
  window.Events.addDarkOverlay();
});
ipc.on('remove-dark-overlay', () => {
  window.Events.removeDarkOverlay();
});

ipc.on('show-sticker-pack', (_event, info) => {
  window.Events.showStickerPack?.(info.packId, info.packKey);
});

ipc.on('show-group-via-link', (_event, info) => {
  strictAssert(typeof info.value === 'string', 'Got an invalid value over IPC');
  drop(window.Events.showGroupViaLink?.(info.value));
});

ipc.on('start-call-lobby', (_event, info) => {
  window.IPC.showWindow();
  window.Events.startCallingLobbyViaToken(info.token);
});

ipc.on('start-call-link', (_event, { key }) => {
  window.reduxActions?.calling?.startCallLinkLobby({ rootKey: key });
});

ipc.on('show-window', () => {
  window.IPC.showWindow();
});

ipc.on('cancel-presenting', () => {
  window.reduxActions?.calling?.cancelPresenting();
});

ipc.on('get-ready-for-shutdown', async () => {
  const { shutdown } = window.Events || {};
  if (!shutdown) {
    log.error('preload shutdown handler: shutdown method not found');
    ipc.send('now-ready-for-shutdown');
    return;
  }

  try {
    await shutdown();
    ipc.send('now-ready-for-shutdown');
  } catch (error) {
    ipc.send('now-ready-for-shutdown', Errors.toLogFormat(error));
  }
});

ipc.on('maybe-request-close-confirmation', async () => {
  const { getIsInCall, requestCloseConfirmation } = window.Events;
  if (!getIsInCall || !getIsInCall() || !requestCloseConfirmation) {
    ipc.send('received-close-confirmation', true);
    return;
  }

  log.info('Requesting close confirmation.');
  ipc.send('requested-close-confirmation');
  const result = await requestCloseConfirmation();
  ipc.send('received-close-confirmation', result);
});

ipc.on('show-release-notes', () => {
  const { showReleaseNotes } = window.Events;
  if (showReleaseNotes) {
    showReleaseNotes();
  }
});

ipc.on('sql-error', () => {
  if (!window.reduxActions) {
    return;
  }

  if (isProduction(window.getVersion())) {
    return;
  }

  window.reduxActions.toast.showToast({
    toastType: ToastType.SQLError,
  });
});

let untoastedMainProcessErrorLogCount = 0;
let untoastedMainProcessErrorLogs: Array<string> = [];
const MAX_MAIN_PROCESS_ERROR_LOGS_TO_CACHE = 5;

ipc.on('logging-error', (_event, logLine) => {
  if (isProduction(window.getVersion())) {
    return;
  }

  if (!isEnabled('desktop.loggingErrorToasts')) {
    return;
  }

  untoastedMainProcessErrorLogCount += 1;
  const numCached = untoastedMainProcessErrorLogs.unshift(logLine);
  if (numCached > MAX_MAIN_PROCESS_ERROR_LOGS_TO_CACHE) {
    untoastedMainProcessErrorLogs.pop();
  }

  throttledHandleMainProcessErrors();
});

const throttledHandleMainProcessErrors = throttle(
  _handleMainProcessErrors,
  5000
);

function _handleMainProcessErrors() {
  if (!window.reduxActions) {
    // Try again in a bit!
    throttledHandleMainProcessErrors();
    return;
  }

  if (untoastedMainProcessErrorLogs.length === 0) {
    return;
  }

  window.reduxActions.toast.showToast({
    toastType: ToastType._InternalMainProcessLoggingError,
    parameters: {
      count: untoastedMainProcessErrorLogCount,
      logLines: untoastedMainProcessErrorLogs,
    },
  });

  untoastedMainProcessErrorLogCount = 0;
  untoastedMainProcessErrorLogs = [];
}

ipc.on(
  'art-creator:uploadStickerPack',
  async (
    event,
    {
      manifest,
      stickers,
    }: {
      manifest: Uint8Array<ArrayBuffer>;
      stickers: ReadonlyArray<Uint8Array<ArrayBuffer>>;
    }
  ) => {
    const packId = await window.Events?.uploadStickerPack(manifest, stickers);

    event.sender.send('art-creator:uploadStickerPack:done', packId);
  }
);

ipc.on(
  'set-media-playback-disabled',
  (_event: unknown, playbackDisabled: unknown) => {
    const { setMediaPlaybackDisabled } = window.Events || {};
    if (setMediaPlaybackDisabled) {
      setMediaPlaybackDisabled(Boolean(playbackDisabled));
    }
  }
);

ipc.on('window:set-window-stats', (_event, stats) => {
  if (!window.reduxActions) {
    return;
  }

  window.reduxActions.user.userChanged({
    isMainWindowMaximized: stats.isMaximized,
    isMainWindowFullScreen: stats.isFullScreen,
  });
});

ipc.on('show-conversation-via-token', (_event, token: string) => {
  const { showConversationViaToken } = window.Events;
  if (showConversationViaToken) {
    showConversationViaToken(token);
  }
});
ipc.on('show-linked-device-via-token', (_event, token: string) => {
  const { showLinkedDeviceViaToken } = window.Events;
  if (showLinkedDeviceViaToken) {
    showLinkedDeviceViaToken(token);
  }
});
ipc.on('show-conversation-via-signal.me', (_event, info) => {
  const { kind, value } = info;
  strictAssert(typeof kind === 'string', 'Got an invalid kind over IPC');
  strictAssert(typeof value === 'string', 'Got an invalid value over IPC');

  const { showConversationViaSignalDotMe } = window.Events;
  if (showConversationViaSignalDotMe) {
    void showConversationViaSignalDotMe(kind, value);
  }
});

ipc.on('unknown-sgnl-link', () => {
  const { unknownSignalLink } = window.Events;
  if (unknownSignalLink) {
    unknownSignalLink();
  }
});

ipc.on('install-sticker-pack', (_event, info) => {
  const { packId, packKey } = info;
  const { installStickerPack } = window.Events;
  if (installStickerPack) {
    void installStickerPack(packId, packKey);
  }
});

type NetworkStatistics = {
  signalConnectionCount?: string;
  unauthorizedConnectionFailures?: string;
  unauthorizedRequestsCompared?: string;
  unauthorizedHealthcheckFailures?: string;
  unauthorizedHealthcheckBadStatus?: string;
  unauthorizedIpVersionMismatches?: string;
};

ipc.on('additional-log-data-request', async event => {
  const ourConversation = window.ConversationController.getOurConversation();
  const ourCapabilities = ourConversation
    ? ourConversation.get('capabilities')
    : undefined;

  const remoteConfig = itemStorage.get('remoteConfig') || {};

  let statistics: Record<string, string>;
  try {
    statistics = await sqlChannels.ipcInvoke(
      'read',
      'getStatisticsForLogging',
      []
    );
  } catch (error) {
    statistics = {};
  }

  let networkStatistics: NetworkStatistics;
  try {
    networkStatistics = {
      signalConnectionCount: formatCountForLogging(
        getSignalConnections().length
      ),
    };
  } catch (error) {
    networkStatistics = {
      signalConnectionCount: undefined,
    };
  }

  const unauthorizedStats = AggregatedStats.loadOrCreateEmpty(
    UNAUTHENTICATED_CHANNEL_NAME
  );
  if (unauthorizedStats.requestsCompared > 0) {
    networkStatistics = {
      ...networkStatistics,
      unauthorizedConnectionFailures: formatCountForLogging(
        unauthorizedStats.connectionFailures
      ),
      unauthorizedRequestsCompared: formatCountForLogging(
        unauthorizedStats.requestsCompared
      ),
      unauthorizedHealthcheckFailures: formatCountForLogging(
        unauthorizedStats.healthcheckFailures
      ),
      unauthorizedHealthcheckBadStatus: formatCountForLogging(
        unauthorizedStats.healthcheckBadStatus
      ),
      unauthorizedIpVersionMismatches: formatCountForLogging(
        unauthorizedStats.ipVersionMismatches
      ),
    };
  }

  const ourAci = itemStorage.user.getAci();
  const ourPni = itemStorage.user.getOptionalPni();

  let backupTierLogCode: string;
  switch (itemStorage.get('backupTier')) {
    case null:
    case undefined:
      backupTierLogCode = 'D1';
      break;
    case BackupLevel.Free:
      backupTierLogCode = 'F1';
      break;
    case BackupLevel.Paid:
      backupTierLogCode = itemStorage.get('backupsSubscriberId') ? 'P1' : 'T1';
      break;
    default:
      backupTierLogCode = 'unknown';
  }

  event.sender.send('additional-log-data-response', {
    backupTierLogCode,
    capabilities: ourCapabilities || {},
    remoteConfig: mapValues(remoteConfig, ({ value, enabled }) => {
      const enableString = enabled ? 'enabled' : 'disabled';
      const valueString = value && value !== 'TRUE' ? ` ${value}` : '';
      return `${enableString}${valueString}`;
    }),
    statistics: {
      ...statistics,
      ...networkStatistics,
    },
    user: {
      deviceId: itemStorage.user.getDeviceId(),
      uuid: ourAci,
      pni: ourPni,
      conversationId: ourConversation && ourConversation.id,
    },
  });
});
