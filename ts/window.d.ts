// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Captures the globals put in place by preload.js, background.js and others

import type { Store } from 'redux';
import type {
  SystemPreferences,
  DesktopCapturerSource,
  ResolvedHost,
} from 'electron';
import type { assert } from 'chai';
import type { MochaOptions } from 'mocha';
import type { TestElectronArgs } from './types/TestElectronArgs.std.ts';

import type {
  IPCRequest as IPCChallengeRequest,
  IPCResponse as IPCChallengeResponse,
} from './challenge.dom.ts';
import type { OSType } from './util/os/shared.std.ts';
import type { SystemThemeType, ThemeType } from './types/Util.std.ts';
import type { ConversationController } from './ConversationController.preload.ts';
import type { ReduxActions } from './state/types.std.ts';
import type { ScreenShareStatus } from './types/Calling.std.ts';
import type { DialogType } from './types/Dialogs.std.ts';
import type { UpdateDialogOptionsType } from './state/ducks/updates.dom.ts';
import type { MessageCache } from './services/MessageCache.preload.ts';
import type { StateType } from './state/reducer.preload.ts';
import type { CIType } from './CI.preload.ts';
import type { IPCEventsType } from './util/createIPCEvents.preload.ts';
import type { promptOSAuth } from './util/promptOSAuth.sandbox.ts';
import type { SignalContextType } from './windows/context.sandbox.ts';
import type { PropsPreloadType as PreferencesPropsType } from './components/Preferences.dom.tsx';
import type { WindowsNotificationData } from './services/notifications.dom.ts';
import type { QueryStatsOptions } from './sql/main.main.ts';
import type { SocketStatuses } from './textsecure/SocketManager.preload.ts';
import type { SignalClipboardType } from './windows/clipboard.sandbox.ts';
import type { PDFWindowPropsType } from './windows/pdf/types.std.ts';
import type * as sqlChannels from './sql/channels.sandbox.ts';
import type { Unsubscribe } from './services/expiring/createExpiringEntityCleanupService.std.ts';
import type { MenuOptionsType } from './types/menu.std.ts';

export type IPCType = {
  addSetupMenuItems: () => void;
  clearAllWindowsNotifications: () => Promise<void>;
  closeAbout: () => void;
  updater: {
    startUpdate: () => Promise<void>;
    forceCheck: () => Promise<void>;
    onShowUpdateDialog: (
      fn: (dialogType: DialogType, options: UpdateDialogOptionsType) => void
    ) => void;
  };
  crashReports: {
    getCount: () => Promise<number>;
    writeToLog: () => Promise<void>;
    erase: () => Promise<void>;
  };
  sqlChannels: typeof sqlChannels;
  CI:
    | {
        getArgs: () => TestElectronArgs;
        testEvent: (event: unknown) => Promise<void>;
        debug: (info: unknown) => Promise<void>;
        onEvent: (handler: (event: string, data: unknown) => void) => void;
      }
    | undefined;
  resolveHost: (
    hostname: string,
    queryType?: 'A' | 'AAAA'
  ) => Promise<Pick<ResolvedHost, 'endpoints'>>;
  donations: {
    onValidationComplete: (handler: (token: string) => Promise<void>) => void;
    onPaypalApproved: (
      handler: (data: {
        payerId: string | undefined;
        paymentToken: string | undefined;
        returnToken: string;
      }) => Promise<void>
    ) => void;
    onPaypalCanceled: (handler: (returnToken: string) => Promise<void>) => void;
  };
  promptOSAuth: typeof promptOSAuth;
  openFileInFolder: (target: string) => void;
  deleteAllLogs: () => Promise<void>;
  drawAttention: () => void;
  getAutoLaunch: () => Promise<boolean | undefined>;
  getMediaAccessStatus: (
    mediaType: 'screen' | 'microphone' | 'camera'
  ) => Promise<ReturnType<SystemPreferences['getMediaAccessStatus']>>;
  getMediaCameraPermissions: () => Promise<boolean | undefined>;
  openSystemMediaPermissions: (
    mediaType: 'microphone' | 'camera' | 'screenCapture'
  ) => Promise<void>;
  getMediaPermissions: () => Promise<boolean | undefined>;
  whenWindowVisible: () => Promise<void>;
  logAppLoadedEvent?: (options: { processedCount?: number }) => void;
  readyForUpdates: () => void;
  removeSetupMenuItems: () => unknown;
  setAutoHideMenuBar: (value: boolean) => void;
  setAutoLaunch: (value: boolean) => Promise<void>;
  setBadgeCount: (badgeCount: number) => void;
  setMediaPermissions: (value: boolean) => Promise<void>;
  setMediaCameraPermissions: (value: boolean) => Promise<void>;
  setMenuBarVisibility: (value: boolean) => void;
  showDebugLog: (options?: { mode?: 'submit' | 'close' }) => void;
  showCallDiagnostic: () => void;
  showSaveDialog: (defaultPath: string) => Promise<{
    canceled: boolean;
    filePath?: string;
  }>;
  saveHeapSnapshot: () => Promise<void>;
  prepareAttachmentClipboard: () => Promise<string>;
  writeAttachmentClipboardFiles: (
    fileNames: ReadonlyArray<string>
  ) => Promise<void>;
  showOpenFolderDialog: (options?: {
    useMainWindow?: boolean;
    title?: string;
    buttonLabel?: string;
  }) => Promise<{
    canceled: boolean;
    dirPath?: string;
  }>;
  shareDebugLog: () => Promise<string>;
  closeCallDiagnostic: () => void;
  closeDebugLog: () => void;
  updateCallDiagnosticData: (data: string) => void;
  showPermissionsPopup: (
    forCalling: boolean,
    forCamera: boolean
  ) => Promise<void>;
  showSettings: () => void;
  showWindow: () => void;
  showWindowsNotification: (data: WindowsNotificationData) => Promise<void>;
  shutdown: () => void;
  startTrackingQueryStats: () => void;
  stopTrackingQueryStats: (options?: QueryStatsOptions) => void;
  titleBarDoubleClick: () => void;
  updateTrayIcon: (count: number) => void;
  onStopScreenShare: (fn: () => void) => void;
  onSetupAsNewDevice: (listener: () => void) => Unsubscribe;
  onSetupAsStandalone: (listener: () => void) => Unsubscribe;
  onStageLocalBackupForImport: (listener: () => void) => Unsubscribe;
  onSetMenuOptions: (
    listener: (options: MenuOptionsType) => void
  ) => Unsubscribe;
  onPowerMonitorSuspend: (listener: () => void) => Unsubscribe;
  onPowerMonitorResume: (listener: () => void) => Unsubscribe;
  onPowerMonitorLockScreen: (listener: () => void) => Unsubscribe;
  onOpenSettingsTab: (listener: () => void) => Unsubscribe;
  onChallengeResponse: (
    listener: (response: IPCChallengeResponse) => void
  ) => Unsubscribe;
  screenShareStatusChange: (status: ScreenShareStatus) => void;
  showScreenShare: (source: string | undefined) => void;
  setIsCallActive: (isCallActive: boolean) => void;
  getOptionalResourceData: (name: string) => Promise<Uint8Array<ArrayBuffer>>;
  getFreeDiskSpace: () => Promise<number>;
  preferencesChanged: () => void;
  bounceAppIconStart: (isCritical?: boolean) => void;
  bounceAppIconStop: () => void;
  convertHeicImage: (
    uuid: string,
    data: Uint8Array<ArrayBuffer>
  ) => Promise<Uint8Array<ArrayBuffer>>;
  selectCaptureSources: (
    selector: (
      sources: ReadonlyArray<DesktopCapturerSource>
    ) => Promise<DesktopCapturerSource | undefined>
  ) => void;
  copyAttachment: (
    options: {
      path: string;
    } & (
      | {
          from: 'attachment';
          to: 'temporary';
        }
      | {
          from: 'draft';
          to: 'attachment';
        }
    )
  ) => Promise<string>;
};

export type FeatureFlagType = {
  GV2_ENABLE_SINGLE_CHANGE_PROCESSING: boolean;
  GV2_ENABLE_CHANGE_PROCESSING: boolean;
  GV2_ENABLE_STATE_PROCESSING: boolean;
  GV2_ENABLE_PRE_JOIN_FETCH: boolean;
  GV2_MIGRATION_DISABLE_ADD: boolean;
  GV2_MIGRATION_DISABLE_INVITE: boolean;
};

type AboutWindowPropsType = {
  appEnv: string;
  arch: string;
  platform: string;
};

type DebugLogWindowPropsType = {
  downloadLog: (text: string) => unknown;
  fetchLogs: () => Promise<string>;
  uploadLogs: (text: string) => Promise<string>;
  mode: 'submit' | 'close';
};

type CallDiagnosticWindowPropsType = {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => string | null;
};

type PermissionsWindowPropsType = {
  forCamera: boolean;
  forCalling: boolean;
  onAccept: () => void;
  onClose: () => void;
  onHeightChange: (height: number) => void;
};

type ScreenShareWindowPropsType = {
  onStopSharing: () => void;
  presentedSourceName: string | undefined;
  getStatus: () => ScreenShareStatus;
  setRenderCallback: (cb: () => void) => void;
};

type SettingsOnRenderCallbackType = (props: PreferencesPropsType) => void;

type SettingsWindowPropsType = {
  onRender: (callback: SettingsOnRenderCallbackType) => void;
};

export type SignalCoreType = {
  AboutWindowProps?: AboutWindowPropsType;
  PDFWindowProps?: PDFWindowPropsType;
  CallDiagnosticWindowProps?: CallDiagnosticWindowPropsType;
  DebugLogWindowProps?: DebugLogWindowPropsType;
  PermissionsWindowProps?: PermissionsWindowPropsType;
  ScreenShareWindowProps?: ScreenShareWindowPropsType;
  SettingsWindowProps?: SettingsWindowPropsType;

  OS: OSType;

  // Only for debugging in Dev Tools
  Services?: {
    storage: unknown;
    backups: unknown;
    calling: unknown;
    donations: unknown;
  };
  DataReader?: unknown;
  DataWriter?: unknown;
};

declare global {
  // We want to extend various globals, so we need to use interfaces.
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Window {
    getAppInstance: () => string | undefined;
    getBuildCreation: () => number;
    getBuildExpiration: () => number;
    getHostName: () => string;
    getServerPublicParams: () => string;
    getGenericServerPublicParams: () => string;
    getBackupServerPublicParams: () => string;
    getSfuUrl: () => string;
    getIceServerOverride: () => string;
    getSocketStatus: () => SocketStatuses;
    getTitle: () => string;
    waitForEmptyEventQueue: () => Promise<void>;
    getVersion: () => string;
    isAfterVersion: (version: string, anotherVersion: string) => boolean;
    isBeforeVersion: (version: string, anotherVersion: string) => boolean;
    initialTheme?: ThemeType;
    nodeSetImmediate: typeof globalThis.setImmediate;
    platform: string;
    setImmediate: typeof globalThis.setImmediate;
    sendChallengeRequest: (request: IPCChallengeRequest) => void;
    systemTheme: SystemThemeType;

    Signal: SignalCoreType;

    getServerTrustRoots: () => Array<string>;
    logAuthenticatedConnect?: () => void;

    // ========================================================================
    // The types below have been somewhat organized. See DESKTOP-4801
    // ========================================================================

    ConversationController: ConversationController;
    Events: IPCEventsType;
    MessageCache: MessageCache;
    // Note: used in background.html, and not type-checked
    startApp: () => void;

    // IPC
    IPC: IPCType;

    // State
    reduxActions: ReduxActions;
    reduxStore: Store<StateType>;

    // Feature Flags
    Flags: FeatureFlagType;

    // Test only
    SignalCI?: CIType;

    // TODO DESKTOP-4801
    SignalContext: SignalContextType;

    SignalClipboard: SignalClipboardType;

    // Used only in preload to calculate load time
    preloadCompileStartTime: number;
    preloadStartTime: number;
    preloadEndTime: number;

    // Test only
    RETRY_DELAY: boolean;
    assert: typeof assert;
    testUtilities: {
      setup: MochaOptions;
      timeout: number | undefined;
      debug: (info: unknown) => void;
      onTestEvent: (event: unknown) => void;
      initialize: () => Promise<void>;
      prepareTests: () => void;
    };
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Element {
    // WebKit-specific
    scrollIntoViewIfNeeded: (bringToCenter?: boolean) => void;
  }

  // Uint8Array and ArrayBuffer are type-compatible in TypeScript's covariant
  // type checker, but in reality they are not. Let's assert correct use!
  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface Uint8Array {
    __uint8array: never;
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface ArrayBuffer {
    __arrayBuffer: never;
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface SharedArrayBuffer {
    __arrayBuffer: never;
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface StringSplitSplitter<T> {
    [Symbol.split]: (string: string, limit?: number) => T;
  }

  // oxlint-disable-next-line typescript/consistent-type-definitions
  interface String {
    split(splitter: string | RegExp): [string, ...Array<string>];
    split(splitter: string | RegExp, limit: 0): [];
    split(splitter: string | RegExp, limit: 1): [string];
    split(splitter: string | RegExp, limit: 2): [string, string?];
    split(splitter: string | RegExp, limit: 3): [string, string?, string?];
    split(
      splitter: string | RegExp,
      limit: 4
    ): [string, string?, string?, string?];
    split(
      splitter: string | RegExp,
      limit: 5
    ): [string, string?, string?, string?, string?];
    split(splitter: string | RegExp, limit: number): [string, ...Array<string>];
    split(
      splitter: string | RegExp,
      limit?: number
    ): [string, ...Array<string>];
    split<T>(splitter: StringSplitSplitter<T>, limit?: number): T;
    split(
      splitter: string | RegExp | StringSplitSplitter<Array<string>>,
      limit?: number
    ): [string, ...Array<string>];
  }
}
