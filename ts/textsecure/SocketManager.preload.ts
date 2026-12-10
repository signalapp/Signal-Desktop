// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  ErrorCode,
  LibSignalErrorBase,
  type Net,
} from '@signalapp/libsignal-client';
import type { RequestInit, Response } from 'node-fetch';
import { Headers } from 'node-fetch';
import { sleep } from '../util/sleep.std.ts';

import type {
  AuthenticatedChatConnection,
  UnauthenticatedChatConnection,
  ProvisioningConnection,
  ProvisioningConnectionListener,
} from '@signalapp/libsignal-client/dist/net/Chat.js';

import { strictAssert } from '../util/assert.std.ts';
import { explodePromise } from '../util/explodePromise.std.ts';
import {
  BackOff,
  EXTENDED_FIBONACCI_TIMEOUTS,
  FIBONACCI_TIMEOUTS,
} from '../util/BackOff.std.ts';
import * as durations from '../util/durations/index.std.ts';
import { drop } from '../util/drop.std.ts';
import { type SocketInfo, SocketStatus } from '../types/SocketStatus.std.ts';
import { HTTPError } from '../types/HTTPError.std.ts';
import * as Errors from '../types/errors.std.ts';
import * as Bytes from '../Bytes.std.ts';
import { createLogger } from '../logging/log.std.ts';

import type { AbortableProcess } from '../util/AbortableProcess.std.ts';
import type {
  ChatKind,
  IChatConnection,
  IncomingWebSocketRequest,
} from './WebsocketResources.preload.ts';
import {
  connectAuthenticated,
  connectUnauthenticated,
  ServerRequestType,
} from './WebsocketResources.preload.ts';
import { ConnectTimeoutError } from './Errors.std.ts';
import type { IRequestHandler, WebAPICredentials } from './Types.d.ts';
import type { ServerAlert } from '../types/ServerAlert.std.ts';
import { getUserLanguages } from '../util/userLanguages.std.ts';
import { getValue } from '../RemoteConfig.std.ts';
import { parseIntOrThrow } from '../util/parseIntOrThrow.std.ts';
import {
  UNAUTHENTICATED_CHANNEL_NAME,
  AUTHENTICATED_CHANNEL_NAME,
} from './constants.std.ts';

const log = createLogger('SocketManager');

const FIVE_MINUTES = 5 * durations.MINUTE;

const JITTER = 5 * durations.SECOND;

const OFFLINE_KEEPALIVE_TIMEOUT_MS = 5 * durations.SECOND;

export const NORMAL_DISCONNECT_CODE = 3000;

const MAX_ALLOWED_SKEW_CONFIG_KEY = 'client.maxAllowedClockSkewSeconds';
const MAX_ALLOWED_SKEW_FALLBACK = 24 * durations.HOUR;
const MAX_ALLOWED_SKEW_MIN = durations.HOUR;
const SKEW_RECHECK_INTERVAL = 10 * durations.SECOND;

type SocketStatusUpdate = { status: SocketStatus };

export type SocketStatuses = Record<
  'authenticated' | 'unauthenticated',
  SocketInfo
>;

export type SocketExpirationReason = 'remote' | 'build';

export type AuthSuccessListener = (credentials: WebAPICredentials) => void;
export type AuthErrorListener = (credentials: WebAPICredentials) => void;
export type StatusChangeListener = () => void;
export type OnlineListener = () => void;
export type OfflineListener = () => void;
export type FirstEnvelopeListener = (
  incoming: IncomingWebSocketRequest
) => void;
export type ServerAlertsListener = (alerts: Array<ServerAlert>) => void;
export type RemoteBuildExpirationListener = () => void;
export type Unsubscribe = () => void;

// This class manages two websocket resources:
//
// - Authenticated IChatConnection which uses supplied WebAPICredentials and
//   automatically reconnects on closed socket (using back off)
// - Unauthenticated IChatConnection that is created on the first outgoing
//   unauthenticated request and is periodically rotated (5 minutes since first
//   activity on the socket).
//
// Incoming requests on authenticated resource are funneled into the registered
// request handlers (`registerRequestHandler`) or queued internally until at
// least one such request handler becomes available.
//
// Incoming requests on unauthenticated resource are not currently supported.
// IChatConnection is responsible for their immediate termination.
export class SocketManager {
  readonly #authSuccessListeners = new Set<AuthSuccessListener>();
  readonly #authErrorListeners = new Set<AuthErrorListener>();
  readonly #statusChangeListeners = new Set<StatusChangeListener>();
  readonly #onlineListeners = new Set<OnlineListener>();
  readonly #offlineListeners = new Set<OfflineListener>();
  readonly #firstEnvelopeListeners = new Set<FirstEnvelopeListener>();
  readonly #serverAlertsListeners = new Set<ServerAlertsListener>();
  readonly #remoteBuildExpirationListeners =
    new Set<RemoteBuildExpirationListener>();

  readonly #libsignalNet: Net.Net;
  readonly #backOff = new BackOff(FIBONACCI_TIMEOUTS, {
    jitter: JITTER,
  });

  #authenticated?: AbortableProcess<IChatConnection<'auth'>>;
  #unauthenticated?: AbortableProcess<IChatConnection<'unauth'>>;
  #unauthenticatedExpirationTimer?: NodeJS.Timeout;
  #credentials?: WebAPICredentials;
  readonly #authenticatedStatus: SocketInfo = {
    status: SocketStatus.CLOSED,
  };
  readonly #unathenticatedStatus: SocketInfo = {
    status: SocketStatus.CLOSED,
  };
  readonly #requestHandlers = new Set<IRequestHandler>();
  #incomingRequestQueue = new Array<IncomingWebSocketRequest>();
  #isNavigatorOffline = false;
  #privIsOnline: boolean | undefined;
  #expirationReason: SocketExpirationReason | undefined;
  #hasClockSkew = false;
  #lastServerTimestamp: number | undefined;
  #lastServerTimestampNow: number | undefined;
  #skewRecheckTimeout: NodeJS.Timeout | undefined;
  #hasStoriesDisabled: boolean | undefined;
  #reconnectController: AbortController | undefined;
  #envelopeCount = 0;

  constructor(libsignalNet: Net.Net) {
    this.#libsignalNet = libsignalNet;
  }

  public getHasClockSkew(): boolean {
    return this.#hasClockSkew;
  }

  public getStatus(): SocketStatuses {
    return {
      authenticated: this.#authenticatedStatus,
      unauthenticated: this.#unathenticatedStatus,
    };
  }

  #shouldReconnect(): boolean {
    return this.#expirationReason == null && !this.#hasClockSkew;
  }

  #getReconnectErrorMessage(): string | undefined {
    if (this.#shouldReconnect()) {
      return;
    }

    return this.#expirationReason
      ? `${this.#expirationReason} expired`
      : 'has clock skew';
  }

  #markOffline() {
    // Note: `#privIsOnline` starts as `undefined` so that we emit the first
    // `offline` event.
    if (this.#privIsOnline === false) {
      return;
    }

    this.#privIsOnline = false;
    this.#emitOffline();
  }

  #markOnline() {
    if (this.#privIsOnline === true) {
      return;
    }
    this.#privIsOnline = true;
    this.#emitOnline();
  }

  // Update WebAPICredentials and reconnect authenticated resource if
  // credentials changed
  public async authenticate(credentials: WebAPICredentials): Promise<void> {
    if (this.#expirationReason != null) {
      throw new HTTPError(`SocketManager ${this.#expirationReason} expired`, {
        code: 0,
        headers: {},
        stack: new Error().stack,
      });
    }

    if (this.#hasClockSkew) {
      await this.#maybeUpdateSkewState();
      if (this.#hasClockSkew) {
        throw new HTTPError('SocketManager has clock skew', {
          code: 0,
          headers: {},
          stack: new Error().stack,
        });
      }
    }

    const { username, password } = credentials;
    if (!username && !password) {
      log.warn('authenticate was called without credentials');
      return;
    }

    if (
      this.#credentials &&
      this.#credentials.username === username &&
      this.#credentials.password === password &&
      this.#authenticated
    ) {
      try {
        await this.#authenticated.getResult();
      } catch (error) {
        log.warn(
          'failed to wait for existing authenticated socket ' +
            ` due to error: ${Errors.toLogFormat(error)}`
        );
      }
      return;
    }

    this.#credentials = credentials;

    log.info(
      'connecting authenticated socket ' +
        `(hasStoriesDisabled=${this.#hasStoriesDisabled})`
    );

    this.#setAuthenticatedStatus({ status: SocketStatus.CONNECTING });

    const userLanguages = getUserLanguages(
      window.SignalContext.getPreferredSystemLocales(),
      window.SignalContext.getResolvedMessagesLocale()
    );

    const usedCredentials = this.#credentials;
    const process = connectAuthenticated({
      libsignalNet: this.#libsignalNet,
      name: AUTHENTICATED_CHANNEL_NAME,
      credentials: usedCredentials,
      handler: (req: IncomingWebSocketRequest): void => {
        this.#queueOrHandleRequest(req);
      },
      onReceivedAlerts: (alerts: Array<ServerAlert>) => {
        this.#emitServerAlerts(alerts);
      },
      onServerTimestamp: timestamp => {
        this.#handleServerTimestamp(timestamp);
      },
      receiveStories: this.#hasStoriesDisabled === false,
      userLanguages,
      keepalive: { path: '/v1/keepalive' },
    });

    // Cancel previous connect attempt or close socket
    this.#authenticated?.abort();

    this.#authenticated = process;

    const reconnect = async (): Promise<void> => {
      if (!this.#shouldReconnect()) {
        log.info(`${this.#getReconnectErrorMessage()}, not reconnecting`);
        return;
      }

      const timeout = this.#backOff.getAndIncrement();

      log.info(`reconnecting authenticated socket after ${timeout}ms`);

      const reconnectController = new AbortController();
      this.#reconnectController = reconnectController;

      try {
        await sleep(timeout, reconnectController.signal);
      } catch {
        log.info('reconnect canceled');
        return;
      } finally {
        if (this.#reconnectController === reconnectController) {
          this.#reconnectController = undefined;
        }
      }

      if (this.#authenticated) {
        log.info('authenticated socket already connecting');
        return;
      }

      strictAssert(this.#credentials !== undefined, 'Missing credentials');

      try {
        await this.authenticate(this.#credentials);
      } catch (error) {
        log.info(
          'authenticated socket failed to reconnect ' +
            `due to error ${Errors.toLogFormat(error)}`
        );
        return reconnect();
      }
    };

    let authenticated: IChatConnection<'auth'>;
    try {
      authenticated = await process.getResult();

      this.#setAuthenticatedStatus({ status: SocketStatus.OPEN });
    } catch (error) {
      log.warn(
        'authenticated socket connection failed with ' +
          `error: ${Errors.toLogFormat(error)}`
      );

      // The socket was deliberately closed, don't follow up
      if (this.#authenticated !== process) {
        return;
      }

      this.#dropAuthenticated(process);

      if (error instanceof HTTPError) {
        const { code } = error;

        if (code === 401 || code === 403) {
          this.#emitAuthError(usedCredentials);
          return;
        }

        if (!(code >= 500 && code <= 599) && code !== -1) {
          // No reconnect attempt should be made
          return;
        }

        if (code === -1) {
          this.#markOffline();
        }
      } else if (error instanceof ConnectTimeoutError) {
        this.#markOffline();
      } else if (
        error instanceof LibSignalErrorBase &&
        error.code === ErrorCode.DeviceDelinked
      ) {
        this.#emitAuthError(usedCredentials);
        return;
      } else if (
        error instanceof LibSignalErrorBase &&
        error.code === ErrorCode.IoError
      ) {
        this.#markOffline();
      } else if (
        error instanceof LibSignalErrorBase &&
        error.code === ErrorCode.AppExpired
      ) {
        this.#emitRemoteBuildExpiration();
        return;
      } else if (
        error instanceof LibSignalErrorBase &&
        error.code === ErrorCode.RateLimitedError
      ) {
        throw new HTTPError('Rate limited', {
          code: 429,
          headers: {},
          stack: new Error().stack,
          cause: error,
        });
      }

      drop(reconnect());
      return;
    }

    log.info(
      `connected authenticated socket (localPort: ${authenticated.localPort()})`
    );
    this.#emitAuthSuccess(usedCredentials);

    window.logAuthenticatedConnect?.();
    this.#envelopeCount = 0;
    this.#backOff.reset();

    authenticated.addEventListener('close', ({ code, reason }): void => {
      if (this.#authenticated !== process) {
        return;
      }

      log.warn(
        'authenticated socket closed ' +
          `with code=${code} and reason=${reason}`
      );
      this.#dropAuthenticated(process);

      if (code === NORMAL_DISCONNECT_CODE) {
        // Intentional disconnect
        return;
      }

      if (code === 4409) {
        log.error('got 4409, connected on another device');
        return;
      }

      drop(reconnect());
    });
  }

  // Either returns currently connecting/active authenticated
  // IChatConnection or connects a fresh one.
  public async getAuthenticatedResource(): Promise<IChatConnection<'auth'>> {
    if (!this.#authenticated) {
      strictAssert(this.#credentials !== undefined, 'Missing credentials');
      await this.authenticate(this.#credentials);
    }

    strictAssert(this.#authenticated !== undefined, 'Authentication failed');
    return this.#authenticated.getResult();
  }

  // Creates new ProvisioningConnection for AccountManager's provisioning
  public async getProvisioningConnection(
    listener: ProvisioningConnectionListener,
    timeout: number
  ): Promise<ProvisioningConnection> {
    if (!this.#shouldReconnect()) {
      throw new Error(
        `${this.#getReconnectErrorMessage()} expired, ` +
          'not connecting provisioning socket'
      );
    }

    const abortController = new AbortController();

    const timer = setTimeout(() => {
      abortController.abort();
    }, timeout);

    try {
      return await this.#libsignalNet.connectProvisioning(listener, {
        abortSignal: abortController.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  public async getAuthenticatedApi(): Promise<AuthenticatedChatConnection> {
    const resource = await this.getAuthenticatedResource();
    return resource.libsignalWebsocket;
  }

  public async getUnauthenticatedApi(): Promise<UnauthenticatedChatConnection> {
    const resource = await this.#getUnauthenticatedResource();
    return resource.libsignalWebsocket;
  }

  // Fetch-compatible wrapper around underlying unauthenticated/authenticated
  // websocket resources. This wrapper supports only limited number of features
  // of node-fetch despite being API compatible.
  public async fetch(
    url: string,
    init: RequestInit & { timeout?: number }
  ): Promise<Response> {
    const headers = new Headers(init.headers);

    let resource: IChatConnection<'auth'> | IChatConnection<'unauth'>;
    if (this.#isAuthenticated(headers)) {
      resource = await this.getAuthenticatedResource();
    } else {
      resource = await this.#getUnauthenticatedResource();
      await this.#startUnauthenticatedExpirationTimer(resource);
    }

    const parsedUrl = new URL(url);
    const path = `${parsedUrl.pathname}${parsedUrl.search}`;

    const { method = 'GET', body, timeout, signal } = init;

    let bodyBytes: Uint8Array<ArrayBuffer> | undefined;
    if (body === undefined) {
      bodyBytes = undefined;
    } else if (Bytes.isNonSharedUint8Array(body)) {
      bodyBytes = body;
    } else if (body instanceof ArrayBuffer) {
      throw new Error('Unsupported body type: ArrayBuffer');
    } else if (typeof body === 'string') {
      bodyBytes = Bytes.fromString(body);
    } else {
      throw new Error(`Unsupported body type: ${typeof body}`);
    }

    const { promise: abortPromise, reject } = explodePromise<Response>();

    const onAbort = () => reject(new Error('Aborted'));
    const cleanup = () => signal?.removeEventListener('abort', onAbort);

    signal?.addEventListener('abort', onAbort);

    const responsePromise = resource.sendRequest({
      verb: method,
      path,
      body: bodyBytes,
      headers: Array.from(headers.entries()),
      timeout,
    });

    try {
      return await Promise.race([responsePromise, abortPromise]);
    } finally {
      cleanup();
    }
  }

  public registerRequestHandler(handler: IRequestHandler): void {
    this.#requestHandlers.add(handler);

    const queue = this.#incomingRequestQueue;
    if (queue.length === 0) {
      return;
    }

    log.info(`processing ${queue.length} queued incoming requests`);
    this.#incomingRequestQueue = [];
    for (const req of queue) {
      this.#queueOrHandleRequest(req);
    }
  }

  public unregisterRequestHandler(handler: IRequestHandler): void {
    this.#requestHandlers.delete(handler);
  }

  public async onHasStoriesDisabledChange(newValue: boolean): Promise<void> {
    if (this.#hasStoriesDisabled === newValue) {
      return;
    }

    this.#hasStoriesDisabled = newValue;
    log.info(`reconnecting after setting hasStoriesDisabled=${newValue}`);
    await this.reconnect();
  }

  public async reconnect(): Promise<void> {
    log.info('reconnect: starting...');

    const unauthenticated = this.#unauthenticated;
    const authenticated = this.#authenticated;
    if (authenticated) {
      authenticated.abort();
      this.#dropAuthenticated(authenticated);
    }
    if (unauthenticated) {
      unauthenticated.abort();
      this.#dropUnauthenticated(unauthenticated);
    }

    if (this.#credentials) {
      this.#backOff.reset();

      // Cancel old reconnect attempt
      this.#reconnectController?.abort();

      // Start the new attempt
      await this.authenticate(this.#credentials);
    }

    log.info('reconnect: complete.');
  }

  // Force keep-alive checks on WebSocketResources
  public async check(): Promise<void> {
    log.info('check');
    await Promise.all([
      this.#checkResource(this.#authenticated),
      this.#checkResource(this.#unauthenticated),
    ]);
  }

  public async onNavigatorOnline(): Promise<void> {
    log.info('onNavigatorOnline');
    this.#isNavigatorOffline = false;
    this.#backOff.reset(FIBONACCI_TIMEOUTS);
    this.#libsignalNet.onNetworkChange();

    // Reconnect earlier if waiting
    if (this.#credentials !== undefined) {
      this.#reconnectController?.abort();
      await this.authenticate(this.#credentials);
    }
  }

  public async onNavigatorOffline(): Promise<void> {
    log.info('onNavigatorOffline');
    this.#isNavigatorOffline = true;
    this.#backOff.reset(EXTENDED_FIBONACCI_TIMEOUTS);
    await this.check();
  }

  public async onExpiration(reason: SocketExpirationReason): Promise<void> {
    log.info('onRemoteExpiration', reason);
    this.#expirationReason = reason;

    // Cancel reconnect attempt if any
    this.#reconnectController?.abort();

    // Logout
    await this.logout();
  }

  public async logout(
    options: { clearCredentials: boolean } = { clearCredentials: true }
  ): Promise<void> {
    const authenticated = this.#authenticated;
    if (authenticated) {
      authenticated.abort();
      this.#dropAuthenticated(authenticated);
    }
    this.#markOffline();

    if (options.clearCredentials) {
      this.#credentials = undefined;
    }
  }

  public get isOnline(): boolean | undefined {
    return this.#privIsOnline;
  }

  //
  // Private
  //

  #setAuthenticatedStatus(newStatus: SocketStatusUpdate): void {
    if (this.#authenticatedStatus.status === newStatus.status) {
      return;
    }

    this.#authenticatedStatus.status = newStatus.status;
    this.#emitStatusChange();

    if (newStatus.status === SocketStatus.OPEN) {
      this.#authenticatedStatus.lastConnectionTimestamp = Date.now();

      this.#markOnline();
    }
  }

  #setUnauthenticatedStatus(newStatus: SocketStatusUpdate): void {
    this.#unathenticatedStatus.status = newStatus.status;

    if (newStatus.status === SocketStatus.OPEN) {
      this.#unathenticatedStatus.lastConnectionTimestamp = Date.now();
    }
  }

  async #getUnauthenticatedResource(): Promise<IChatConnection<'unauth'>> {
    if (this.#expirationReason) {
      throw new HTTPError(`SocketManager ${this.#expirationReason} expired`, {
        code: 0,
        headers: {},
        stack: new Error().stack,
      });
    }

    if (this.#unauthenticated) {
      return this.#unauthenticated.getResult();
    }

    log.info('connecting unauthenticated socket');

    this.#setUnauthenticatedStatus({
      status: SocketStatus.CONNECTING,
    });

    const userLanguages = getUserLanguages(
      window.SignalContext.getPreferredSystemLocales(),
      window.SignalContext.getResolvedMessagesLocale()
    );

    const process: AbortableProcess<IChatConnection<'unauth'>> =
      connectUnauthenticated({
        libsignalNet: this.#libsignalNet,
        name: UNAUTHENTICATED_CHANNEL_NAME,
        userLanguages,
        keepalive: { path: '/v1/keepalive' },
      });

    this.#unauthenticated = process;

    let unauthenticated: IChatConnection<'unauth'>;
    try {
      unauthenticated = await this.#unauthenticated.getResult();
      this.#setUnauthenticatedStatus({
        status: SocketStatus.OPEN,
      });
    } catch (error) {
      log.info(
        'failed to connect unauthenticated socket ' +
          ` due to error: ${Errors.toLogFormat(error)}`
      );
      this.#dropUnauthenticated(process);

      if (error instanceof LibSignalErrorBase) {
        switch (error.code) {
          case ErrorCode.DeviceDelinked:
            throw new HTTPError('Device delinked', {
              code: 403,
              headers: {},
              stack: new Error().stack,
              cause: error,
            });
          case ErrorCode.AppExpired:
            throw new HTTPError('App expired', {
              code: 499,
              headers: {},
              stack: new Error().stack,
              cause: error,
            });
          case ErrorCode.RateLimitedError:
            throw new HTTPError('Rate limited', {
              code: 429,
              headers: {},
              stack: new Error().stack,
              cause: error,
            });
          case ErrorCode.IoError:
            throw new ConnectTimeoutError();
          default:
            // Fall through to re-throw the error
            break;
        }
      }

      throw error;
    }

    log.info(
      `connected unauthenticated socket (localPort: ${unauthenticated.localPort()})`
    );

    unauthenticated.addEventListener('close', ({ code, reason }): void => {
      if (this.#unauthenticated !== process) {
        return;
      }

      log.warn(
        'unauthenticated socket closed ' +
          `with code=${code} and reason=${reason}`
      );

      this.#dropUnauthenticated(process);
    });

    return this.#unauthenticated.getResult();
  }

  async #checkResource<Chat extends ChatKind>(
    process?: AbortableProcess<IChatConnection<Chat>>
  ): Promise<void> {
    if (!process) {
      return;
    }

    const resource = await process.getResult();

    // Force shorter timeout if we think we might be offline
    resource.forceKeepAlive(
      this.#isNavigatorOffline ? OFFLINE_KEEPALIVE_TIMEOUT_MS : undefined
    );
  }

  #dropAuthenticated(process: AbortableProcess<IChatConnection<'auth'>>): void {
    if (this.#authenticated !== process) {
      return;
    }

    this.#incomingRequestQueue = [];
    this.#authenticated = undefined;
    this.#setAuthenticatedStatus({ status: SocketStatus.CLOSED });

    for (const handlers of this.#requestHandlers) {
      try {
        handlers.handleDisconnect();
      } catch (error) {
        log.warn(
          'got exception while handling disconnect, ' +
            `error: ${Errors.toLogFormat(error)}`
        );
      }
    }
  }

  #dropUnauthenticated(
    process: AbortableProcess<IChatConnection<'unauth'>>
  ): void {
    if (this.#unauthenticated !== process) {
      return;
    }

    this.#unauthenticated = undefined;
    this.#setUnauthenticatedStatus({ status: SocketStatus.CLOSED });
    if (!this.#unauthenticatedExpirationTimer) {
      return;
    }
    clearTimeout(this.#unauthenticatedExpirationTimer);
    this.#unauthenticatedExpirationTimer = undefined;
  }

  async #startUnauthenticatedExpirationTimer(
    expected: IChatConnection<'unauth'>
  ): Promise<void> {
    const process = this.#unauthenticated;
    strictAssert(
      process !== undefined,
      'Unauthenticated socket must be connected'
    );

    const unauthenticated = await process.getResult();
    strictAssert(
      unauthenticated === expected,
      'Unauthenticated resource should be the same'
    );

    if (this.#unauthenticatedExpirationTimer) {
      return;
    }

    log.info('starting expiration timer for unauthenticated socket');
    this.#unauthenticatedExpirationTimer = setTimeout(async () => {
      log.info('shutting down unauthenticated socket after timeout');
      unauthenticated.shutdown();

      // The socket is either deliberately closed or reconnected already
      if (this.#unauthenticated !== process) {
        return;
      }

      this.#dropUnauthenticated(process);

      try {
        await this.#getUnauthenticatedResource();
      } catch (error) {
        log.warn(
          'failed to reconnect unauthenticated socket ' +
            `due to error: ${Errors.toLogFormat(error)}`
        );
      }
    }, FIVE_MINUTES);
  }

  #queueOrHandleRequest(req: IncomingWebSocketRequest): void {
    if (req.requestType === ServerRequestType.ApiMessage) {
      this.#envelopeCount += 1;
      if (this.#envelopeCount === 1) {
        this.#emitFirstEnvelope(req);
      }
    }
    if (this.#requestHandlers.size === 0) {
      this.#incomingRequestQueue.push(req);
      log.info(
        'request handler unavailable, ' +
          `queued request. Queue size: ${this.#incomingRequestQueue.length}`
      );
      return;
    }
    for (const handlers of this.#requestHandlers) {
      try {
        handlers.handleRequest(req);
      } catch (error) {
        log.warn(
          'got exception while handling incoming request, ' +
            `error: ${Errors.toLogFormat(error)}`
        );
      }
    }
  }

  #isAuthenticated(headers: Headers): boolean {
    if (!this.#credentials) {
      return false;
    }

    const authorization = headers.get('Authorization');
    if (!authorization) {
      return false;
    }

    const [basic, base64] = authorization.split(/\s+/, 2);

    if (basic.toLowerCase() !== 'basic' || !base64) {
      return false;
    }

    const [username, password] = Bytes.toString(Bytes.fromBase64(base64)).split(
      ':',
      2
    );

    return (
      username === this.#credentials.username &&
      password === this.#credentials.password
    );
  }

  #getMaxAllowedSkew(): number {
    const rawValue = getValue(MAX_ALLOWED_SKEW_CONFIG_KEY);
    if (rawValue == null) {
      return MAX_ALLOWED_SKEW_FALLBACK;
    }

    try {
      const valueSeconds = parseIntOrThrow(rawValue, 'getMaxAllowedSkew');
      return Math.max(valueSeconds * durations.SECOND, MAX_ALLOWED_SKEW_MIN);
    } catch {
      log.warn(
        `Failed to parse integer out of ${MAX_ALLOWED_SKEW_CONFIG_KEY} flag ${rawValue}, using fallback ${MAX_ALLOWED_SKEW_FALLBACK}`
      );
      return MAX_ALLOWED_SKEW_FALLBACK;
    }
  }

  #getSkew(): number {
    strictAssert(this.#lastServerTimestamp, '#lastServerTimestamp required');
    strictAssert(
      this.#lastServerTimestampNow,
      '#lastEventProcessTimestamp required'
    );

    const timeSinceLastServerEvent =
      performance.now() - this.#lastServerTimestampNow;
    const expectedServerTimestamp =
      this.#lastServerTimestamp + timeSinceLastServerEvent;
    return Math.abs(expectedServerTimestamp - Date.now());
  }

  #handleServerTimestamp(timestamp: number) {
    this.#lastServerTimestamp = timestamp;
    this.#lastServerTimestampNow = performance.now();
    drop(this.#maybeUpdateSkewState());
  }

  async #maybeUpdateSkewState(): Promise<void> {
    if (this.#lastServerTimestamp == null) {
      return;
    }

    const hasSkew = this.#getSkew() > this.#getMaxAllowedSkew();
    if (hasSkew === this.#hasClockSkew) {
      return;
    }

    if (hasSkew) {
      log.info(
        'maybeUpdateSkewState: Skew detected, logging out and preventing connection'
      );
      this.#hasClockSkew = true;
      this.#reconnectController?.abort();
      await this.logout({ clearCredentials: false });
      drop(this.#waitAndCheckSkew());
    } else {
      log.info('maybeUpdateSkewState: Skew fixed, unblocking connection');
      this.#hasClockSkew = false;
      if (this.#credentials) {
        await this.authenticate(this.#credentials);
      }
    }

    window.reduxActions?.network.setClockSkew(hasSkew);
  }

  async #waitAndCheckSkew(): Promise<void> {
    if (this.#skewRecheckTimeout) {
      clearInterval(this.#skewRecheckTimeout);
    }
    this.#skewRecheckTimeout = setTimeout(async () => {
      await this.#maybeUpdateSkewState();

      // If skew remains, then keep checking. Otherwise we should stop to prevent
      // accidental interactions with OS sleep and performance.now() not ticking.
      if (this.#hasClockSkew) {
        drop(this.#waitAndCheckSkew());
      }
    }, SKEW_RECHECK_INTERVAL);
  }

  // Listeners

  public onAuthSuccess(listener: AuthSuccessListener): Unsubscribe {
    this.#authSuccessListeners.add(listener);
    return () => {
      this.#authSuccessListeners.delete(listener);
    };
  }

  public onAuthError(listener: AuthErrorListener): Unsubscribe {
    this.#authErrorListeners.add(listener);
    return () => {
      this.#authErrorListeners.delete(listener);
    };
  }

  public onStatusChange(listener: StatusChangeListener): Unsubscribe {
    this.#statusChangeListeners.add(listener);
    return () => {
      this.#statusChangeListeners.delete(listener);
    };
  }

  public onOnline(listener: OnlineListener): Unsubscribe {
    this.#onlineListeners.add(listener);
    return () => {
      this.#onlineListeners.delete(listener);
    };
  }

  public onOffline(listener: OfflineListener): Unsubscribe {
    this.#offlineListeners.add(listener);
    return () => {
      this.#offlineListeners.delete(listener);
    };
  }

  public onFirstEnvelope(listener: FirstEnvelopeListener): Unsubscribe {
    this.#firstEnvelopeListeners.add(listener);
    return () => {
      this.#firstEnvelopeListeners.delete(listener);
    };
  }

  public onServerAlerts(listener: ServerAlertsListener): Unsubscribe {
    this.#serverAlertsListeners.add(listener);
    return () => {
      this.#serverAlertsListeners.delete(listener);
    };
  }

  public onRemoteBuildExpiration(
    listener: RemoteBuildExpirationListener
  ): Unsubscribe {
    this.#remoteBuildExpirationListeners.add(listener);
    return () => {
      this.#remoteBuildExpirationListeners.delete(listener);
    };
  }

  #emitAuthSuccess(credentials: WebAPICredentials): void {
    for (const listener of this.#authSuccessListeners) {
      listener(credentials);
    }
  }

  #emitAuthError(credentials: WebAPICredentials): void {
    for (const listener of this.#authErrorListeners) {
      listener(credentials);
    }
  }

  #emitStatusChange(): void {
    for (const listener of this.#statusChangeListeners) {
      listener();
    }
  }

  #emitOnline(): void {
    for (const listener of this.#onlineListeners) {
      listener();
    }
  }

  #emitOffline(): void {
    for (const listener of this.#offlineListeners) {
      listener();
    }
  }

  #emitFirstEnvelope(incoming: IncomingWebSocketRequest): void {
    for (const listener of this.#firstEnvelopeListeners) {
      listener(incoming);
    }
  }

  #emitServerAlerts(alerts: Array<ServerAlert>): void {
    for (const listener of this.#serverAlertsListeners) {
      listener(alerts);
    }
  }

  #emitRemoteBuildExpiration(): void {
    for (const listener of this.#remoteBuildExpirationListeners) {
      listener();
    }
  }
}
