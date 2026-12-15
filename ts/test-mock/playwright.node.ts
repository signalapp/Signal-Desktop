// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ElectronApplication, Page } from 'playwright';
import { _electron as electron } from 'playwright';
import { EventEmitter, once } from 'node:events';
import pTimeout from 'p-timeout';
import createDebug from 'debug';

import type {
  IPCRequest as ChallengeRequestType,
  IPCResponse as ChallengeResponseType,
} from '../challenge.dom.ts';
import type { ReceiptType } from '../types/Receipt.std.ts';
import { SECOND } from '../util/durations/index.std.ts';
import { drop } from '../util/drop.std.ts';
import { toNumber } from '../util/toNumber.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import type { SocketStatuses } from '../textsecure/SocketManager.preload.ts';
import type { RegisterStandaloneOptionsType } from '../CI.preload.ts';
import type {
  RestoreResponseType,
  StoreParameters,
} from '../textsecure/WebAPI.preload.ts';
import { toLogFormat } from '../types/errors.std.ts';
import { fromBase64 } from '../Bytes.std.ts';
import { sleep } from '../util/sleep.std.ts';

export type AppLoadedInfoType = Readonly<{
  loadTime: number;
  preloadTime: number;
  preloadCompileTime: number;
  connectTime: number;
  messagesPerSec: number;
}>;

export type MessageSendInfoType = Readonly<{
  timestamp: number;
  delta: number;
}>;

export type ConversationOpenInfoType = Readonly<{
  delta: number;
}>;

export type ReceiptsInfoType = Readonly<{
  type: ReceiptType;
  timestamps: Array<number>;
}>;

export type StorageServiceInfoType = Readonly<{
  manifestVersion: bigint;
}>;

export type AppOptionsType = Readonly<{
  main: string;
  args: ReadonlyArray<string>;
  config: string;
}>;

const debug = createDebug('playwright.node.ts');

const WAIT_FOR_EVENT_TIMEOUT = 30 * SECOND;
const GRACEFUL_CLOSE_TIMEOUT = 5 * SECOND;
const DEFAULT_MESSAGE_WAIT_TIMEOUT = 5 * SECOND;

export class App extends EventEmitter {
  readonly #options: AppOptionsType;
  #privApp: ElectronApplication | undefined;

  constructor(options: AppOptionsType) {
    super();
    this.#options = options;
  }

  public async start(): Promise<void> {
    try {
      // launch the electron processs
      this.#privApp = await electron.launch({
        executablePath: this.#options.main,
        args: this.#options.args.slice(),
        env: {
          ...process.env,
          MOCK_TEST: 'true',
          SIGNAL_CI_CONFIG: this.#options.config,
        },
        locale: 'en',
        timeout: 30 * SECOND,
      });
      this.#privApp.on('close', () => this.emit('close'));

      // wait for the first window to load
      await pTimeout(
        (async () => {
          const page = await this.getWindow();
          if (process.env.TRACING) {
            await page.context().tracing.start({
              name: 'tracing',
              screenshots: true,
              snapshots: true,
            });
          }
          await page?.emulateMedia({ reducedMotion: 'reduce' });
          await page?.waitForLoadState('load');
        })(),
        { milliseconds: 20 * SECOND }
      );
    } catch (error) {
      await this.#forceClose();
      throw error;
    }

    drop(this.#printLoop());
  }

  async #forceClose(): Promise<void> {
    const app = this.#privApp;
    this.#privApp = undefined;
    if (!app) {
      return;
    }

    try {
      await pTimeout(app.close(), { milliseconds: GRACEFUL_CLOSE_TIMEOUT });
      return;
    } catch (error) {
      debug('graceful close failed', toLogFormat(error));
    }

    const { pid } = app.process();
    if (pid !== undefined) {
      try {
        // try to kill the whole process group
        process.kill(-pid, 'SIGKILL');
      } catch {
        app.process().kill('SIGKILL');
      }
    }
  }

  public async waitForProvisionURL(): Promise<string> {
    return this.#waitForEvent('provisioning-url');
  }

  public async waitForPreloadCacheHit(): Promise<boolean> {
    return this.#waitForEvent('preload-cache-hit');
  }

  public async waitForDbInitialized(): Promise<void> {
    return this.#waitForEvent('db-initialized');
  }

  public async waitUntilReadyForUpdates(): Promise<void> {
    return this.#waitForEvent('ready-for-updates');
  }

  public async waitUntilLoaded(): Promise<AppLoadedInfoType> {
    return this.#waitForEvent('app-loaded');
  }

  public async waitForContactSync(): Promise<void> {
    return this.#waitForEvent('contactSync');
  }

  public async waitForBackupImportComplete(): Promise<{ duration: number }> {
    return this.#waitForEvent('backupImportComplete');
  }

  public async waitForMessageSend(): Promise<MessageSendInfoType> {
    return this.#waitForEvent('message:send-complete');
  }
  public async waitForMessageToBeCleanedUp(
    messageId: string
  ): Promise<Array<string>> {
    return this.#waitForEvent(`message:cleaned-up:${messageId}`);
  }

  public async waitForConversationOpen(): Promise<ConversationOpenInfoType> {
    return this.#waitForEvent('conversation:open');
  }

  public async waitForChallenge(): Promise<ChallengeRequestType> {
    return this.#waitForEvent('challenge');
  }

  public async waitForReceipts(): Promise<ReceiptsInfoType> {
    return this.#waitForEvent('receipts');
  }

  public async waitForPhoneNumberSharedWith(
    serviceId: string
  ): Promise<ChallengeRequestType> {
    return this.#waitForEvent(`sharedPhoneNumber:${serviceId}`);
  }

  public async waitForReleaseNoteAndMegaphoneFetcher(): Promise<void> {
    return this.#waitForEvent('release_notes_fetcher_complete');
  }

  public async waitForStorageService(): Promise<StorageServiceInfoType> {
    return this.#waitForEvent('storageServiceComplete');
  }

  public async waitForUploadManifest(desiredVersion?: bigint): Promise<{
    version: number;
    storageKey: Buffer<ArrayBuffer>;
    recordIkm: Buffer<ArrayBuffer> | undefined;
  }> {
    // oxlint-disable-next-line no-constant-condition
    while (true) {
      // oxlint-disable-next-line no-await-in-loop
      const result = (await this.#waitForEvent('uploadManifest')) as
        | {
            version: number;
            storageKeyBase64: string;
            recordIkmBase64: string | undefined;
          }
        | undefined;
      if (!result) {
        throw new Error('waitForUploadManifest: Found no data!');
      }

      const { version, storageKeyBase64, recordIkmBase64 } = result;
      if (desiredVersion !== undefined && BigInt(version) < desiredVersion) {
        debug(
          `waitForUploadManifest: version ${version} is below desired version ${desiredVersion}, trying again...`
        );
        continue;
      }

      debug(`waitForUploadManifest: Returning with version ${version}`);

      const storageKey = Buffer.from(fromBase64(storageKeyBase64));
      const recordIkm = recordIkmBase64
        ? Buffer.from(fromBase64(recordIkmBase64))
        : undefined;

      return { version, storageKey, recordIkm };
    }
  }

  public async waitForSetProfileKey(): Promise<{
    profileKey: Buffer<ArrayBuffer>;
    reason: string;
  }> {
    const result = (await this.#waitForEvent('setProfileKey')) as {
      profileKeyBase64: string;
      reason: string;
    };
    if (!result) {
      throw new Error('waitForSetProfileKey: Found no data!');
    }

    const profileKey = Buffer.from(fromBase64(result.profileKeyBase64));
    return { profileKey, reason: result.reason };
  }

  public async waitForUpdateGroupsWithNewProfileKey(): Promise<void> {
    await this.#waitForEvent('updateGroupsWithNewProfileKey');
  }

  public async waitForQueuedStickerPacks(): Promise<void> {
    return this.#waitForEvent('queuedStickerPacksDownloaded');
  }

  public async waitForSVRStore(): Promise<StoreParameters> {
    const result = (await this.#waitForEvent('svrStore')) as {
      pin: string;
      dataBase64: string;
    };
    return {
      pin: result.pin,
      data: fromBase64(result.dataBase64),
    };
  }

  public async waitForManifestVersion(version: bigint): Promise<void> {
    // oxlint-disable-next-line no-constant-condition
    while (true) {
      // oxlint-disable-next-line no-await-in-loop
      const { manifestVersion } = await this.waitForStorageService();
      if (manifestVersion >= version) {
        break;
      }
    }
  }

  public async solveChallenge(response: ChallengeResponseType): Promise<void> {
    const window = await this.getWindow();

    await window.evaluate(
      `window.SignalCI.solveChallenge(${JSON.stringify(response)})`
    );
  }

  async #checkForFatalTestErrors(): Promise<void> {
    const count = await this.getPendingEventCount('fatalTestError');
    if (count === 0) {
      return;
    }
    for (let i = 0; i < count; i += 1) {
      // oxlint-disable-next-line no-await-in-loop, no-console
      console.error(await this.#waitForEvent('fatalTestError'));
    }
    throw new Error('App had fatal test errors');
  }

  public async close(): Promise<void> {
    try {
      await this.#checkForFatalTestErrors();
    } finally {
      await this.#app.close();
    }
  }

  public async getWindow(): Promise<Page> {
    return this.#app.firstWindow();
  }

  public async waitForWindow(): Promise<Page> {
    return this.#app.waitForEvent('window');
  }

  public async openSignalRoute(url: URL | string): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate(
      `window.SignalCI.openSignalRoute(${JSON.stringify(url.toString())})`
    );
  }

  public async getSocketStatus(): Promise<SocketStatuses> {
    const window = await this.getWindow();
    return window.evaluate('window.SignalCI.getSocketStatus()');
  }

  public async getMessagesBySentAt(
    timestamp: number
  ): Promise<Array<MessageAttributesType>> {
    const window = await this.getWindow();
    return window.evaluate(`window.SignalCI.getMessagesBySentAt(${timestamp})`);
  }

  public async getMessagesInDBBySentAt(
    timestamp: number
  ): Promise<Array<MessageAttributesType>> {
    const window = await this.getWindow();
    return window.evaluate(
      `window.SignalCI.getMessagesInDBBySentAt(${timestamp})`
    );
  }

  public async waitForMessage({
    timestamp,
    predicate,
    timeout = DEFAULT_MESSAGE_WAIT_TIMEOUT,
  }: {
    timestamp: number;
    predicate: (message: MessageAttributesType) => boolean;
    timeout?: number;
  }): Promise<MessageAttributesType> {
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
      // oxlint-disable-next-line no-await-in-loop
      const [message] = await this.getMessagesBySentAt(timestamp);
      if (message && predicate(message)) {
        return message;
      }

      // oxlint-disable-next-line no-await-in-loop
      await sleep(100);
    }
    throw new Error(
      `waitForMessage: Timed out waiting for message ${timestamp}`
    );
  }

  public async exportLocalBackup(backupsBaseDir: string): Promise<string> {
    const window = await this.getWindow();
    return window.evaluate(
      `window.SignalCI.exportLocalBackup('${backupsBaseDir}')`
    );
  }

  public async stageLocalBackupForImport(snapshotDir: string): Promise<void> {
    const window = await this.getWindow();
    return window.evaluate(
      `window.SignalCI.stageLocalBackupForImport('${snapshotDir}')`
    );
  }

  public async uploadBackup(): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate('window.SignalCI.uploadBackup()');
  }

  public async enableMedia(): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate('window.SignalCI.setMediaPermissions()');
  }

  public async migrateAllMessages(): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate('window.SignalCI.migrateAllMessages()');
  }

  public async unlink(): Promise<void> {
    const window = await this.getWindow();
    return window.evaluate('window.SignalCI.unlink()');
  }

  public async waitForUnlink(): Promise<void> {
    return this.#waitForEvent('unlinkCleanupComplete');
  }

  public async waitForConversationOpenComplete(): Promise<void> {
    return this.#waitForEvent('conversationOpenComplete');
  }

  public async fetchManifestForPrimary(): Promise<void> {
    const window = await this.getWindow();
    return window.evaluate('window.SignalCI.fetchManifestForPrimary()');
  }

  public async registerStandalone(
    options: RegisterStandaloneOptionsType
  ): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate(
      `window.SignalCI.registerStandalone(${JSON.stringify(options)})`
    );
  }

  /** Runs a storage service upload, e.g. to send keys queued for deletion */
  public async uploadStorageService(): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate('window.SignalCI.uploadStorageService()');
  }

  public async pauseStorageService(): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate('window.SignalCI.pauseStorageService()');
  }

  public async resumeStorageService(): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate('window.SignalCI.resumeStorageService()');
  }

  public async rotatePassword(): Promise<void> {
    const window = await this.getWindow();
    await window.evaluate('window.SignalCI.rotatePassword()');
  }

  // EventEmitter types

  public override on(type: 'close', callback: () => void): this;

  public override on(
    type: string | symbol,
    // oxlint-disable-next-line typescript/no-explicit-any
    listener: (...args: Array<any>) => void
  ): this {
    return super.on(type, listener);
  }

  public override emit(type: 'close'): boolean;

  // oxlint-disable-next-line typescript/no-explicit-any
  public override emit(type: string | symbol, ...args: Array<any>): boolean {
    return super.emit(type, ...args);
  }

  public async getPendingEventCount(event: string): Promise<number> {
    const window = await this.getWindow();
    const result = await window.evaluate(
      `window.SignalCI.getPendingEventCount(${JSON.stringify(event)})`
    );

    return toNumber(result as bigint);
  }

  public async saveSVR2RestoreResponse(
    response: RestoreResponseType
  ): Promise<void> {
    const window = await this.getWindow();
    return window.evaluate(
      `window.SignalCI.saveSVR2RestoreResponse(${JSON.stringify(response)})`
    );
  }

  //
  // Private
  //

  async #waitForEvent<T>(
    event: string,
    timeout = WAIT_FOR_EVENT_TIMEOUT
  ): Promise<T> {
    const window = await this.getWindow();

    const result = await window.evaluate(
      `window.SignalCI.waitForEvent(${JSON.stringify(event)})`,
      { timeout }
    );

    return result as T;
  }

  get #app(): ElectronApplication {
    if (!this.#privApp) {
      throw new Error('Call ElectronWrap.start() first');
    }

    return this.#privApp;
  }

  async #printLoop(): Promise<void> {
    const kClosed: unique symbol = Symbol('kClosed');
    const onClose = (async (): Promise<typeof kClosed> => {
      try {
        await once(this, 'close');
      } catch {
        // Ignore
      }
      return kClosed;
    })();

    // oxlint-disable-next-line no-constant-condition
    while (true) {
      try {
        // oxlint-disable-next-line no-await-in-loop
        const value = await Promise.race([
          this.#waitForEvent<string>('print', 0),
          onClose,
        ]);

        if (value === kClosed) {
          break;
        }

        // oxlint-disable-next-line no-console
        console.error(`CI.print: ${value}`);
      } catch {
        // Ignore errors
      }
    }
  }
}
