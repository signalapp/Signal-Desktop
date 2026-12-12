// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from './logging/log.std.ts';
import { formatPrintArgs } from './util/formatPrintArgs.std.ts';
import { explodePromise } from './util/explodePromise.std.ts';
import { missingCaseError } from './util/missingCaseError.std.ts';
import { backupsService } from './services/backups/index.preload.ts';
import { notificationService } from './services/notifications.dom.ts';
import { challengeHandler } from './services/challengeHandler.preload.ts';
import { passwordRotationService } from './services/passwordRotation.preload.ts';
import { AttachmentBackupManager } from './jobs/AttachmentBackupManager.preload.ts';
import { migrateAllMessages } from './messages/migrateMessageData.preload.ts';
import { SECOND } from './util/durations/index.std.ts';
import { isSignalRoute } from './util/signalRoutes.std.ts';
import { strictAssert } from './util/assert.std.ts';
import { MessageModel } from './models/messages.dom.ts';
import { itemStorage } from './textsecure/Storage.dom.ts';
import { BackupLevel } from './services/backups/types.std.ts';
import { fromHex } from './Bytes.std.ts';
import { RegistrationStage } from './types/StandaloneRegistration.std.ts';
import { PhoneNumberDiscoverability } from './util/phoneNumberDiscoverability.std.ts';
import {
  createPIN,
  finishProfileEntryStage,
  moveToCaptchaStage,
  moveToVerificationStage,
  startConfirmingPIN,
  submitVerificationCode,
} from './state/ducks/standaloneInstaller.preload.ts';

import type {
  IPCRequest as ChallengeRequestType,
  IPCResponse as ChallengeResponseType,
} from './challenge.dom.ts';
import type { RegistrationWorkflow } from './types/StandaloneRegistration.std.ts';
import type { StateDispatch } from './state/types.std.ts';
import type { StandaloneInstallerActionType } from './state/ducks/standaloneInstaller.preload.ts';
import type { MessageAttributesType } from './model-types.std.ts';
import type { SocketStatuses } from './textsecure/SocketManager.preload.ts';
import {
  requestUnlink,
  type RestoreResponseType,
} from './textsecure/WebAPI.preload.ts';
import {
  runStorageServiceSyncJob,
  runStorageServiceUploadJob,
} from './services/storage.preload.ts';
import { storageJobQueue } from './util/JobQueue.std.ts';
import { drop } from './util/drop.std.ts';
import { NotificationType } from './types/notifications.std.ts';

const log = createLogger('CI');

type ResolveType = (data: unknown) => void;

export type CIType = {
  deviceName: string;
  getConversationId: (address: string | null) => string | null;
  createNotificationToken: (address: string) => string | undefined;
  getMessagesBySentAt: (
    sentAt: number
  ) => Promise<ReadonlyArray<MessageAttributesType>>;
  getMessagesInDBBySentAt: (
    sentAt: number
  ) => Promise<ReadonlyArray<MessageAttributesType>>;
  getScheduledMessages: () => Promise<ReadonlyArray<MessageAttributesType>>;
  updateScheduledSendAt: (
    messageId: string,
    scheduledSendAt: number | null
  ) => Promise<boolean>;
  getPendingEventCount: (event: string) => number;
  getSocketStatus: () => SocketStatuses;
  handleEvent: (event: string, data: unknown) => unknown;
  setProvisioningURL: (url: string) => unknown;
  setPreloadCacheHit: (value: boolean) => unknown;
  solveChallenge: (response: ChallengeResponseType) => unknown;
  waitForEvent: (
    event: string,
    options: {
      timeout?: number;
      ignorePastEvents?: boolean;
    }
  ) => unknown;
  openSignalRoute: (url: string) => Promise<void>;
  migrateAllMessages: () => Promise<void>;
  exportLocalBackup: (backupsBaseDir: string) => Promise<string>;
  stageLocalBackupForImport: (snapshotDir: string) => Promise<void>;
  uploadBackup: () => Promise<void>;
  unlink: () => void;
  print: (...args: ReadonlyArray<unknown>) => void;
  resetReleaseNoteAndMegaphoneFetcher: () => void;
  forceUnprocessed: boolean;
  setMediaPermissions: () => Promise<void>;
  maybeUpdateMaxAudioLevel: (level: number) => void;
  getAndResetMaxAudioLevel: () => number | undefined;
  startStandaloneRegistration: () => void;
  registerStandalone: (options: RegisterStandaloneOptionsType) => Promise<void>;
  saveSVR2RestoreResponse: (response: RestoreResponseType) => void;
  getSVR2RestoreResponse: () => RestoreResponseType | undefined;
  fetchManifestForPrimary: () => void;
  uploadStorageService: () => Promise<void>;
  pauseStorageService: () => Promise<void>;
  resumeStorageService: () => void;
  rotatePassword: () => Promise<void>;
};

/** Answers for each standalone registration screen. */
export type RegisterStandaloneOptionsType = Readonly<{
  e164: string;
  verificationCode: string;
  firstName: string;
  pin: string;
}>;

export type GetCIOptionsType = Readonly<{
  deviceName: string;
  forceUnprocessed: boolean;
}>;

export function getCI({
  deviceName,
  forceUnprocessed,
}: GetCIOptionsType): CIType {
  const eventListeners = new Map<string, Array<ResolveType>>();
  const completedEvents = new Map<string, Array<unknown>>();

  window.IPC.CI?.onEvent(handleEvent);

  function waitForEvent(
    event: string,
    options: {
      timeout?: number;
      ignorePastEvents?: boolean;
    } = {}
  ) {
    const timeout = options?.timeout ?? 60 * SECOND;

    if (!options?.ignorePastEvents) {
      const pendingCompleted = completedEvents.get(event) || [];
      if (pendingCompleted.length) {
        const pending = pendingCompleted.shift();
        log.info(`resolving pending result for ${event}`, pending);

        if (pendingCompleted.length === 0) {
          completedEvents.delete(event);
        }

        return pending;
      }
    }

    log.info(`waiting for event ${event}`);
    const { resolve, reject, promise } = explodePromise();

    const timer = setTimeout(() => {
      reject(new Error('Timed out'));
    }, timeout);

    let list = eventListeners.get(event);
    if (!list) {
      list = [];
      eventListeners.set(event, list);
    }

    list.push((value: unknown) => {
      clearTimeout(timer);
      resolve(value);
    });

    return promise;
  }

  function getPendingEventCount(event: string): number {
    const completed = completedEvents.get(event) || [];
    return completed.length;
  }

  function setProvisioningURL(url: string): void {
    handleEvent('provisioning-url', url);
  }

  function setPreloadCacheHit(value: boolean): void {
    handleEvent('preload-cache-hit', value);
  }

  function handleEvent(event: string, data: unknown): void {
    const list = eventListeners.get(event) || [];
    const resolve = list.shift();

    if (resolve) {
      if (list.length === 0) {
        eventListeners.delete(event);
      }

      log.info(`got event ${event} with data`, data);
      resolve(data);
      return;
    }

    log.info(`postponing event ${event}`);

    let resultList = completedEvents.get(event);
    if (!resultList) {
      resultList = [];
      completedEvents.set(event, resultList);
    }
    resultList.push(data);
  }

  function solveChallenge(response: ChallengeResponseType): void {
    challengeHandler.onResponse(response);
  }

  async function getMessagesBySentAt(sentAt: number) {
    const messages = await getMessagesInDBBySentAt(sentAt);
    return messages.map(
      m => window.MessageCache.register(new MessageModel(m)).attributes
    );
  }

  async function getMessagesInDBBySentAt(sentAt: number) {
    return window.IPC.sqlChannels.ipcInvoke<
      ReadonlyArray<MessageAttributesType>
    >('read', 'getMessagesBySentAt', [sentAt]);
  }

  async function getScheduledMessages() {
    return window.IPC.sqlChannels.ipcInvoke<
      ReadonlyArray<MessageAttributesType>
    >('read', 'getScheduledMessagesDueBefore', [Number.MAX_SAFE_INTEGER]);
  }

  async function updateScheduledSendAt(
    messageId: string,
    scheduledSendAt: number | null
  ) {
    return window.IPC.sqlChannels.ipcInvoke<boolean>(
      'write',
      'updateScheduledSendAt',
      [messageId, scheduledSendAt]
    );
  }

  function getConversationId(address: string | null): string | null {
    return window.ConversationController.getConversationId(address);
  }

  function createNotificationToken(address: string): string | undefined {
    const id = window.ConversationController.getConversationId(address);
    if (!id) {
      return undefined;
    }

    return notificationService._createToken({
      type: NotificationType.Message,
      messageId: 'messageId',
      sentAt: 2131232,
      storyId: null,
      conversationId: id,
      title: 'something',
      body: 'another thing',
      iconUrl: null,
      iconTempPath: null,
      silent: false,
    });
  }

  async function openSignalRoute(url: string) {
    strictAssert(
      isSignalRoute(url),
      `openSignalRoute: not a valid signal route ${url}`
    );
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.hidden = true;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  async function exportLocalBackup(backupsBaseDir: string): Promise<string> {
    const { snapshotDir } = await backupsService.exportLocalBackup({
      backupsBaseDir,
      onProgress: () => null,
      abortSignal: new AbortController().signal,
    });
    return snapshotDir;
  }

  async function stageLocalBackupForImport(snapshotDir: string): Promise<void> {
    const { error } =
      await backupsService.stageLocalBackupForImport(snapshotDir);
    if (error) {
      throw new Error(error);
    }
  }

  async function uploadBackup() {
    await itemStorage.put('backupTier', BackupLevel.Paid);
    await backupsService._upload();
    await AttachmentBackupManager.waitForIdle();

    // Remove the disclaimer from conversation hero for screenshot backup test
    await itemStorage.put('isRestoredFromBackup', true);
  }

  function unlink() {
    requestUnlink();
  }

  function print(...args: ReadonlyArray<unknown>) {
    handleEvent('print', formatPrintArgs(args));
  }

  function getSocketStatus() {
    return window.getSocketStatus();
  }

  async function resetReleaseNoteAndMegaphoneFetcher() {
    await Promise.all([
      itemStorage.put('releaseNotesVersionWatermark', '7.0.0-alpha.1'),
      itemStorage.put('releaseNotesPreviousManifestHash', ''),
      itemStorage.put('releaseNotesNextFetchTime', Date.now()),
    ]);
  }

  async function setMediaPermissions() {
    await window.IPC.setMediaPermissions(true);
  }

  let maxAudioLevel: number | undefined;

  function maybeUpdateMaxAudioLevel(level: number) {
    if (maxAudioLevel === undefined || maxAudioLevel < level) {
      maxAudioLevel = level;
    }
  }

  // Tracker for maximum received audio level in a 1:1 call
  // We get and reset because:
  // (a) updates are frequent (every 200ms) and
  // (b) current test use cases want "max since I last asked"
  function getAndResetMaxAudioLevel(): number | undefined {
    const level = maxAudioLevel;
    maxAudioLevel = undefined;
    return level;
  }

  function startStandaloneRegistration() {
    window.reduxActions.app.openStandalone();
  }

  function describeStandaloneWorkflow(
    workflow: RegistrationWorkflow | undefined
  ): string {
    if (workflow == null) {
      return '<none>';
    }
    if (workflow.status == null) {
      return workflow.stage;
    }
    return `${workflow.stage} (${workflow.status.type})`;
  }

  function isStandaloneStageFailed(workflow: RegistrationWorkflow): boolean {
    return workflow.status?.type === 'failed';
  }

  function isStandaloneStageReady(workflow: RegistrationWorkflow): boolean {
    if (workflow.status == null) {
      return true;
    }
    if (workflow.status.type !== 'ready') {
      return false;
    }
    if (workflow.stage === RegistrationStage.VERIFICATION_CODE) {
      return workflow.codeSendCount > 0;
    }
    return true;
  }

  /** Resolves with the next stage waiting for input, or null once registration is done. */
  function waitForNextStandaloneStage(
    previousStage: RegistrationStage | null
  ): Promise<RegistrationWorkflow | null> {
    const store = window.reduxStore;

    return new Promise((resolve, reject) => {
      function stopWaiting(): void {
        clearTimeout(timer);
        unsubscribe();
      }

      function check(): void {
        const { workflow, fatalError } = store.getState().standaloneInstaller;
        if (fatalError != null) {
          stopWaiting();
          reject(new Error(`registerStandalone: fatal error ${fatalError}`));
          return;
        }
        // Not started yet
        if (workflow == null && previousStage == null) {
          return;
        }
        // Done after the last stage
        if (workflow == null) {
          stopWaiting();
          resolve(null);
          return;
        }
        if (isStandaloneStageFailed(workflow)) {
          stopWaiting();
          reject(
            new Error(
              `registerStandalone: ${describeStandaloneWorkflow(workflow)}`
            )
          );
          return;
        }
        if (workflow.stage === previousStage) {
          return;
        }
        if (!isStandaloneStageReady(workflow)) {
          return;
        }
        stopWaiting();
        resolve(workflow);
      }

      // Below the mock tests' 60s timeout, so this error names the stuck stage
      const timer = setTimeout(() => {
        stopWaiting();
        const { workflow } = store.getState().standaloneInstaller;
        reject(
          new Error(
            `registerStandalone: timed out after ${previousStage ?? '<start>'}, ` +
              `at ${describeStandaloneWorkflow(workflow)}`
          )
        );
      }, 15 * SECOND);
      const unsubscribe = store.subscribe(check);
      check();
    });
  }

  /** Runs the actions each standalone registration screen would, without the UI. */
  async function registerStandalone({
    e164,
    verificationCode,
    firstName,
    pin,
  }: RegisterStandaloneOptionsType): Promise<void> {
    const dispatch = window.reduxStore
      .dispatch as StateDispatch<StandaloneInstallerActionType>;

    async function handleStage(workflow: RegistrationWorkflow): Promise<void> {
      if (workflow.stage === RegistrationStage.PHONE_NUMBER) {
        await dispatch(moveToCaptchaStage({ phoneNumber: e164, workflow }));
        return;
      }

      if (workflow.stage === RegistrationStage.CAPTCHA) {
        const verificationStarted = dispatch(
          moveToVerificationStage({ workflow })
        );
        const challengeEvent = await waitForEvent('challenge', {});
        const challenge = challengeEvent as ChallengeRequestType;
        solveChallenge({ seq: challenge.seq, data: { captcha: 'unused' } });
        await verificationStarted;
        return;
      }

      if (workflow.stage === RegistrationStage.VERIFICATION_CODE) {
        await dispatch(
          submitVerificationCode({ code: verificationCode, workflow })
        );
        return;
      }

      if (workflow.stage === RegistrationStage.PROFILE_ENTRY) {
        const phoneNumberDiscoverability =
          workflow.profileData?.phoneNumberDiscoverability ??
          PhoneNumberDiscoverability.Discoverable;
        await dispatch(
          finishProfileEntryStage({
            profileData: { firstName, phoneNumberDiscoverability },
            workflow,
          })
        );
        return;
      }

      if (workflow.stage === RegistrationStage.CREATE_PIN) {
        dispatch(startConfirmingPIN({ pin, workflow }));
        return;
      }

      if (workflow.stage === RegistrationStage.CREATE_PIN_CONFIRM) {
        await dispatch(createPIN({ pin, workflow }));
        return;
      }

      // Not reached when registering a new number without a PIN
      if (
        workflow.stage === RegistrationStage.VERIFY_PIN ||
        workflow.stage === RegistrationStage.ACCOUNT_LOCKED ||
        workflow.stage === RegistrationStage.UPDATE_REQUIRED
      ) {
        throw new Error(
          `registerStandalone: ${workflow.stage} is not supported`
        );
      }

      throw missingCaseError(workflow);
    }

    async function next(
      previousStage: RegistrationStage | null
    ): Promise<void> {
      const workflow = await waitForNextStandaloneStage(previousStage);
      if (workflow == null) {
        return;
      }
      await handleStage(workflow);
      await next(workflow.stage);
    }

    await next(null);
  }

  let svr2RestoreResponse: RestoreResponseType | undefined;
  function saveSVR2RestoreResponse(response: RestoreResponseType): void {
    if (response.success) {
      svr2RestoreResponse = {
        ...response,
        // @ts-expect-error We need to get this data through JSON
        data: fromHex(response.data),
      };

      return;
    }

    svr2RestoreResponse = response;
  }
  function getSVR2RestoreResponse(): RestoreResponseType | undefined {
    return svr2RestoreResponse;
  }

  function fetchManifestForPrimary(): void {
    runStorageServiceSyncJob({ reason: 'fetchManifestForPrimary' });
  }

  async function uploadStorageService(): Promise<void> {
    runStorageServiceUploadJob({ reason: 'uploadStorageService' });
    runStorageServiceUploadJob.flush();
    // The queue runs one job at a time, so this resolves after the upload
    await storageJobQueue(async () => undefined, 'CI upload done');
  }

  let resumePausedStorageService: (() => void) | undefined;
  async function pauseStorageService(): Promise<void> {
    strictAssert(
      resumePausedStorageService == null,
      'pauseStorageService: already paused'
    );

    const { promise: paused, resolve: onPaused } = explodePromise<void>();
    const { promise: resumed, resolve: onResumed } = explodePromise<void>();
    resumePausedStorageService = onResumed;

    drop(
      storageJobQueue(async () => {
        log.info('pauseStorageService: paused');
        onPaused();
        await resumed;
        log.info('pauseStorageService: resumed');
      }, 'CI pause')
    );

    await paused;
  }

  function resumeStorageService(): void {
    strictAssert(
      resumePausedStorageService != null,
      'resumeStorageService: not paused'
    );
    resumePausedStorageService();
    resumePausedStorageService = undefined;
  }

  function rotatePassword(): Promise<void> {
    return passwordRotationService._force();
  }

  return {
    deviceName,
    getConversationId,
    createNotificationToken,
    getMessagesBySentAt,
    getMessagesInDBBySentAt,
    getScheduledMessages,
    updateScheduledSendAt,
    getSocketStatus,
    handleEvent,
    setProvisioningURL,
    setPreloadCacheHit,
    solveChallenge,
    waitForEvent,
    openSignalRoute,
    migrateAllMessages,
    exportLocalBackup,
    stageLocalBackupForImport,
    uploadBackup,
    unlink,
    getPendingEventCount,
    print,
    resetReleaseNoteAndMegaphoneFetcher,
    forceUnprocessed,
    setMediaPermissions,
    maybeUpdateMaxAudioLevel,
    getAndResetMaxAudioLevel,
    startStandaloneRegistration,
    registerStandalone,
    saveSVR2RestoreResponse,
    getSVR2RestoreResponse,
    fetchManifestForPrimary,
    uploadStorageService,
    pauseStorageService,
    resumeStorageService,
    rotatePassword,
  };
}
