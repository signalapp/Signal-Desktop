// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { BodyInit, Headers, RequestInit, Response } from 'node-fetch';
import fetch, { FetchError } from 'node-fetch';
import type { Agent } from 'node:https';
import lodash from 'lodash';
import PQueue from 'p-queue';
import { v4 as getGuid } from 'uuid';
import { z } from 'zod';
import type { ZodType } from 'zod';
import type { Readable } from 'node:stream';
import {
  Aci,
  LibSignalErrorBase,
  ErrorCode,
  ServiceId,
  ServiceIdKind as LibSignalServiceIdKind,
  type KEMPublicKey,
  type PreKeyBundle,
  type PublicKey,
  CiphertextMessage,
} from '@signalapp/libsignal-client';
import { AccountAttributes } from '@signalapp/libsignal-client/dist/net.js';
import type {
  AccountEntitlements,
  BackupAuth,
  FetchedProfile,
  Profile as LibsignalProfile,
  ProfileDataHash,
  ProfileEtag,
  TaggedBadges,
  UnauthProfileAuthorization,
  BadgeVisibility,
  LinkedDevice,
  CopyBackupMediaItem,
  CopyBackupMediaOutcome,
  DeviceCapability,
  ProvisioningConnection,
  ProvisioningConnectionListener,
  RegisterAccountResponse,
} from '@signalapp/libsignal-client/dist/net.js';
import { Svr2MigrationSession } from '@signalapp/libsignal-client/dist/net.js';
import {
  GroupSendFullToken,
  type DonationPermit,
  type DonationPermitRequestContext,
  type ExpiringProfileKeyCredential,
  type ProfileKey,
  type ProfileKeyCredentialRequestContext,
  type ProfileKeyVersion,
  type ReceiptCredentialPresentation,
  type ServerPublicParams,
} from '@signalapp/libsignal-client/zkgroup.js';
import type { SvrKey } from '@signalapp/libsignal-client/dist/AccountKeys';
import type { Request as KTRequest } from '@signalapp/libsignal-client/dist/net/KeyTransparency.js';
import type { CallQualitySurvey } from '@signalapp/libsignal-client/dist/net/chat/UnauthCallQualityService.js';
import type {
  SingleOutboundSealedSenderMessage,
  SingleOutboundUnsealedMessage,
} from '@signalapp/libsignal-client/dist/net/chat/SingleOutboundMessage';

import { assertDev, strictAssert } from '../util/assert.std.ts';
import { parseIntOrThrow } from '../util/parseIntOrThrow.std.ts';
import {
  getAvatarCdnUrlPrefixes,
  getAvatarCdnUrlValidationConfig,
  getProfileAvatarUrl,
} from '../util/profileAvatarUrl.preload.ts';
import * as durations from '../util/durations/index.std.ts';
import type { ExplodePromiseResultType } from '../util/explodePromise.std.ts';
import { explodePromise } from '../util/explodePromise.std.ts';
import { getUserAgent } from '../util/getUserAgent.node.ts';
import { getTimeoutStream } from '../util/getStreamWithTimeout.node.ts';
import { toWebSafeBase64 } from '../util/webSafeBase64.std.ts';
import { getBasicAuth } from '../util/getBasicAuth.std.ts';
import { createHTTPSAgent } from '../util/createHTTPSAgent.node.ts';
import { createProxyAgent } from '../util/createProxyAgent.node.ts';
import type { ProxyAgent } from '../util/createProxyAgent.node.ts';
import type { FetchFunctionType } from '../util/uploads/tusProtocol.node.ts';
import { VerificationTransport } from '../types/VerificationTransport.std.ts';
import type {
  CapabilitiesType,
  CapabilitiesUploadType,
} from '../types/Capabilities.d.ts';
import type { HeaderListType } from '../types/WebAPI.d.ts';
import { ZERO_ACCESS_KEY } from '../types/SealedSender.std.ts';
import { toLogFormat } from '../types/errors.std.ts';
import { isPackIdValid, redactPackId } from '../util/Stickers.std.ts';
import type {
  ServiceIdString,
  AciString,
  UntaggedPniString,
} from '../types/ServiceId.std.ts';
import {
  fromAciObject,
  ServiceIdKind,
  serviceIdSchema,
  aciSchema,
  untaggedPniSchema,
  fromServiceIdObject,
} from '../types/ServiceId.std.ts';
import type { BackupPresentationHeadersType } from '../types/backups.node.ts';
import { HTTPError } from '../types/HTTPError.std.ts';
import {
  MAX_STICKER_CIPHERTEXT_BYTE_LENGTH,
  MAX_STICKER_PACK_MANIFEST_CIPHERTEXT_BYTE_LENGTH,
} from '../types/AttachmentSize.std.ts';
import * as Bytes from '../Bytes.std.ts';
import { randomInt } from '../Crypto.node.ts';
import * as linkPreviewFetch from '../linkPreviews/linkPreviewFetch.dom.ts';
import { isBadgeImageFileUrlValid } from '../badges/isBadgeImageFileUrlValid.std.ts';

import {
  SocketManager,
  type FirstEnvelopeListener,
  type OfflineListener,
  type OnlineListener,
  type RemoteBuildExpirationListener,
  type SocketStatuses,
  type SocketExpirationReason,
  type StatusChangeListener,
  type Unsubscribe,
} from './SocketManager.preload.ts';
import type { CDSAuthType, CDSResponseType } from './cds/Types.d.ts';
import { CDSI } from './cds/CDSI.node.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';

import type {
  WebAPICredentials,
  IRequestHandler,
  StorageServiceCallOptionsType,
  StorageServiceCredentials,
} from './Types.d.ts';
import { translateError } from './Utils.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { maybeParseUrl, urlPathFromComponents } from '../util/url.std.ts';
import { HOUR, MINUTE, SECOND } from '../util/durations/index.std.ts';
import { safeParseNumber } from '../util/numbers.std.ts';
import { getLibsignalNet } from './preconnect.preload.ts';
import type { GroupSendToken } from '../types/GroupSendEndorsements.std.ts';
import { parseUnknown } from '../util/schemas.std.ts';
import type {
  ProfileFetchAuthRequestOptions,
  ProfileFetchUnauthRequestOptions,
} from '../services/profiles.preload.ts';
import { ToastType } from '../types/Toast.std.ts';
import { isProduction } from '../util/version.std.ts';
import type { ServerAlert } from '../types/ServerAlert.std.ts';
import { isAbortError } from '../util/isAbortError.std.ts';
import { missingCaseError } from '../util/missingCaseError.std.ts';
import { drop } from '../util/drop.std.ts';
import { subscriptionConfigurationCurrencyZod } from '../types/Donations.std.ts';
import type {
  StripeDonationAmount,
  CardDetail,
} from '../types/Donations.std.ts';
import { badgeFromServerSchema } from '../badges/parseBadgesFromServer.std.ts';
import { ZERO_DECIMAL_CURRENCIES } from '../util/currency.dom.ts';
import type { JobCancelReason } from '../jobs/types.std.ts';
import {
  RemoteMegaphoneCtaDataSchema,
  type RemoteMegaphoneId,
} from '../types/Megaphone.std.ts';
import { bindRemoteConfigToLibsignalNet } from '../LibsignalNetRemoteConfig.preload.ts';
import { KeyTransparencyStore } from '../LibSignalStores.node.ts';
import { signalProtocolStore } from '../SignalProtocolStore.preload.ts';
import type { OutgoingMessageType } from './OutgoingMessage.preload.ts';
import {
  MismatchedDevicesError,
  OutgoingIdentityKeyError,
  SendMessageChallengeError,
  SendMessageNetworkError,
  UnauthorizedMessageSendError,
  UnregisteredUserError,
} from './Errors.std.ts';
import type { RawTimings } from '../types/StandaloneRegistration.std.ts';
import {
  SessionNotAllowedToRequestCodeError,
  SessionNotVerifiedError,
} from './Errors.std.ts';
import { PhoneNumberDiscoverability } from '../util/phoneNumberDiscoverability.std.ts';
import { sleep } from '../util/sleep.std.ts';
import { exponentialBackoffSleepTime } from '../util/exponentialBackoff.std.ts';
import { getCapabilities } from '../util/getCapabilities.std.ts';

const { escapeRegExp, isNumber, throttle } = lodash;

const log = createLogger('WebAPI');

// Note: this will break some code that expects to be able to use err.response when a
//   web request fails, because it will force it to text. But it is very useful for
//   debugging failed requests.
const DEBUG = false;
const DEFAULT_TIMEOUT = 30 * SECOND;

const CONTENT_TYPE_FORM_ENCODING = 'application/x-www-form-urlencoded';

function _createRedactor(
  ...toReplace: ReadonlyArray<string | undefined | null>
): RedactUrl {
  // NOTE: It would be nice to remove this cast, but TypeScript doesn't support
  //   it. However, there is [an issue][0] that discusses this in more detail.
  // [0]: https://github.com/Microsoft/TypeScript/issues/16069
  const stringsToReplace = toReplace.filter(Boolean) as Array<string>;
  return href =>
    stringsToReplace.reduce((result: string, stringToReplace: string) => {
      const pattern = RegExp(escapeRegExp(stringToReplace), 'g');
      const replacement = `[REDACTED]${stringToReplace.slice(-3)}`;
      return result.replace(pattern, replacement);
    }, href);
}

// oxlint-disable-next-line typescript/no-explicit-any
function _validateResponse(response: any, schema: any) {
  try {
    // oxlint-disable-next-line signal-desktop/no-for-in, guard-for-in
    for (const i in schema) {
      switch (schema[i]) {
        case 'object':
        case 'string':
        case 'number':
          // oxlint-disable-next-line valid-typeof
          if (typeof response[i] !== schema[i]) {
            return false;
          }
          break;
        default:
      }
    }
  } catch (ex) {
    return false;
  }

  return true;
}

const FIVE_MINUTES = 5 * MINUTE;
const GET_ATTACHMENT_CHUNK_TIMEOUT = 10 * SECOND;

type AgentCacheType = {
  [name: string]: {
    timestamp: number;
    agent: ProxyAgent | Agent;
  };
};
const agents: AgentCacheType = {};

function getContentType(response: Response) {
  if (response.headers && response.headers.get) {
    return response.headers.get('content-type');
  }

  return null;
}

function getLocaleHeaders(): Record<'Accept-Language', string> {
  return { 'Accept-Language': window.SignalContext.getI18nLocale() };
}

type FetchHeaderListType = { [name: string]: string };
type HTTPCodeType = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD';

type RedactUrl = (url: string) => string;

type ResponseType =
  | 'json'
  | 'jsonwithdetails'
  | 'bytes'
  | 'byteswithdetails'
  | 'raw'
  | 'stream'
  | 'streamwithdetails';

type PromiseAjaxOptionsType<Type extends ResponseType, OutputShape> = {
  socketManager?: SocketManager;
  basicAuth?: string;
  certificateAuthority?: string;
  chatServiceUrl?: string;
  contentType?: string;
  data?: Uint8Array<ArrayBuffer> | (() => Readable) | string;
  disableRetries?: boolean;
  disableSessionResumption?: boolean;
  headers?: HeaderListType;
  host?: string;
  maxResponseSize?: number;
  password?: string;
  path?: string;
  proxyUrl?: string;
  redactUrl?: RedactUrl;
  redirect?: 'error' | 'follow' | 'manual';
  responseType: Type;
  stack?: string;
  storageUrl?: string;
  timeout?: number;
  type: HTTPCodeType;
  user?: string;
  // oxlint-disable-next-line typescript/no-explicit-any
  validateResponse?: any;
  version: string;
  abortSignal?: AbortSignal;
} & (
  | {
      unauthenticated?: false;
      accessKey?: string;
      groupSendToken?: GroupSendToken;
    }
  | {
      unauthenticated: true;
      accessKey: undefined | string;
      groupSendToken: undefined | GroupSendToken;
    }
) &
  (Type extends 'json' | 'jsonwithdetails'
    ? {
        zodSchema: ZodType<OutputShape>;
      }
    : {
        zodSchema?: never;
      });

type JSONWithDetailsType<Data = unknown> = {
  data: Data;
  contentType: string | null;
  response: Response;
};
type BytesWithDetailsType = {
  data: Uint8Array<ArrayBuffer>;
  contentType: string | null;
  response: Response;
};
type StreamWithDetailsType = {
  stream: Readable;
  contentType: string | null;
  response: Response;
};

type GetAttachmentArgsType = {
  cdnPath: string;
  cdnNumber: number;
  headers?: Record<string, string>;
  redactor: RedactUrl;
  options?: {
    disableRetries?: boolean;
    timeout?: number;
    downloadOffset?: number;
    onProgress?: (currentBytes: number, totalBytes: number) => void;
    abortSignal?: AbortSignal;
  };
};

type GetAttachmentFromBackupTierArgsType = {
  mediaId: string;
  backupDir: string;
  mediaDir: string;
  cdnNumber: number;
  headers: Record<string, string>;
  options?: {
    disableRetries?: boolean;
    timeout?: number;
    downloadOffset?: number;
  };
};

export type SendMultiResponseType = {
  uuids404: Array<ServiceIdString>;
};

export const multiRecipient409ResponseSchema = z.array(
  z.object({
    uuid: serviceIdSchema,
    devices: z.object({
      missingDevices: z.array(z.number()).optional(),
      extraDevices: z.array(z.number()).optional(),
    }),
  })
);
export type MultiRecipient409ResponseType = z.infer<
  typeof multiRecipient409ResponseSchema
>;

export const multiRecipient410ResponseSchema = z.array(
  z.object({
    uuid: serviceIdSchema,
    devices: z.object({
      staleDevices: z.array(z.number()).optional(),
    }),
  })
);
export type MultiRecipient410ResponseType = z.infer<
  typeof multiRecipient410ResponseSchema
>;

function isSuccess(status: number): boolean {
  return status >= 0 && status < 400;
}

function getHostname(url: string): string {
  const urlObject = new URL(url);
  return urlObject.hostname;
}

type FetchOptionsType = Omit<RequestInit, 'headers'> & {
  headers: Record<string, string>;
  timeout?: number;
  // This is patch-packaged
  ca?: string;
};

async function getFetchOptions<Type extends ResponseType, OutputShape>(
  options: Omit<PromiseAjaxOptionsType<Type, OutputShape>, 'responseType'>
): Promise<FetchOptionsType> {
  const { proxyUrl } = options;

  const timeout =
    typeof options.timeout === 'number' ? options.timeout : DEFAULT_TIMEOUT;

  const agentType = options.unauthenticated ? 'unauth' : 'auth';
  const cacheKey = `${proxyUrl}-${agentType}`;

  const { timestamp } = agents[cacheKey] || { timestamp: null };
  if (!timestamp || timestamp + FIVE_MINUTES < Date.now()) {
    if (timestamp) {
      log.info(`Cycling agent for type ${agentType}`);
    }
    agents[cacheKey] = {
      agent: proxyUrl
        ? await createProxyAgent(proxyUrl)
        : createHTTPSAgent({
            keepAlive: !options.disableSessionResumption,
            maxCachedSessions: options.disableSessionResumption ? 0 : undefined,
          }),
      timestamp: Date.now(),
    };
  }
  const agentEntry = agents[cacheKey];
  const agent = agentEntry?.agent ?? undefined;

  let body: BodyInit | undefined;
  if (typeof options.data === 'string') {
    body = options.data;
  } else if (typeof options.data === 'function') {
    body = options.data();
  } else if (options.data instanceof Uint8Array) {
    // node-fetch's BodyInit type only allows Buffer
    // oxlint-disable-next-line no-restricted-globals
    body = Buffer.from(options.data);
  } else if (options.data != null) {
    throw missingCaseError(options.data);
  }

  const fetchOptions: FetchOptionsType = {
    method: options.type,
    body,
    headers: {
      // libsignal-net adds the user-agent header for us
      ...(options.socketManager
        ? null
        : { 'User-Agent': getUserAgent(options.version) }),
      'X-Signal-Agent': 'OWD',
      ...options.headers,
    } satisfies FetchHeaderListType,
    redirect: options.redirect,
    agent,
    ca: options.certificateAuthority,
    timeout,
    signal: options.abortSignal,
    size: options.maxResponseSize,
  };

  if (options.contentType) {
    fetchOptions.headers['Content-Type'] = options.contentType;
  }

  return fetchOptions;
}

async function _promiseAjax<Type extends ResponseType, OutputShape>(
  providedUrl: string | null,
  options: PromiseAjaxOptionsType<Type, OutputShape>
): Promise<unknown> {
  const fetchOptions = await getFetchOptions(options);
  const { socketManager } = options;

  const url = providedUrl || `${options.host}/${options.path}`;
  const logType = socketManager ? '(WS)' : '(REST)';
  const redactedURL = options.redactUrl ? options.redactUrl(url) : url;

  const { accessKey, basicAuth, groupSendToken, unauthenticated } = options;

  let unauthLabel = '';
  if (options.unauthenticated) {
    if (groupSendToken != null) {
      unauthLabel = ' (unauth+gse)';
    } else if (accessKey === ZERO_ACCESS_KEY) {
      unauthLabel = ' (unauth+zero-key)';
    } else if (accessKey != null) {
      unauthLabel = ' (unauth+key)';
    } else {
      unauthLabel = ' (unauth)';
    }
  }
  const logId = `${options.type} ${logType} ${redactedURL}${unauthLabel}`;
  log.info(logId);

  if (fetchOptions.body instanceof Uint8Array) {
    const contentLength = fetchOptions.body.byteLength;

    // node-fetch doesn't set content-length like S3 requires
    fetchOptions.headers['Content-Length'] = contentLength.toString();
  }

  if (basicAuth) {
    fetchOptions.headers.Authorization = `Basic ${basicAuth}`;
  } else if (unauthenticated) {
    if (groupSendToken != null) {
      fetchOptions.headers['Group-Send-Token'] = Bytes.toBase64(groupSendToken);
    } else if (accessKey != null) {
      // Access key is already a Base64 string
      fetchOptions.headers['Unidentified-Access-Key'] = accessKey;
    }
  } else if (options.user && options.password) {
    fetchOptions.headers.Authorization = getBasicAuth({
      username: options.user,
      password: options.password,
    });
  }

  let response: Response;

  try {
    response = socketManager
      ? await socketManager.fetch(url, fetchOptions)
      : await fetch(url, fetchOptions);
  } catch (e) {
    if (isAbortError(e)) {
      throw e;
    }
    log.warn(logId, 0, 'Error');
    const stack = `${e.stack}\nInitial stack:\n${options.stack}`;
    throw makeHTTPError('promiseAjax catch', 0, {}, e.toString(), stack);
  }

  const urlHostname = getHostname(url);

  if (
    response.status < 500 &&
    options.storageUrl &&
    url.startsWith(options.storageUrl)
  ) {
    // The cloud infrastructure that sits in front of the Storage Service / Groups server
    // has in the past terminated requests with a 403 before they make it to a Signal
    // server. That's a problem, since we might take destructive action locally in
    // response to a 403. Responses from a Signal server should always contain the
    // `x-signal-timestamp` headers.
    if (response.headers.get('x-signal-timestamp') == null) {
      log.error(
        logId,
        response.status,
        'Invalid header: missing required x-signal-timestamp header'
      );

      onIncorrectHeadersFromStorageService();

      throw new Error(
        `${logId} ${response.status}: Dropping response, missing required x-signal-timestamp header`
      );
    }
  }

  if (
    options.chatServiceUrl &&
    getHostname(options.chatServiceUrl) === urlHostname
  ) {
    if (response.status === 499) {
      emitRemoteBuildExpiration();
    }

    if (!unauthenticated && response.status === 401) {
      log.warn('Got 401 from Signal Server. We might be unlinked.');
      for (const listener of mightBeUnlinkedListeners) {
        listener();
      }
    }
  }

  // oxlint-disable-next-line typescript/no-redundant-type-constituents
  let result: string | Uint8Array<ArrayBuffer> | Readable | unknown;
  try {
    if (DEBUG && !isSuccess(response.status)) {
      result = await response.text();
      // oxlint-disable-next-line no-console
      console.error(result);
    } else if (
      (options.responseType === 'json' ||
        options.responseType === 'jsonwithdetails') &&
      /^application\/json(;.*)?$/.test(
        response.headers.get('Content-Type') || ''
      )
    ) {
      result = await response.json();
    } else if (
      options.responseType === 'bytes' ||
      options.responseType === 'byteswithdetails'
    ) {
      result = await response.buffer();
    } else if (
      options.responseType === 'stream' ||
      options.responseType === 'streamwithdetails'
    ) {
      result = response.body;
    } else if (options.responseType === 'raw') {
      result = response;
    } else {
      result = await response.text();
    }
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    if (error instanceof FetchError && error.type === 'max-size') {
      log.warn(logId, response.status, 'Response too large');
      // Not using error.message or error.stack, as they contain the unredacted URL
      throw makeHTTPError(
        `promiseAjax: response body was over ${options.maxResponseSize} bytes`,
        response.status,
        response.headers.raw(),
        undefined,
        options.stack
      );
    }
    log.warn(logId, response.status, 'Error');
    const stack = `${error.stack}\nInitial stack:\n${options.stack}`;
    throw makeHTTPError(
      `promiseAjax: error parsing body (Content-Type: ${response.headers.get('content-type')})`,
      response.status,
      response.headers.raw(),
      stack
    );
  }

  if (!isSuccess(response.status)) {
    log.warn(logId, response.status, 'Error');

    throw makeHTTPError(
      'promiseAjax: error response',
      response.status,
      response.headers.raw(),
      result,
      options.stack
    );
  }
  if (
    options.responseType === 'json' ||
    options.responseType === 'jsonwithdetails'
  ) {
    if (options.zodSchema) {
      try {
        result = parseUnknown(options.zodSchema, result);
      } catch (e) {
        log.error(logId, response.status, 'Validation error', e.stack);
        throw e;
      }
    }
    if (options.validateResponse) {
      if (!_validateResponse(result, options.validateResponse)) {
        log.error(logId, response.status, 'Validation error');
        throw makeHTTPError(
          'promiseAjax: invalid response',
          response.status,
          response.headers.raw(),
          result,
          options.stack
        );
      }
    }
  }

  if (options.responseType === 'stream') {
    log.info(logId, response.status, 'Streaming');
    response.body?.on('error', e => {
      log.info(logId, 'Errored while streaming:', e.message);
    });
    response.body?.on('end', () => {
      log.info(logId, response.status, 'Streaming ended');
    });
    return result;
  }

  if (options.responseType === 'streamwithdetails') {
    log.info(logId, response.status, 'Streaming with details');
    response.body?.on('error', e => {
      log.info(logId, 'Errored while streaming:', e.message);
    });
    response.body?.on('end', () => {
      log.info(logId, response.status, 'Streaming ended');
    });

    const fullResult: StreamWithDetailsType = {
      stream: result as Readable,
      contentType: getContentType(response),
      response,
    };

    return fullResult;
  }

  log.info(logId, response.status, 'Success');

  if (options.responseType === 'byteswithdetails') {
    assertDev(
      Bytes.isNonSharedUint8Array(result),
      'Expected Uint8Array result'
    );
    const fullResult: BytesWithDetailsType = {
      data: result,
      contentType: getContentType(response),
      response,
    };

    return fullResult;
  }

  if (options.responseType === 'jsonwithdetails') {
    const fullResult: JSONWithDetailsType = {
      data: result,
      contentType: getContentType(response),
      response,
    };

    return fullResult;
  }

  return result;
}

async function _retry<R>(
  f: () => Promise<R>,
  provided?: { abortSignal?: AbortSignal } & (
    | { limit: number; count: number }
    | { limit?: undefined; count?: undefined }
  )
): Promise<R> {
  const count = (provided?.count ?? 0) + 1;
  const limit = provided?.limit ?? 3;
  const abortSignal = provided?.abortSignal;

  try {
    return await f();
  } catch (e) {
    const httpNoNetwork = e instanceof HTTPError && e.code === -1;
    const libsignalNoNetwork =
      e instanceof LibSignalErrorBase &&
      (e.code === ErrorCode.IoError ||
        e.code === ErrorCode.ChatServiceInactive);

    if (
      count < limit &&
      !abortSignal?.aborted &&
      (httpNoNetwork || libsignalNoNetwork)
    ) {
      return new Promise(resolve => {
        setTimeout(() => {
          resolve(_retry(f, { abortSignal, limit, count }));
        }, 1000);
      });
    }
    throw e;
  }
}

type OuterAjaxReturnType<Type extends ResponseType, OutputShape> = {
  json: Promise<OutputShape>;
  jsonwithdetails: Promise<JSONWithDetailsType<OutputShape>>;
  bytes: Promise<Uint8Array<ArrayBuffer>>;
  byteswithdetails: Promise<BytesWithDetailsType>;
  stream: Promise<Readable>;
  streamwithdetails: Promise<StreamWithDetailsType>;
  raw: Promise<Response>;
}[Type];

function _outerAjax<Type extends ResponseType, OutputShape>(
  providedUrl: string | null,
  options: PromiseAjaxOptionsType<Type, OutputShape>
): OuterAjaxReturnType<Type, OutputShape>;

async function _outerAjax<Type extends ResponseType, OutputShape>(
  url: string | null,
  options: PromiseAjaxOptionsType<Type, OutputShape>
): Promise<unknown> {
  // oxlint-disable-next-line no-param-reassign
  options.stack = new Error().stack; // just in case, save stack here.

  if (options.disableRetries) {
    return _promiseAjax(url, options);
  }

  return _retry(() => _promiseAjax(url, options), {
    abortSignal: options.abortSignal,
  });
}

function makeHTTPError(
  message: string,
  providedCode: number,
  headers: HeaderListType,
  response: unknown,
  stack?: string
) {
  return new HTTPError(message, {
    code: providedCode,
    headers: makeKeysLowercase(headers),
    response,
    stack,
  });
}

export function makeKeysLowercase<V>(
  headers: Record<string, V>
): Record<string, V> {
  const lowerCase: Record<string, V> = Object.create(null);

  for (const [key, value] of Object.entries(headers)) {
    lowerCase[key.toLowerCase()] = value;
  }

  return lowerCase;
}

const CHAT_CALLS = {
  accountAttributes: 'v1/accounts/attributes',
  attachmentUploadForm: 'v4/attachments/form/upload',
  attestation: 'v1/attestation',
  backupAuth: 'v2/backup/auth',
  backupMediaDelete: 'v1/archives/media/delete',
  batchIdentityCheck: 'v1/profile/identity_check/batch',
  boostReceiptCredentials: 'v1/subscription/boost/receipt_credentials',
  callLinkCreateAuth: 'v1/call-link/create-auth',
  configV2: 'v2/config',
  confirmPaypalBoost: 'v1/subscription/boost/paypal/confirm',
  confirmUsername: 'v1/accounts/username_hash/confirm',
  createBoost: 'v1/subscription/boost/create',
  createPaypalBoost: 'v1/subscription/boost/paypal/create',
  deliveryCert: 'v1/certificate/delivery',
  directoryAuthV2: 'v2/directory/auth',
  discovery: 'v1/discovery',
  donationPermits: 'v1/donation/permit',
  getBackupCredentials: 'v1/archives/auth',
  getGroupCredentials: 'v1/certificate/auth/group',
  getIceServers: 'v2/calling/relays',
  keys: 'v2/keys',
  linkDevice: 'v1/devices/link',
  messages: 'v1/messages',
  profile: 'v1/profile',
  provisioningCode: 'v1/devices/provisioning/code',
  provisioningMessage: 'v1/provisioning',
  setBackupId: 'v1/archives/backupid',
  signed: 'v2/keys/signed',
  storageToken: 'v1/storage/auth',
  subscriptionConfiguration: 'v1/subscription/configuration',
  subscriptions: 'v1/subscription',
  transferArchive: 'v1/devices/transfer_archive',
  waitForLinkedDevice: 'v1/devices/wait_for_linked_device',
  whoami: 'v1/accounts/whoami',
};

const STORAGE_CALLS = {
  getGroupAvatarUpload: 'v2/groups/avatar/form',
  groupLog: 'v2/groups/logs',
  groupJoinedAtVersion: 'v2/groups/joined_at_version',
  groups: 'v2/groups',
  groupsViaLink: 'v2/groups/join/',
  groupToken: 'v2/groups/token',
  storageManifest: 'v1/storage/manifest',
  storageModify: 'v1/storage/',
  storageRead: 'v1/storage/read',
};

const RESOURCE_CALLS = {
  getOnboardingStoryManifest:
    'dynamic/desktop/stories/onboarding/manifest.json',
  releaseNotesManifest: 'dynamic/release-notes/release-notes-v2.json',
  releaseNotes: 'static/release-notes',
};

type AjaxChatOptionsType = {
  host: 'chatService';
  call: keyof typeof CHAT_CALLS;
  unauthenticated?: true;
  accessKey?: string;
  groupSendToken?: GroupSendToken;
  isRegistration?: true;
};

type AjaxStorageOptionsType = {
  host: 'storageService';
  call: keyof typeof STORAGE_CALLS;
  basicAuth?: string;
  disableSessionResumption?: true;
} & ({ username: string; password: string } | object);

type AjaxResourceOptionsType = {
  host: 'resources';
  call: keyof typeof RESOURCE_CALLS;
};

type AjaxResponseType =
  | 'json'
  | 'jsonwithdetails'
  | 'bytes'
  | 'byteswithdetails';

type AjaxOptionsType<Type extends AjaxResponseType, OutputShape = unknown> = (
  | AjaxStorageOptionsType
  | AjaxResourceOptionsType
  | AjaxChatOptionsType
) & {
  contentType?: string;
  data?: Uint8Array<ArrayBuffer> | string;
  headers?: HeaderListType;
  httpType: HTTPCodeType;
  jsonData?: unknown;
  redactUrl?: RedactUrl;
  responseType?: Type;
  timeout?: number;
  urlParameters?: string;
  // oxlint-disable-next-line typescript/no-explicit-any
  validateResponse?: any;
  abortSignal?: AbortSignal;
} & (Type extends 'json' | 'jsonwithdetails'
    ? {
        zodSchema: ZodType<OutputShape>;
      }
    : {
        zodSchema?: never;
      });

export type WebAPIConnectOptionsType = WebAPICredentials & {
  hasStoriesDisabled: boolean;
  hasBuildExpired: boolean;
};

type StickerPackManifestType = Uint8Array<ArrayBuffer>;

export type GroupCredentialType = {
  credential: string;
  redemptionTime: number;
};
export type GroupCredentialsType = {
  groupPublicParamsHex: string;
  authCredentialPresentationHex: string;
};
export type CallLinkAuthCredentialsType = {
  callLinkPublicParamsHex: string;
  authCredentialPresentationHex: string;
};
export type GetGroupLogOptionsType = Readonly<{
  startVersion: number | undefined;
  includeFirstState: boolean;
  includeLastState: boolean;
  maxSupportedChangeEpoch: number;
  cachedEndorsementsExpiration: number | null; // seconds
}>;
export type GroupLogResponseType = {
  changes: Proto.GroupChanges;
  groupSendEndorsementsResponse: Uint8Array<ArrayBuffer> | null;
} & (
  | {
      paginated: false;
    }
  | {
      paginated: true;
      currentRevision: number;
      start: number;
      end: number;
    }
);

const uploadProfileZod = z.object({
  about: z.string().nullish(),
  aboutEmoji: z.string().nullish(),
  avatar: z.boolean(),
  sameAvatar: z.boolean(),
  commitment: z.string(),
  name: z.string(),
  paymentAddress: z.string().nullish(),
  phoneNumberSharing: z.string().nullish(),
  version: z.string(),
});
export type ProfileRequestDataType = z.infer<typeof uploadProfileZod>;

const uploadAvatarHeadersZod = z.object({
  acl: z.string(),
  algorithm: z.string(),
  credential: z.string(),
  date: z.string(),
  key: z.string(),
  policy: z.string(),
  signature: z.string(),
});
export type UploadAvatarHeadersType = z.infer<typeof uploadAvatarHeadersZod>;
const uploadAvatarOrOther = z.union([
  uploadAvatarHeadersZod,
  z.string(),
  z.undefined(),
]);
export type UploadAvatarHeadersOrOtherType = z.infer<
  typeof uploadAvatarOrOther
>;

const remoteConfigResponseZod = z.object({
  config: z.object({}).catchall(z.string()),
});
export type RemoteConfigResponseType = {
  config: Map<string, string> | 'unmodified';
} & Readonly<{
  serverTimestamp: number;
  configHash: string;
}>;

export type ProfileType = Readonly<{
  identityKey?: string;
  name?: string;
  about?: string;
  aboutEmoji?: string;
  avatar?: string;
  phoneNumberSharing?: string;
  unidentifiedAccess?: string;
  unrestrictedUnidentifiedAccess?: boolean;
  uuid?: string;
  credential?: string;

  capabilities?: CapabilitiesType;
  paymentAddress?: string;
  badges?: unknown;
}>;

export type GetAccountForUsernameOptionsType = Readonly<{
  hash: Uint8Array<ArrayBuffer>;
}>;

export type GetAccountForUsernameResultType = AciString | null;

export type GetIceServersResultType = Readonly<{
  relays?: ReadonlyArray<IceServerGroupType>;
}>;

export type IceServerGroupType = Readonly<{
  username: string;
  password: string;
  urls?: ReadonlyArray<string>;
  urlsWithIps?: ReadonlyArray<string>;
  hostname?: string;
  ttl?: number;
}>;

export type GetSenderCertificateResultType = Readonly<{ certificate: string }>;

const whoamiResultZod = z.object({
  uuid: z.string(),
  pni: untaggedPniSchema.nullish(),
  number: z.string().nullish(),
  usernameHash: z.string().nullish(),
  usernameLinkHandle: z.string().nullish(),
});
export type WhoamiResultType = z.infer<typeof whoamiResultZod>;

export type CdsLookupOptionsType = Readonly<{
  e164s: ReadonlyArray<string>;
  acisAndAccessKeys?: ReadonlyArray<{ aci: AciString; accessKey: string }>;
  returnAcisWithoutUaks?: boolean;
}>;

export type GetGroupCredentialsOptionsType = Readonly<{
  startDayInMs: number;
  endDayInMs: number;
}>;

export type GetGroupCredentialsResultType = Readonly<{
  pni?: UntaggedPniString | null;
  credentials: ReadonlyArray<GroupCredentialType>;
  callLinkAuthCredentials: ReadonlyArray<GroupCredentialType>;
}>;

const verifyServiceIdResponse = z.object({
  elements: z.array(
    z.object({
      uuid: serviceIdSchema,
      identityKey: z.string(),
    })
  ),
});

export type VerifyServiceIdRequestType = Array<{
  uuid: ServiceIdString;
  fingerprint: string;
}>;
export type VerifyServiceIdResponseType = z.infer<
  typeof verifyServiceIdResponse
>;

export type ConfirmUsernameOptionsType = Readonly<{
  username: string;
  encryptedUsername: Uint8Array<ArrayBuffer>;
  abortSignal?: AbortSignal;
}>;

export type ConfirmUsernameResultType = Readonly<{
  usernameLinkHandle: string;
}>;

export type ResolveUsernameByLinkOptionsType = Readonly<{
  entropy: Uint8Array<ArrayBuffer>;
  uuid: string;
}>;
export type ResolveUsernameLinkResultType = {
  username: string;
  hash: Uint8Array<ArrayBuffer>;
} | null;

export type CreateAccountOptionsType = Readonly<{
  sessionId: string;
  newPassword: string;
  registrationId: number;
  accessKey: Uint8Array<ArrayBuffer>;
  aciPublicKey: PublicKey;
  aciSignedPreKey: UploadSignedPreKeyType;
  aciPqLastResortPreKey: UploadKyberPreKeyType;
  registrationLockToken?: string;
  recoveryPassword: Uint8Array<ArrayBuffer>;
  phoneNumberDiscoverability: PhoneNumberDiscoverability;

  number: string;
  pniRegistrationId: number;
  pniPublicKey: PublicKey;
  pniSignedPreKey: UploadSignedPreKeyType;
  pniPqLastResortPreKey: UploadKyberPreKeyType;
}>;

const linkDeviceResultZod = z.object({
  uuid: aciSchema,
  pni: untaggedPniSchema.nullish(),
  deviceId: z.number(),
});
export type LinkDeviceResultType = z.infer<typeof linkDeviceResultZod>;

const subscriptionConfigurationResultZod = z.object({
  currencies: z.record(z.string(), subscriptionConfigurationCurrencyZod),
  levels: z.record(
    z.string(),
    z.object({
      badge: badgeFromServerSchema,
    })
  ),
});
export type SubscriptionConfigurationResultType = z.infer<
  typeof subscriptionConfigurationResultZod
>;

export type ReportMessageOptionsType = Readonly<{
  senderAci: AciString;
  serverGuid: string;
  token?: string;
}>;

export type AttachmentUploadFormType = {
  cdn: number;
  key: string;
  headers: Record<string, string>;
  signedUploadLocation: string;
};

export type ServerKeyCountType = Readonly<{
  count: number;
  pqCount: number;
}>;

export type LinkDeviceOptionsType = Readonly<
  {
    aci: AciString;
    verificationCode: string;
    encryptedDeviceName?: string;
    newPassword: string;
    registrationId: number;
    aciSignedPreKey: UploadSignedPreKeyType;
    aciPqLastResortPreKey: UploadKyberPreKeyType;
  } & (
    | {
        hasE164: true;
        pniRegistrationId: number;
        pniSignedPreKey: UploadSignedPreKeyType;
        pniPqLastResortPreKey: UploadKyberPreKeyType;
      }
    | {
        hasE164: false;
        pniRegistrationId?: undefined;
        pniSignedPreKey?: undefined;
        pniPqLastResortPreKey?: undefined;
      }
  )
>;

export type CreateBoostOptionsType = Readonly<{
  currency: string;
  amount: StripeDonationAmount;
  level: number;
  paymentMethod: string;
  donationPermitBase64: string;
}>;
const CreateBoostResultSchema = z.object({
  clientSecret: z.string(),
});
export type CreateBoostResultType = z.infer<typeof CreateBoostResultSchema>;

export type CreateBoostReceiptCredentialsOptionsType = Readonly<{
  paymentIntentId: string;
  receiptCredentialRequest: string;
  processor: 'STRIPE' | 'BRAINTREE';
}>;
const CreateBoostReceiptCredentialsResultSchema = z.object({
  receiptCredentialResponse: z.string(),
});
export type CreateBoostReceiptCredentialsResultType = z.infer<
  typeof CreateBoostReceiptCredentialsResultSchema
>;

// https://docs.stripe.com/api/payment_methods/create?api-version=2025-05-28.basil&lang=node#create_payment_method-card
type CreatePaymentMethodWithStripeOptionsType = Readonly<{
  cardDetail: CardDetail;
}>;
const CreatePaymentMethodWithStripeResultSchema = z.object({
  id: z.string(),
});
type CreatePaymentMethodWithStripeResultType = z.infer<
  typeof CreatePaymentMethodWithStripeResultSchema
>;

// https://docs.stripe.com/api/payment_intents/confirm?api-version=2025-05-28.basil
export type ConfirmIntentWithStripeOptionsType = Readonly<{
  clientSecret: string;
  idempotencyKey: string;
  paymentIntentId: string;
  paymentMethodId: string;
  returnUrl: string;
}>;
const ConfirmIntentWithStripeResultSchema = z.object({
  // https://docs.stripe.com/api/payment_intents/object#payment_intent_object-status
  status: z.string(),
  // https://docs.stripe.com/api/payment_intents/object#payment_intent_object-next_action
  next_action: z
    .object({
      type: z.string(),
      redirect_to_url: z
        .object({
          return_url: z.string(), // what we provided originally
          url: z.string(), // what we need to redirect to
        })
        .nullable(),
    })
    .nullable(),
  // https://docs.stripe.com/api/payment_intents/object#payment_intent_object-last_payment_error
  last_payment_error: z
    .object({
      type: z.string(),
      advice_code: z.string().nullable(),
      message: z.string().nullable(),
    })
    .nullable(),
});
type ConfirmIntentWithStripeResultType = z.infer<
  typeof ConfirmIntentWithStripeResultSchema
>;

export type CreatePaypalBoostOptionsType = Readonly<{
  currency: string;
  amount: StripeDonationAmount;
  level: number;
  returnUrl: string;
  cancelUrl: string;
}>;
const CreatePaypalBoostResultSchema = z.object({
  approvalUrl: z.string(),
  paymentId: z.string(),
});
export type CreatePaypalBoostResultType = z.infer<
  typeof CreatePaypalBoostResultSchema
>;

export type ConfirmPaypalBoostOptionsType = Readonly<{
  currency: string;
  amount: number;
  level: number;
  payerId: string;
  paymentId: string;
  paymentToken: string;
}>;
const ConfirmPaypalBoostResultSchema = z.object({
  paymentId: z.string(),
});
export type ConfirmPaypalBoostResultType = z.infer<
  typeof ConfirmPaypalBoostResultSchema
>;

export type CreateDonationPermitsOptionsType = Readonly<{
  requestContext: DonationPermitRequestContext;
  serverParams: ServerPublicParams;
}>;

export type RedeemReceiptOptionsType = Readonly<{
  receiptCredentialPresentation: ReceiptCredentialPresentation;
  badgeVisibility: BadgeVisibility;
}>;

export type RequestVerificationResultType = Readonly<{
  sessionId: string;
}>;

export type SetBackupIdOptionsType = Readonly<{
  messagesBackupAuthCredentialRequest: Uint8Array<ArrayBuffer>;
  mediaBackupAuthCredentialRequest: Uint8Array<ArrayBuffer>;
}>;

export type UploadBackupOptionsType = Readonly<{
  headers: BackupPresentationHeadersType;
  stream: Readable;
}>;

export type CopyBackupMediaOptionsType = Readonly<{
  auth: BackupAuth;
  items: ReadonlyArray<CopyBackupMediaItem>;
}>;

export type BackupListMediaOptionsType = Readonly<{
  auth: BackupAuth;
  cursor?: string;
  limit: number;
}>;

export type BackupListMediaResponseType = Readonly<{
  storedMediaObjects: ReadonlyArray<{
    cdn: number;
    mediaId: string;
    objectLength: number;
  }>;
  backupDir: string;
  mediaDir: string;
  cursor?: string;
}>;

export type BackupDeleteMediaItemType = Readonly<{
  cdn: number;
  mediaId: string;
}>;

export type BackupDeleteMediaOptionsType = Readonly<{
  headers: BackupPresentationHeadersType;
  mediaToDelete: ReadonlyArray<BackupDeleteMediaItemType>;
}>;

export type GetBackupCredentialsOptionsType = Readonly<{
  startDayInMs: number;
  endDayInMs: number;
}>;

const backupCredentialListSchema = z
  .object({
    credential: z.string().transform(x => Bytes.fromBase64(x)),
    redemptionTime: z
      .number()
      .transform(x => durations.DurationInSeconds.fromSeconds(x)),
  })
  .array();

export const getBackupCredentialsResponseSchema = z.object({
  credentials: z.object({
    messages: backupCredentialListSchema,
    media: backupCredentialListSchema,
  }),
});

export type GetBackupCredentialsResponseType = z.infer<
  typeof getBackupCredentialsResponseSchema
>;

export type GetBackupCDNCredentialsResponseType = Readonly<{
  headers: Record<string, string>;
}>;

export type GetBackupStreamOptionsType = Readonly<{
  cdn: number;
  backupDir: string;
  backupName: string;
  headers: Record<string, string>;
  downloadOffset: number;
  onProgress: (currentBytes: number, totalBytes: number) => void;
  abortSignal?: AbortSignal;
}>;

export type GetEphemeralBackupStreamOptionsType = Readonly<{
  cdn: number;
  key: string;
  downloadOffset: number;
  onProgress: (currentBytes: number, totalBytes: number) => void;
  abortSignal?: AbortSignal;
}>;

export type GetMessageBackupInfoResponseType = Readonly<{
  cdn: number;
  backupDir: string;
  backupName: string;
}>;

export type GetMediaBackupInfoResponseType = Readonly<{
  backupDir: string;
  mediaDir: string;
  usedSpace: number;
}>;

export const megaphoneSchema = z.object({
  uuid: z.string(),
  image: z.string().optional(),
  title: z.string(),
  body: z.string(),
  primaryCtaText: z.string().optional(),
  secondaryCtaText: z.string().optional(),
});

export type MegaphoneResponseType = z.infer<typeof megaphoneSchema>;

export const releaseNoteSchema = z.object({
  uuid: z.string(),
  title: z.string(),
  body: z.string(),
  linkText: z.string().optional(),
  callToActionText: z.string().optional(),
  includeBoostMessage: z.boolean().optional().default(true),
  bodyRanges: z
    .array(
      z.object({
        style: z.string().optional(),
        start: z.number().optional(),
        length: z.number().optional(),
      })
    )
    .optional(),
  media: z.string().optional(),
  mediaHeight: z.coerce
    .number()
    .optional()
    .transform(x => x || undefined),
  mediaWidth: z.coerce
    .number()
    .optional()
    .transform(x => x || undefined),
  mediaContentType: z.string().optional(),
});

export type ReleaseNoteResponseType = z.infer<typeof releaseNoteSchema>;

export const releaseNotesManifestSchema = z.object({
  announcements: z
    .object({
      uuid: z.string(),
      countries: z.string().optional(),
      desktopMinVersion: z.string().optional(),
      link: z.string().optional(),
      ctaId: z.string().optional(),
    })
    .array(),
  megaphones: z
    .object({
      uuid: z.intersection(z.string(), z.custom<RemoteMegaphoneId>()),
      priority: z.number(),
      countries: z.string().optional(),
      desktopMinVersion: z.string().optional(),
      dontShowBeforeEpochSeconds: z.number(),
      dontShowAfterEpochSeconds: z.number(),
      showForNumberOfDays: z.number().nonnegative(),
      conditionalId: z.string().optional(),
      primaryCtaId: z.string().optional(),
      primaryCtaData: RemoteMegaphoneCtaDataSchema.optional(),
      secondaryCtaId: z.string().optional(),
      secondaryCtaData: RemoteMegaphoneCtaDataSchema.optional(),
    })
    .array(),
});

export type ReleaseNotesManifestResponseType = z.infer<
  typeof releaseNotesManifestSchema
>;

export type GetReleaseNoteImageAttachmentResultType = Readonly<{
  imageData: Uint8Array<ArrayBuffer>;
  contentType: string | null;
}>;

export type CallLinkCreateAuthResponseType = Readonly<{
  credential: string;
}>;

const StorageServiceCredentialsSchema = z.object({
  username: z.string(),
  password: z.string(),
});

const callLinkCreateAuthResponseSchema = z.object({
  credential: z.string(),
}) satisfies z.ZodSchema<CallLinkCreateAuthResponseType>;

const TransferArchiveSchema = z.union([
  z.object({
    cdn: z.number(),
    key: z.string(),
  }),
  z.object({
    error: z.union([
      z.literal('RELINK_REQUESTED'),
      z.literal('CONTINUE_WITHOUT_UPLOAD'),
    ]),
  }),
]);

export type TransferArchiveType = z.infer<typeof TransferArchiveSchema>;

export type GetTransferArchiveOptionsType = Readonly<{
  timeout?: number;
  abortSignal?: AbortSignal;
}>;

export type ProxiedRequestParams = Readonly<{
  method: 'GET' | 'HEAD';
  url: string;
  headers?: HeaderListType;
  signal?: AbortSignal;
}>;

const backupFileHeadersSchema = z.object({
  'content-length': z.coerce.number(),
  'last-modified': z.coerce.date(),
});

type BackupFileHeadersType = z.infer<typeof backupFileHeadersSchema>;

const secondsTimestampToDate = z.coerce
  .number()
  .transform(sec => new Date(sec * 1_000));

const subscriptionResponseSchema = z.object({
  subscription: z
    .object({
      level: z.number(),
      billingCycleAnchor: secondsTimestampToDate.optional(),
      endOfCurrentPeriod: secondsTimestampToDate.optional(),
      active: z.boolean(),
      cancelAtPeriodEnd: z.boolean().optional(),
      currency: z.string().optional(),
      amount: z.number().nonnegative().optional(),
    })
    .transform(data => {
      const result = { ...data };
      if (result.currency && result.amount) {
        result.amount = ZERO_DECIMAL_CURRENCIES.has(
          result.currency.toLowerCase()
        )
          ? result.amount
          : result.amount / 100;
      }
      return result;
    })
    .nullish(),
});

export type SubscriptionResponseType = z.infer<
  typeof subscriptionResponseSchema
>;

export type UploadSignedPreKeyType = {
  keyId: number;
  publicKey: PublicKey;
  signature: Uint8Array<ArrayBuffer>;
};
export type UploadPreKeyType = {
  keyId: number;
  publicKey: PublicKey;
};
export type UploadKyberPreKeyType = {
  keyId: number;
  publicKey: KEMPublicKey;
  signature: Uint8Array<ArrayBuffer>;
};

type SerializedSignedPreKeyType = Readonly<{
  keyId: number;
  publicKey: string;
  signature: string;
}>;

export type UploadKeysType = {
  identityKey: PublicKey;

  // If a field is not provided, the server won't update its data.
  preKeys?: Array<UploadPreKeyType>;
  pqPreKeys?: Array<UploadKyberPreKeyType>;
  pqLastResortPreKey?: UploadKyberPreKeyType;
  signedPreKey?: UploadSignedPreKeyType;
};

const ServerKeyResponseSchema = z.object({
  devices: z.array(
    z.object({
      deviceId: z.number(),
      registrationId: z.number(),
      preKey: z
        .object({
          keyId: z.number(),
          publicKey: z.string(),
        })
        .nullish(),
      signedPreKey: z
        .object({
          keyId: z.number(),
          publicKey: z.string(),
          signature: z.string(),
        })
        .nullish(),
      pqPreKey: z
        .object({
          keyId: z.number(),
          publicKey: z.string(),
          signature: z.string(),
        })
        .nullish(),
    })
  ),
  identityKey: z.string(),
});

type ServerKeyResponseType = z.infer<typeof ServerKeyResponseSchema>;

export type ServerKeysType = {
  devices: Array<{
    deviceId: number;
    registrationId: number;

    // We'll get a 404 if none of these keys are provided; we'll have at least one
    preKey?: {
      keyId: number;
      publicKey: Uint8Array<ArrayBuffer>;
    };
    signedPreKey?: {
      keyId: number;
      publicKey: Uint8Array<ArrayBuffer>;
      signature: Uint8Array<ArrayBuffer>;
    };
    pqPreKey?: {
      keyId: number;
      publicKey: Uint8Array<ArrayBuffer>;
      signature: Uint8Array<ArrayBuffer>;
    };
  }>;
  identityKey: Uint8Array<ArrayBuffer>;
};

export type ChallengeType = {
  readonly type: 'captcha';
  readonly token: string;
  readonly captcha: string;
};

export type ProxiedRequestOptionsType = {
  returnUint8Array?: boolean;
  start?: number;
  end?: number;
};

type InflightCallback = (cancelReason: string) => unknown;

const libsignalNet = getLibsignalNet();

const {
  certificateAuthority,
  contentProxyUrl,
  proxyUrl,
  resourcesUrl,
  serverUrl: chatServiceUrl,
  storageUrl,
  stripePublishableKey,
  updatesUrl,
  version,
} = window.SignalContext.config;

const cdnUrlObject: Readonly<{
  '0': string;
  [propName: string]: string;
}> = {
  0: window.SignalContext.config.cdnUrl0,
  2: window.SignalContext.config.cdnUrl2,
  3: window.SignalContext.config.cdnUrl3,
};

// We store server alerts (returned on the WS upgrade response headers) so that the app
// can query them later, which is necessary if they arrive before app state is ready
let serverAlerts: Array<ServerAlert> = [];

let username: string | undefined;
let password: string | undefined;

let activeRegistration: ExplodePromiseResultType<void> | undefined;

const PARSE_RANGE_HEADER = /\/(\d+)$/;
const PARSE_GROUP_LOG_RANGE_HEADER =
  /^versions\s+(\d{1,10})-(\d{1,10})\/(\d{1,10})/;

const mightBeUnlinkedListeners = new Set<() => void>();
const remoteBuildExpirationListeners = new Set<RemoteBuildExpirationListener>();
const unlinkRequestedListeners = new Set<() => void>();
const manualConnectListeners = new Set<() => void>();

export function onMightBeUnlinked(listener: () => void): Unsubscribe {
  mightBeUnlinkedListeners.add(listener);
  return () => {
    mightBeUnlinkedListeners.delete(listener);
  };
}

export function onRemoteBuildExpiration(
  listener: RemoteBuildExpirationListener
): Unsubscribe {
  remoteBuildExpirationListeners.add(listener);
  return () => {
    remoteBuildExpirationListeners.delete(listener);
  };
}

function emitRemoteBuildExpiration(): void {
  for (const listener of remoteBuildExpirationListeners) {
    listener();
  }
}

export function onUnlinkRequested(listener: () => void): Unsubscribe {
  unlinkRequestedListeners.add(listener);
  return () => {
    unlinkRequestedListeners.delete(listener);
  };
}

export function requestUnlink(): void {
  for (const listener of unlinkRequestedListeners) {
    listener();
  }
}

export function onManualConnect(listener: () => void): Unsubscribe {
  manualConnectListeners.add(listener);
  return () => {
    manualConnectListeners.delete(listener);
  };
}

export function requestManualConnect(): void {
  for (const listener of manualConnectListeners) {
    listener();
  }
}

const socketManager = new SocketManager(libsignalNet);

export function onOnline(listener: OnlineListener): Unsubscribe {
  return socketManager.onOnline(listener);
}

export function onOffline(listener: OfflineListener): Unsubscribe {
  return socketManager.onOffline(listener);
}

export function onSocketStatusChange(
  listener: StatusChangeListener
): Unsubscribe {
  return socketManager.onStatusChange(listener);
}

export function onFirstEnvelope(listener: FirstEnvelopeListener): Unsubscribe {
  return socketManager.onFirstEnvelope(listener);
}

socketManager.onRemoteBuildExpiration(emitRemoteBuildExpiration);

socketManager.onAuthError(requestUnlink);

socketManager.onServerAlerts(alerts => {
  log.info(`onServerAlerts: number of alerts received: ${alerts.length}`);
  serverAlerts = alerts;
});

const cds = new CDSI(libsignalNet, {
  logger: log,
  proxyUrl,

  async getAuth() {
    return (await _ajax({
      host: 'chatService',
      call: 'directoryAuthV2',
      httpType: 'GET',
      responseType: 'json',
      // TODO DESKTOP-8719
      zodSchema: z.unknown(),
    })) as CDSAuthType;
  },
});

export async function connect({
  username: initialUsername,
  password: initialPassword,
  hasStoriesDisabled,
  hasBuildExpired,
}: WebAPIConnectOptionsType): Promise<void> {
  bindRemoteConfigToLibsignalNet(
    getLibsignalNet(),
    window.getVersion(),
    reconnect
  );

  username = initialUsername;
  password = initialPassword;

  if (hasBuildExpired) {
    drop(socketManager.onExpiration('build'));
  }

  await socketManager.onHasStoriesDisabledChange(hasStoriesDisabled);
  await socketManager.authenticate({ username, password });
}

const inflightRequests = new Set<InflightCallback>();
function registerInflightRequest(request: InflightCallback) {
  inflightRequests.add(request);
}
function unregisterInFlightRequest(request: InflightCallback) {
  inflightRequests.delete(request);
}
export function cancelInflightRequests(reason: JobCancelReason): void {
  const logId = `cancelInflightRequests/${reason}`;
  log.warn(`${logId}: Canceling ${inflightRequests.size} requests`);
  for (const request of inflightRequests) {
    try {
      request(reason);
    } catch (error: unknown) {
      log.error(`${logId}: Failed to cancel request: ${toLogFormat(error)}`);
    }
  }
  inflightRequests.clear();
  log.warn(`${logId}: Done`);
}

let fetchAgent: Agent | undefined;
const fetchForLinkPreviews: linkPreviewFetch.FetchFn = async (href, init) => {
  if (!fetchAgent) {
    if (proxyUrl) {
      fetchAgent = await createProxyAgent(proxyUrl);
    } else {
      fetchAgent = createHTTPSAgent({
        keepAlive: false,
        maxCachedSessions: 0,
      });
    }
  }
  return fetch(href, { ...init, agent: fetchAgent });
};

function _ajax(
  param: AjaxOptionsType<'bytes', never>
): Promise<Uint8Array<ArrayBuffer>>;
function _ajax(
  param: AjaxOptionsType<'byteswithdetails', never>
): Promise<BytesWithDetailsType>;
function _ajax<OutputShape>(
  param: AjaxOptionsType<'json', OutputShape>
): Promise<OutputShape>;
function _ajax<OutputShape>(
  param: AjaxOptionsType<'jsonwithdetails', OutputShape>
): Promise<JSONWithDetailsType<OutputShape>>;

async function _ajax<Type extends AjaxResponseType, OutputShape>(
  param: AjaxOptionsType<Type, OutputShape>
): Promise<unknown> {
  const continueDuringRegistration =
    param.host === 'chatService' &&
    (param.unauthenticated || param.isRegistration);
  if (activeRegistration && !continueDuringRegistration) {
    log.info('request blocked by active registration');
    const start = Date.now();
    await activeRegistration.promise;
    const duration = Date.now() - start;
    log.info(`request unblocked after ${duration}ms`);
  }

  if (!param.urlParameters) {
    // oxlint-disable-next-line no-param-reassign
    param.urlParameters = '';
  }

  let host: string;
  let path: string;
  switch (param.host) {
    case 'chatService':
      [host, path] = [chatServiceUrl, CHAT_CALLS[param.call]];
      break;
    case 'resources':
      [host, path] = [resourcesUrl, RESOURCE_CALLS[param.call]];
      break;
    case 'storageService':
      [host, path] = [storageUrl, STORAGE_CALLS[param.call]];
      break;
    default:
      throw missingCaseError(param);
  }
  const useWebSocketForEndpoint = param.host === 'chatService';

  // Account credentials are for the chat service only
  const defaultUsername = param.host === 'chatService' ? username : undefined;
  const defaultPassword = param.host === 'chatService' ? password : undefined;

  const outerParams: PromiseAjaxOptionsType<Type, OutputShape> = {
    socketManager: useWebSocketForEndpoint ? socketManager : undefined,
    basicAuth: 'basicAuth' in param ? param.basicAuth : undefined,
    certificateAuthority,
    chatServiceUrl,
    contentType: param.contentType || 'application/json; charset=utf-8',
    data:
      param.data ||
      (param.jsonData ? JSON.stringify(param.jsonData) : undefined),
    headers: param.headers,
    host,
    password: 'password' in param ? param.password : defaultPassword,
    path: path + param.urlParameters,
    proxyUrl,
    responseType: param.responseType ?? ('raw' as Type),
    timeout: param.timeout,
    type: param.httpType,
    user: 'username' in param ? param.username : defaultUsername,
    redactUrl: param.redactUrl,
    storageUrl,
    validateResponse: param.validateResponse,
    version,
    unauthenticated:
      'unauthenticated' in param ? param.unauthenticated : undefined,
    accessKey: 'accessKey' in param ? param.accessKey : undefined,
    groupSendToken:
      'groupSendToken' in param ? param.groupSendToken : undefined,
    abortSignal: param.abortSignal,
    zodSchema: param.zodSchema,
  };

  try {
    return await _outerAjax(null, outerParams);
  } catch (e) {
    if (!(e instanceof HTTPError)) {
      throw e;
    }
    const translatedError = translateError(e);
    if (translatedError) {
      throw translatedError;
    }
    throw e;
  }
}

function serializeSignedPreKey(
  preKey?: UploadSignedPreKeyType | UploadKyberPreKeyType
): SerializedSignedPreKeyType | undefined {
  if (preKey == null) {
    return undefined;
  }

  const { keyId, publicKey, signature } = preKey;

  return {
    keyId,
    publicKey: Bytes.toBase64(publicKey.serialize()),
    signature: Bytes.toBase64(signature),
  };
}

export async function whoami(): Promise<WhoamiResultType> {
  return _ajax({
    host: 'chatService',
    call: 'whoami',
    httpType: 'GET',
    responseType: 'json',
    zodSchema: whoamiResultZod,
  });
}

export async function sendChallengeResponse({
  token,
  captcha,
}: ChallengeType): Promise<boolean> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.answerChallenge({ token, captcha });
  });
}

export async function authenticate({
  username: newUsername,
  password: newPassword,
}: WebAPICredentials): Promise<void> {
  username = newUsername;
  password = newPassword;

  await socketManager.authenticate({ username, password });
}

export async function logout(): Promise<void> {
  username = '';
  password = '';

  await socketManager.logout();
}

export function getHasClockSkew(): boolean {
  return socketManager.getHasClockSkew();
}

export function getSocketStatus(): SocketStatuses {
  return socketManager.getStatus();
}

export function getServerAlerts(): Array<ServerAlert> {
  return serverAlerts;
}

export function checkSockets(): void {
  // Intentionally not awaiting
  void socketManager.check();
}

export function isOnline(): boolean | undefined {
  return socketManager.isOnline;
}

export async function onNavigatorOnline(): Promise<void> {
  await socketManager.onNavigatorOnline();
}

export async function onNavigatorOffline(): Promise<void> {
  await socketManager.onNavigatorOffline();
}

export async function onExpiration(
  reason: SocketExpirationReason
): Promise<void> {
  await socketManager.onExpiration(reason);
}

export async function reconnect(): Promise<void> {
  await socketManager.reconnect();
}

export function registerRequestHandler(handler: IRequestHandler): void {
  socketManager.registerRequestHandler(handler);
}

export function unregisterRequestHandler(handler: IRequestHandler): void {
  socketManager.unregisterRequestHandler(handler);
}

export function onHasStoriesDisabledChange(newValue: boolean): void {
  void socketManager.onHasStoriesDisabledChange(newValue);
}

export async function getConfig(
  configHash?: string
): Promise<RemoteConfigResponseType> {
  const { data, response } = await _ajax({
    host: 'chatService',
    call: 'configV2',
    httpType: 'GET',
    responseType: 'jsonwithdetails',
    zodSchema: z.union([
      remoteConfigResponseZod,
      // When a 304 is returned, the body of the response is empty.
      z.literal(''),
    ]),
    headers: {
      ...(configHash && { 'if-none-match': configHash }),
    },
  });

  const serverTimestamp = safeParseNumber(
    response.headers.get('x-signal-timestamp') || ''
  );

  if (serverTimestamp == null) {
    throw new Error('Missing required x-signal-timestamp header');
  }

  const newConfigHash = response.headers.get('etag');
  if (newConfigHash == null) {
    throw new Error('Missing required ETag header');
  }

  const partialResponse = { serverTimestamp, configHash: newConfigHash };

  if (response.status === 304) {
    return {
      config: 'unmodified',
      ...partialResponse,
    };
  }

  if (data === '') {
    throw new Error('Empty data returned for non-304');
  }

  const { config: newConfig } = data;

  const config = new Map(
    Object.entries(newConfig).filter(
      ([name, _value]) =>
        name.startsWith('desktop.') ||
        name.startsWith('global.') ||
        name.startsWith('cds.')
    )
  );

  return {
    config,
    ...partialResponse,
  };
}

export async function getSenderCertificate(
  omitE164?: boolean
): Promise<GetSenderCertificateResultType> {
  return (await _ajax({
    host: 'chatService',
    call: 'deliveryCert',
    httpType: 'GET',
    responseType: 'json',
    validateResponse: { certificate: 'string' },
    ...(omitE164 ? { urlParameters: '?includeE164=false' } : {}),
    // TODO DESKTOP-8719
    zodSchema: z.unknown(),
  })) as GetSenderCertificateResultType;
}

export async function getStorageCredentials(): Promise<StorageServiceCredentials> {
  return _ajax({
    host: 'chatService',
    call: 'storageToken',
    httpType: 'GET',
    responseType: 'json',
    zodSchema: StorageServiceCredentialsSchema,
  });
}

export async function getOnboardingStoryManifest(): Promise<{
  version: string;
  languages: Record<string, Array<string>>;
}> {
  const res = await _ajax({
    call: 'getOnboardingStoryManifest',
    host: 'resources',
    httpType: 'GET',
    responseType: 'json',
    // TODO DESKTOP-8719
    zodSchema: z.unknown(),
  });

  return res as {
    version: string;
    languages: Record<string, Array<string>>;
  };
}

export async function redeemReceipt({
  receiptCredentialPresentation,
  badgeVisibility,
}: RedeemReceiptOptionsType): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    await chat.redeemDonationReceipt({
      presentation: receiptCredentialPresentation,
      badgeVisibility,
    });
  });
}

// Megaphones have the same path format as release notes, but different response schema.
export async function getMegaphone({
  uuid,
  locale,
}: {
  uuid: string;
  locale: string;
}): Promise<MegaphoneResponseType> {
  return _ajax({
    call: 'releaseNotes',
    host: 'resources',
    httpType: 'GET',
    responseType: 'json',
    urlParameters: `/${uuid}/${locale}.json`,
    zodSchema: megaphoneSchema,
  });
}

export async function getReleaseNoteHash({
  uuid,
  locale,
}: {
  uuid: string;
  locale: string;
}): Promise<string | undefined> {
  const { response } = await _ajax({
    call: 'releaseNotes',
    host: 'resources',
    httpType: 'HEAD',
    urlParameters: `/${uuid}/${locale}.json`,
    responseType: 'byteswithdetails',
  });

  const etag = response.headers.get('etag');

  if (etag == null) {
    return undefined;
  }

  return etag;
}

export async function getReleaseNote({
  uuid,
  locale,
}: {
  uuid: string;
  locale: string;
}): Promise<ReleaseNoteResponseType> {
  return _ajax({
    call: 'releaseNotes',
    host: 'resources',
    httpType: 'GET',
    responseType: 'json',
    urlParameters: `/${uuid}/${locale}.json`,
    zodSchema: releaseNoteSchema,
  });
}

export async function getReleaseNotesManifest(): Promise<ReleaseNotesManifestResponseType> {
  return _ajax({
    call: 'releaseNotesManifest',
    host: 'resources',
    httpType: 'GET',
    responseType: 'json',
    zodSchema: releaseNotesManifestSchema,
  });
}

export async function getReleaseNotesManifestHash(): Promise<
  string | undefined
> {
  const { response } = await _ajax({
    call: 'releaseNotesManifest',
    host: 'resources',
    httpType: 'HEAD',
    responseType: 'byteswithdetails',
  });

  const etag = response.headers.get('etag');
  if (etag == null) {
    return undefined;
  }

  return etag;
}

export async function getReleaseNoteImageAttachment(
  path: string
): Promise<GetReleaseNoteImageAttachmentResultType> {
  const { origin: expectedOrigin } = new URL(resourcesUrl);
  const url = `${resourcesUrl}${path}`;
  const { origin } = new URL(url);
  strictAssert(origin === expectedOrigin, `Unexpected origin: ${origin}`);

  const { data: imageData, contentType } = await _outerAjax(url, {
    certificateAuthority,
    proxyUrl,
    responseType: 'byteswithdetails',
    timeout: 0,
    type: 'GET',
    version,
  });

  return {
    imageData,
    contentType,
  };
}

export async function getStorageManifest(
  options: StorageServiceCallOptionsType = {}
): Promise<Uint8Array<ArrayBuffer>> {
  const { credentials, greaterThanVersion } = options;

  const { data, response } = await _ajax({
    call: 'storageManifest',
    contentType: 'application/x-protobuf',
    host: 'storageService',
    httpType: 'GET',
    responseType: 'byteswithdetails',
    urlParameters: greaterThanVersion ? `/version/${greaterThanVersion}` : '',
    ...credentials,
  });

  if (response.status === 204) {
    throw makeHTTPError(
      'promiseAjax: error response',
      response.status,
      response.headers.raw(),
      data,
      new Error().stack
    );
  }

  return data;
}

export async function getStorageRecords(
  data: Uint8Array<ArrayBuffer>,
  options: StorageServiceCallOptionsType = {}
): Promise<Uint8Array<ArrayBuffer>> {
  const { credentials } = options;

  return _ajax({
    call: 'storageRead',
    contentType: 'application/x-protobuf',
    data,
    host: 'storageService',
    httpType: 'PUT',
    responseType: 'bytes',
    ...credentials,
  });
}

export async function modifyStorageRecords(
  data: Uint8Array<ArrayBuffer>,
  options: StorageServiceCallOptionsType = {}
): Promise<Uint8Array<ArrayBuffer>> {
  const { credentials } = options;

  return _ajax({
    call: 'storageModify',
    contentType: 'application/x-protobuf',
    data,
    host: 'storageService',
    httpType: 'PUT',
    // If we run into a conflict, the current manifest is returned -
    //   it will will be an Uint8Array at the response key on the Error
    responseType: 'bytes',
    ...credentials,
  });
}

const DEVICE_CAPABILITY_BY_KEY: Record<
  keyof CapabilitiesUploadType,
  DeviceCapability
> = {
  attachmentBackfill: 'attachmentBackfill',
  replyPrivately: 'replyPrivately',
  spqr: 'sparsePostQuantumRatchet',
  usernameChangeSyncMessage: 'usernameChangeSyncMessage',
  adminRemoveAndDelete: 'adminRemoveAndDelete',
  optionalPhoneNumber: 'optionalPhoneNumber',
  storage: 'storage',
};

function toDeviceCapabilities(
  capabilities: CapabilitiesUploadType
): Set<DeviceCapability> {
  const result = new Set<DeviceCapability>();
  for (const [keyStr, value] of Object.entries(DEVICE_CAPABILITY_BY_KEY)) {
    const key = keyStr as keyof CapabilitiesUploadType;
    if (capabilities[key]) {
      result.add(value);
    }
  }
  return result;
}

export async function registerCapabilities(
  capabilities: CapabilitiesUploadType
): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.setCapabilities({
      capabilities: toDeviceCapabilities(capabilities),
    });
  });
}

export async function postBatchIdentityCheck(
  elements: VerifyServiceIdRequestType
): Promise<VerifyServiceIdResponseType> {
  const result = await _ajax({
    host: 'chatService',
    data: JSON.stringify({ elements }),
    call: 'batchIdentityCheck',
    httpType: 'POST',
    unauthenticated: true,
    responseType: 'json',
    zodSchema: verifyServiceIdResponse,
  });

  // Guard against server returning keys for uuids that we did not request
  const submittedUuids = new Set(elements.map(el => el.uuid));

  const filtered = result.elements.filter(uuidAndKeyHash =>
    submittedUuids.has(uuidAndKeyHash.uuid)
  );

  if (filtered.length !== result.elements.length) {
    log.error(
      'postBatchIdentityCheck: server returned ' +
        `${result.elements.length - filtered.length} unrequested uuids`
    );
  }

  return { elements: filtered };
}

function getProfileUrl(
  serviceId: ServiceIdString,
  {
    profileKeyVersion,
    profileKeyCredentialRequest,
  }: ProfileFetchAuthRequestOptions | ProfileFetchUnauthRequestOptions
) {
  let profileUrl = `/${serviceId}`;
  if (profileKeyVersion != null) {
    profileUrl += `/${profileKeyVersion}`;
    if (profileKeyCredentialRequest != null) {
      profileUrl +=
        `/${profileKeyCredentialRequest}` +
        '?credentialType=expiringProfileKey';
    }
  } else {
    strictAssert(
      profileKeyCredentialRequest == null,
      'getProfileUrl called without version, but with request'
    );
  }

  return profileUrl;
}

export async function getProfile(
  serviceId: ServiceIdString,
  options: ProfileFetchAuthRequestOptions
): Promise<ProfileType> {
  const { profileKeyVersion, profileKeyCredentialRequest } = options;

  return (await _ajax({
    headers: getLocaleHeaders(),
    host: 'chatService',
    call: 'profile',
    httpType: 'GET',
    urlParameters: getProfileUrl(serviceId, options),
    responseType: 'json',
    redactUrl: _createRedactor(
      serviceId,
      profileKeyVersion,
      profileKeyCredentialRequest
    ),
    // TODO DESKTOP-8719
    zodSchema: z.unknown(),
  })) as ProfileType;
}

const getProvisioningCodeResponseSchema = z.object({
  verificationCode: z.string(),
  tokenIdentifier: z.string(),
});
type GetProvisioningCodeResponse = z.infer<
  typeof getProvisioningCodeResponseSchema
>;

export async function getProvisioningCode(
  abortSignal: AbortSignal
): Promise<GetProvisioningCodeResponse> {
  return _ajax({
    abortSignal,
    headers: getLocaleHeaders(),
    host: 'chatService',
    call: 'provisioningCode',
    httpType: 'GET',
    responseType: 'json',
    zodSchema: getProvisioningCodeResponseSchema,
  });
}

export async function sendProvisioningMessage({
  abortSignal,
  address,
  protoInBase64,
}: {
  abortSignal: AbortSignal;
  address: string;
  protoInBase64: string;
}): Promise<void> {
  const encodedAddress = encodeURIComponent(address);

  await _ajax({
    abortSignal,
    headers: getLocaleHeaders(),
    host: 'chatService',
    call: 'provisioningMessage',
    httpType: 'PUT',
    jsonData: { body: protoInBase64 },
    urlParameters: `/${encodedAddress}`,
    responseType: 'bytes',
    redactUrl: _createRedactor(encodedAddress),
  });
}

const serverDeviceSchema = z.object({
  id: z.number(),
  name: z.string(),
  lastSeen: z.number(),
  registrationId: z.number(),
  createdAtCiphertext: z.string(),
});
export type ServerDevice = z.infer<typeof serverDeviceSchema>;

const waitForLinkedDeviceResultSchema = serverDeviceSchema.or(z.literal(''));
type WaitForLinkedDeviceResult =
  | {
      type: 'notDone';
    }
  | {
      type: 'done';
      device: ServerDevice;
    };

export async function waitForLinkedDevice({
  abortSignal,
  timeoutSeconds,
  tokenIdentifier,
}: {
  abortSignal: AbortSignal;
  timeoutSeconds: number;
  tokenIdentifier: string;
}): Promise<WaitForLinkedDeviceResult> {
  const ourTimeout = timeoutSeconds * 1000 + SECOND;
  const escapedToken = encodeURIComponent(tokenIdentifier);

  const result = await _ajax({
    abortSignal,
    headers: getLocaleHeaders(),
    host: 'chatService',
    call: 'waitForLinkedDevice',
    httpType: 'GET',
    urlParameters: `/${escapedToken}?timeout=${timeoutSeconds}`,
    responseType: 'jsonwithdetails',
    redactUrl: _createRedactor(escapedToken),
    timeout: ourTimeout,
    zodSchema: waitForLinkedDeviceResultSchema,
  });

  if (result.response.status === 204) {
    return {
      type: 'notDone',
    };
  }

  if (result.response.status === 200) {
    if (!result.data) {
      throw new Error(`waitForLinkedDevice: got 200, but no result data`);
    }

    return {
      type: 'done',
      device: result.data,
    };
  }

  throw new Error(`waitForLinkedDevice: got status ${result.response.status}`);
}

export type SendTransferPayload = {
  destinationDeviceId: number;
  destinationDeviceRegistrationId: number;
  transferArchive:
    | {
        cdn: number;
        key: string;
      }
    | { error: 'RELINK_REQUESTED' | 'CONTINUE_WITHOUT_UPLOAD' };
};

export async function sendTransferArchive(
  jsonData: SendTransferPayload,
  abortSignal: AbortSignal
): Promise<void> {
  await _ajax({
    abortSignal,
    host: 'chatService',
    call: 'transferArchive',
    httpType: 'PUT',
    responseType: 'bytes',
    jsonData,
  });
}

export async function getTransferArchive({
  timeout = HOUR,
  abortSignal,
}: GetTransferArchiveOptionsType): Promise<TransferArchiveType> {
  const timeoutTime = Date.now() + timeout;

  let remainingTime: number;
  do {
    remainingTime = Math.max(timeoutTime - Date.now(), 0);

    const requestTimeoutInSecs = Math.round(
      Math.min(remainingTime, 5 * MINUTE) / SECOND
    );

    const urlParameters = timeout
      ? `?timeout=${encodeURIComponent(requestTimeoutInSecs)}`
      : undefined;

    // oxlint-disable-next-line no-await-in-loop
    const { data, response } = await _ajax({
      host: 'chatService',
      call: 'transferArchive',
      httpType: 'GET',
      responseType: 'jsonwithdetails',
      urlParameters,
      // Add a bit of leeway to let server respond properly
      timeout: (requestTimeoutInSecs + 15) * SECOND,
      abortSignal,
      // We may also get a 204 with no content, indicating we should try again
      zodSchema: TransferArchiveSchema.or(z.literal('')),
    });

    if (response.status === 200) {
      strictAssert(data !== '', '200 must have data');
      return data;
    }

    strictAssert(
      response.status === 204,
      'Invalid transfer archive status code'
    );

    if (abortSignal?.aborted) {
      break;
    }

    // Timed out, see if we can retry
  } while (!timeout || remainingTime != null);

  throw new Error('Timed out');
}

export async function getAccountForUsername({
  hash,
}: GetAccountForUsernameOptionsType): Promise<GetAccountForUsernameResultType> {
  const aci = await _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    return chat.lookUpUsernameHash({ hash });
  });

  return aci ? fromAciObject(aci) : null;
}

export async function keyTransparencyCheck(
  request: KTRequest,
  abortSignal?: AbortSignal
): Promise<void> {
  return _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    if (abortSignal?.aborted) {
      throw new Error('Aborted');
    }
    const kt = chat.keyTransparencyClient();
    const store = new KeyTransparencyStore(signalProtocolStore);
    return kt.check(request, store, { abortSignal });
  });
}

export async function putProfile(
  jsonData: ProfileRequestDataType
): Promise<UploadAvatarHeadersOrOtherType> {
  return _ajax({
    host: 'chatService',
    call: 'profile',
    httpType: 'PUT',
    responseType: 'json',
    jsonData,
    zodSchema: uploadAvatarOrOther,
  });
}

export async function getProfileUnauth(
  serviceId: ServiceIdString,
  options: ProfileFetchUnauthRequestOptions
): Promise<ProfileType> {
  const {
    accessKey,
    groupSendToken,
    profileKeyVersion,
    profileKeyCredentialRequest,
  } = options;

  if (profileKeyVersion != null || profileKeyCredentialRequest != null) {
    // Without an up-to-date profile key, we won't be able to read the
    // profile anyways so there's no point in falling back to endorsements.
    strictAssert(
      groupSendToken == null,
      'Should not use endorsements for fetching a versioned profile'
    );
  }

  return (await _ajax({
    headers: getLocaleHeaders(),
    host: 'chatService',
    call: 'profile',
    httpType: 'GET',
    urlParameters: getProfileUrl(serviceId, options),
    responseType: 'json',
    unauthenticated: true,
    accessKey: accessKey ?? undefined,
    groupSendToken: groupSendToken ?? undefined,
    redactUrl: _createRedactor(
      serviceId,
      profileKeyVersion,
      profileKeyCredentialRequest
    ),
    // TODO DESKTOP-8719
    zodSchema: z.unknown(),
  })) as ProfileType;
}

export async function getBadgeImageFile(
  imageFileUrl: string
): Promise<Uint8Array<ArrayBuffer>> {
  strictAssert(
    isBadgeImageFileUrlValid(imageFileUrl, updatesUrl),
    'getBadgeImageFile got an invalid URL. Was bad data saved?'
  );

  return _outerAjax(imageFileUrl, {
    certificateAuthority,
    contentType: 'application/octet-stream',
    proxyUrl,
    responseType: 'bytes',
    timeout: 0,
    type: 'GET',
    redactUrl: (href: string) => {
      const parsedUrl = maybeParseUrl(href);
      if (!parsedUrl) {
        return href;
      }
      const { pathname } = parsedUrl;
      const pattern = RegExp(escapeRegExp(pathname), 'g');
      return href.replace(pattern, `[REDACTED]${pathname.slice(-3)}`);
    },
    version,
  });
}

export async function downloadOnboardingStories(
  manifestVersion: string,
  imageFiles: Array<string>
): Promise<Array<Uint8Array<ArrayBuffer>>> {
  return Promise.all(
    imageFiles.map(fileName =>
      _outerAjax(
        `${resourcesUrl}/static/desktop/stories/onboarding/${manifestVersion}/${fileName}.jpg`,
        {
          certificateAuthority,
          contentType: 'application/octet-stream',
          proxyUrl,
          responseType: 'bytes',
          timeout: 0,
          type: 'GET',
          version,
        }
      )
    )
  );
}

export async function getSubscriptionConfiguration(): Promise<SubscriptionConfigurationResultType> {
  return _ajax({
    headers: getLocaleHeaders(),
    host: 'chatService',
    call: 'subscriptionConfiguration',
    httpType: 'GET',
    responseType: 'json',
    zodSchema: subscriptionConfigurationResultZod,
  });
}

export async function getAvatar(
  storedAvatar: string
): Promise<Uint8Array<ArrayBuffer>> {
  const url = getProfileAvatarUrl(storedAvatar);
  const isOnKnownCdn = getAvatarCdnUrlPrefixes().some(prefix => {
    return url.startsWith(prefix);
  });
  strictAssert(isOnKnownCdn, 'getAvatar: avatar is not on a known CDN');

  // Using _outerAJAX, since it's not hardcoded to the Signal Server. Unlike our
  //   attachment CDN, it uses our self-signed certificate, so we pass it in.
  return _outerAjax(url, {
    certificateAuthority,
    contentType: 'application/octet-stream',
    proxyUrl,
    responseType: 'bytes',
    timeout: 90 * SECOND,
    type: 'GET',
    redactUrl: (href: string) => {
      const pattern = RegExp(escapeRegExp(storedAvatar), 'g');
      return href.replace(pattern, `[REDACTED]${storedAvatar.slice(-3)}`);
    },
    version,
  });
}

export async function deleteUsername(abortSignal?: AbortSignal): Promise<void> {
  await _retry(
    async () => {
      const chat = await socketManager.getAuthenticatedApi();
      return chat.deleteUsernameHash({ abortSignal });
    },
    { abortSignal }
  );
}

export async function reserveUsername({
  hashes,
  abortSignal,
}: {
  hashes: Array<Uint8Array<ArrayBuffer>>;
  abortSignal?: AbortSignal;
}): Promise<{
  usernameHash: Uint8Array<ArrayBuffer>;
}> {
  const usernameHash = await _retry(
    async () => {
      const chat = await socketManager.getAuthenticatedApi();
      return chat.reserveUsernameHash(
        { usernameHashes: hashes },
        { abortSignal }
      );
    },
    { abortSignal }
  );

  return { usernameHash };
}
export async function confirmUsername({
  username: newUsername,
  encryptedUsername,
  abortSignal,
}: ConfirmUsernameOptionsType): Promise<ConfirmUsernameResultType> {
  const usernameLinkHandle = await _retry(
    async () => {
      const chat = await socketManager.getAuthenticatedApi();
      return chat.confirmUsername(
        { username: newUsername, usernameCiphertext: encryptedUsername },
        { abortSignal }
      );
    },
    { abortSignal }
  );

  return { usernameLinkHandle };
}

export async function replaceUsernameLink({
  encryptedUsername,
  keepLinkHandle,
}: {
  encryptedUsername: Uint8Array<ArrayBuffer>;
  keepLinkHandle: boolean;
}): Promise<{
  usernameLinkHandle: string;
}> {
  const usernameLinkHandle = await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.setUsernameLink({
      usernameCiphertext: encryptedUsername,
      keepLinkHandle,
    });
  });

  return { usernameLinkHandle };
}

export async function resolveUsernameLink({
  entropy,
  uuid,
}: ResolveUsernameByLinkOptionsType): Promise<ResolveUsernameLinkResultType> {
  return _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    return chat.lookUpUsernameLink({ uuid, entropy });
  });
}

export async function reportMessage({
  senderAci,
  serverGuid,
  token,
}: ReportMessageOptionsType): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.reportMessage({
      source: Aci.parseFromServiceIdString(senderAci),
      messageGuid: serverGuid,
      reportSpamToken: token != null ? Bytes.fromBase64(token) : null,
    });
  });
}

export async function createVerificationSession(
  phoneNumber: string
): Promise<RequestVerificationResultType> {
  // Create a new blank session using just a E164
  const session = await libsignalNet.createRegistrationSession({
    e164: phoneNumber,
  });

  // Verify that captcha is expected
  if (!session.sessionState.requestedInformation.has('captcha')) {
    throw new Error('createVerificationSession: Expected captcha requirement');
  }

  if (session.sessionState.allowedToRequestCode) {
    log.warn(
      'createVerificationSession: allowedToRequestCode was unexpectedly true!'
    );
  }

  return { sessionId: session.sessionId };
}

export async function submitCaptchaForVerificationSession(options: {
  phoneNumber: string;
  verificationSessionId: string;
  captchaToken: string;
}): Promise<void> {
  const session = await libsignalNet.resumeRegistrationSession({
    e164: options.phoneNumber,
    sessionId: options.verificationSessionId,
  });

  await session.submitCaptcha(options.captchaToken);

  // Verify that captcha was accepted
  if (!session.sessionState.allowedToRequestCode) {
    throw new SessionNotAllowedToRequestCodeError(
      'submitCaptchaForVerificationSession: Not allowed to send code'
    );
  }
}

export async function requestCodeForVerificationSession(options: {
  phoneNumber: string;
  verificationSessionId: string;
  transport: VerificationTransport;
  languages: Array<string>;
}): Promise<RawTimings> {
  const session = await libsignalNet.resumeRegistrationSession({
    e164: options.phoneNumber,
    sessionId: options.verificationSessionId,
  });

  if (!session.sessionState.allowedToRequestCode) {
    throw new SessionNotAllowedToRequestCodeError(
      'requestCodeForVerificationSession: Not allowed to send code'
    );
  }

  // Request an SMS or Voice confirmation
  await session.requestVerification({
    transport:
      options.transport === VerificationTransport.SMS ? 'sms' : 'voice',
    client: 'desktop',
    languages: options.languages,
  });

  return {
    nextSmsSecs: session.sessionState.nextSmsSecs,
    nextCallSecs: session.sessionState.nextCallSecs,
    nextVerificationAttemptSecs:
      session.sessionState.nextVerificationAttemptSecs,
  };
}

export async function submitCodeForVerificationSession(options: {
  phoneNumber: string;
  verificationSessionId: string;
  code: string;
}): Promise<void> {
  const session = await libsignalNet.resumeRegistrationSession({
    e164: options.phoneNumber,
    sessionId: options.verificationSessionId,
  });

  const success = await session.verifySession(options.code);
  if (!success) {
    throw new SessionNotVerifiedError(
      'submitCodeForVerificationSession: verifySession returned false!'
    );
  }

  // Verify that the code worked to make the session ready for account creation
  if (!session.sessionState.verified) {
    throw new SessionNotVerifiedError(
      'submitCodeForVerificationSession: Not verified after providing code!'
    );
  }
}

export async function checkAccountExistence(
  serviceId: ServiceIdString
): Promise<boolean> {
  return _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    return chat.accountExists({
      account: ServiceId.parseFromServiceIdString(serviceId),
    });
  });
}

export async function getProfileKeyCredential(
  requestContext: ProfileKeyCredentialRequestContext,
  serverParams: ServerPublicParams
): Promise<ExpiringProfileKeyCredential> {
  return _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    return chat.getProfileKeyCredential({ requestContext, serverParams });
  });
}

type GetProfileV2Options = Readonly<{
  aci: AciString;
  profileKey: ProfileKey;
  auth: UnauthProfileAuthorization | null;
}>;

type GetProfileV2IfChangedOptions = GetProfileV2Options &
  Readonly<{ etag: ProfileEtag | null }>;

/** `unchanged` when the server accepted the etag */
export type ProfileV2Result =
  | Readonly<{ type: 'unchanged' }>
  | Readonly<{ type: 'fetched'; profile: FetchedProfile }>;

export async function getProfileV2IfChanged({
  aci,
  profileKey,
  auth,
  etag,
}: GetProfileV2IfChangedOptions): Promise<ProfileV2Result> {
  const profile = await _retry(async () => {
    const request = {
      aci: Aci.parseFromServiceIdString(aci),
      profileKey,
      etag,
      avatarCdnUrlValidationConfig: getAvatarCdnUrlValidationConfig(),
    };
    if (auth != null) {
      const chat = await socketManager.getUnauthenticatedApi();
      return chat.getProfile({ ...request, auth });
    }
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getProfile(request);
  });
  if (profile == null) {
    return { type: 'unchanged' };
  }
  return { type: 'fetched', profile };
}

export async function getProfileV2(
  options: GetProfileV2Options
): Promise<FetchedProfile> {
  const result = await getProfileV2IfChanged({ ...options, etag: null });
  strictAssert(
    result.type === 'fetched',
    'getProfileV2: unchanged without an etag'
  );
  return result.profile;
}

type SetProfileV2Options = Readonly<{
  aci: AciString;
  profileKey: ProfileKey;
  profile: LibsignalProfile;
  expectedCurrentDataHash: ProfileDataHash | null;
  expectedCurrentProfileKeyVersion: ProfileKeyVersion | null;
}>;

export async function setProfileV2(
  options: SetProfileV2Options
): Promise<ProfileDataHash> {
  const chat = await socketManager.getAuthenticatedApi();
  return chat.setProfile({
    aci: Aci.parseFromServiceIdString(options.aci),
    profileKey: options.profileKey,
    profile: options.profile,
    expectedCurrentDataHash: options.expectedCurrentDataHash,
    expectedCurrentProfileKeyVersion: options.expectedCurrentProfileKeyVersion,
    avatarCdnUrlValidationConfig: getAvatarCdnUrlValidationConfig(),
  });
}

/**
 * Gets a CDN0 form for our avatar under `profileKey`'s version. The server
 * deletes that version's current avatar as soon as it hands out the form.
 */
export async function getAvatarUploadFormLegacy(
  aci: AciString,
  profileKey: ProfileKey
): Promise<UploadAvatarHeadersType> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getAvatarUploadFormLegacy({
      aci: Aci.parseFromServiceIdString(aci),
      profileKey,
    });
  });
}

export async function getBadgeConfiguration(
  etag: Uint8Array<ArrayBuffer> | null
): Promise<TaggedBadges | null> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getBadges({ etag });
  });
}

export async function getAccountEntitlements(): Promise<AccountEntitlements> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getAccountEntitlements({});
  });
}

export async function getAccountCapabilities(): Promise<
  ReadonlySet<DeviceCapability>
> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getAccountCapabilities({});
  });
}

export type PublicCapabilitiesAuth =
  | Readonly<{ accessKey: Uint8Array<ArrayBuffer> }>
  | GroupSendFullToken
  | 'unrestricted';

export async function getPublicCapabilities(
  aci: AciString,
  auth: PublicCapabilitiesAuth
): Promise<ReadonlySet<DeviceCapability>> {
  return _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    return chat.getCapabilities({
      aci: Aci.parseFromServiceIdString(aci),
      auth,
    });
  });
}

export function startRegistration(): unknown {
  strictAssert(
    activeRegistration === undefined,
    'Registration already in progress'
  );

  activeRegistration = explodePromise<void>();
  log.info('starting registration');

  return activeRegistration;
}

export function finishRegistration(registration: unknown): void {
  strictAssert(activeRegistration !== undefined, 'No active registration');
  strictAssert(
    activeRegistration === registration,
    'Invalid registration baton'
  );

  log.info('finishing registration');
  const current = activeRegistration;
  activeRegistration = undefined;
  current.resolve();
}

async function _withNewCredentials<
  Result extends { uuid: AciString; deviceId?: number },
>(
  { username: newUsername, password: newPassword }: WebAPICredentials,
  callback: () => Promise<Result>
): Promise<Result> {
  // Reset old websocket credentials and disconnect.
  // AccountManager is our only caller and it will trigger
  // `registration_done` which will update credentials.
  await logout();

  // Update REST credentials, though. We need them for the call below
  username = newUsername;
  password = newPassword;

  const result = await callback();

  // FIXME
  // oxlint-disable-next-line typescript/no-useless-default-assignment
  const { uuid: aci = newUsername, deviceId = 1 } = result;

  // Set final REST credentials to let `registerKeys` succeed.
  username = `${aci}.${deviceId}`;
  password = newPassword;

  return result;
}

export async function createAccount({
  sessionId,
  registrationId,
  accessKey,
  aciPublicKey,
  aciSignedPreKey,
  newPassword,
  aciPqLastResortPreKey,
  registrationLockToken,
  recoveryPassword,
  phoneNumberDiscoverability,

  number,
  pniRegistrationId,
  pniPublicKey,
  pniSignedPreKey,
  pniPqLastResortPreKey,
}: CreateAccountOptionsType): Promise<RegisterAccountResponse> {
  const session = await libsignalNet.resumeRegistrationSession({
    sessionId,
    e164: number,
  });

  if (!session.sessionState.verified) {
    throw new SessionNotVerifiedError(
      'createAccount: Session is not verified - was code previously provided?'
    );
  }

  const capabilities: CapabilitiesUploadType = getCapabilities({
    optionalPhoneNumber: number == null,
    hasPin: false,
  });

  const accountAttributes = new AccountAttributes({
    aciRegistrationId: registrationId,
    pniRegistrationId,
    capabilities: new Set(
      Object.entries(capabilities).flatMap(([k, v]) => (v ? [k] : []))
    ),
    unidentifiedAccessKey: accessKey,
    unrestrictedUnidentifiedAccess: false,
    recoveryPassword,
    registrationLock: registrationLockToken ?? null,
    discoverableByPhoneNumber:
      phoneNumberDiscoverability === PhoneNumberDiscoverability.Discoverable,
  });

  // Massages UploadSignedPreKey into SignedPublicPreKey and likewise for Kyber.
  function asSignedKey<K>(key: {
    keyId: number;
    publicKey: K;
    signature: Uint8Array<ArrayBuffer>;
  }): {
    id: () => number;
    publicKey: () => K;
    signature: () => Uint8Array<ArrayBuffer>;
  } {
    return {
      id: () => key.keyId,
      signature: () => key.signature,
      publicKey: () => key.publicKey,
    };
  }

  const response: RegisterAccountResponse = await session.registerAccount({
    accountPassword: newPassword,
    accountAttributes,
    skipDeviceTransfer: true,
    aciPublicKey,
    pniPublicKey,
    aciSignedPreKey: asSignedKey(aciSignedPreKey),
    aciPqLastResortPreKey: asSignedKey(aciPqLastResortPreKey),
    pniSignedPreKey: asSignedKey(pniSignedPreKey),
    pniPqLastResortPreKey: asSignedKey(pniPqLastResortPreKey),
  });

  return response;
}

export async function linkDevice(
  options: LinkDeviceOptionsType
): Promise<LinkDeviceResultType> {
  const {
    verificationCode,
    encryptedDeviceName,
    newPassword,
    registrationId,
    aciSignedPreKey,
    aciPqLastResortPreKey,
  } = options;

  const capabilities: CapabilitiesUploadType = getCapabilities({
    optionalPhoneNumber: !options.hasE164,
    hasPin: false,
  });

  const jsonData = {
    verificationCode,
    accountAttributes: {
      fetchesMessages: true,
      name: encryptedDeviceName,
      registrationId,
      pniRegistrationId: options.hasE164
        ? options.pniRegistrationId
        : undefined,
      capabilities,
    },
    aciSignedPreKey: serializeSignedPreKey(aciSignedPreKey),
    aciPqLastResortPreKey: serializeSignedPreKey(aciPqLastResortPreKey),
    pniSignedPreKey: options.hasE164
      ? serializeSignedPreKey(options.pniSignedPreKey)
      : undefined,
    pniPqLastResortPreKey: options.hasE164
      ? serializeSignedPreKey(options.pniPqLastResortPreKey)
      : undefined,
  };
  return _withNewCredentials(
    {
      username: options.aci,
      password: newPassword,
    },
    async () => {
      const response = await _ajax({
        host: 'chatService',
        isRegistration: true,
        call: 'linkDevice',
        httpType: 'PUT',
        responseType: 'json',
        jsonData,
        zodSchema: linkDeviceResultZod,
      });

      return response;
    }
  );
}

export type AccountAttributesJSON = {
  // Per-device
  fetchesMessages: boolean;
  capabilities: Record<string, boolean>;
  name: string | null;
  // Per-account
  registrationId: number;
  pniRegistrationId: number | null;
  registrationLock: string | null;
  unidentifiedAccessKey: string;
  unrestrictedUnidentifiedAccess: boolean;
  discoverableByPhoneNumber: boolean;
  recoveryPassword: string | null;
};

export async function updateAccountAttributes(
  attributes: AccountAttributesJSON
): Promise<void> {
  await _ajax({
    host: 'chatService',
    call: 'accountAttributes',
    httpType: 'PUT',
    jsonData: attributes,
  });
}

export async function unlink(deviceId: number): Promise<void> {
  if (!username) {
    return;
  }

  const [, deviceIdString] = username.split('.');
  const ourDeviceId = parseIntOrThrow(
    deviceIdString,
    'unlink: invalid deviceId'
  );
  if (
    deviceId !== ourDeviceId &&
    !window.ConversationController.areWePrimaryDevice()
  ) {
    throw new Error(
      `unlink: We are not primary, but attempting to remove device ${deviceId}`
    );
  } else if (deviceId === 1) {
    throw new Error(`unlink: Cannot remove deviceId = 1`);
  }

  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.removeDevice({ deviceId });
  });
}

export async function setupRegistrationLock(svrKey: SvrKey): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.setRegistrationLock({ svrKey });
  });
}

export async function disableRegistrationLock(): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.clearRegistrationLock();
  });
}

export async function getDevices(): Promise<ReadonlyArray<LinkedDevice>> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getDevices();
  });
}

export async function updateDeviceName({
  deviceId,
  encryptedName,
}: {
  deviceId: number;
  encryptedName: Uint8Array<ArrayBuffer>;
}): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    await chat.setDeviceName({ deviceId, encryptedName });
  });
}

export async function getIceServers(): Promise<GetIceServersResultType> {
  return (await _ajax({
    host: 'chatService',
    call: 'getIceServers',
    httpType: 'GET',
    responseType: 'json',
    // TODO DESKTOP-8719
    zodSchema: z.unknown(),
  })) as GetIceServersResultType;
}

function toLibsignalServiceIdKind(kind: ServiceIdKind): LibSignalServiceIdKind {
  if (kind === ServiceIdKind.ACI) {
    return LibSignalServiceIdKind.Aci;
  }
  if (kind === ServiceIdKind.PNI) {
    return LibSignalServiceIdKind.Pni;
  }
  throw new Error(`Unsupported ServiceIdKind: ${kind}`);
}

export async function registerKeys(
  { preKeys, pqPreKeys, pqLastResortPreKey, signedPreKey }: UploadKeysType,
  serviceIdKind: ServiceIdKind
): Promise<void> {
  if (
    !preKeys?.length &&
    !pqPreKeys?.length &&
    pqLastResortPreKey == null &&
    signedPreKey == null
  ) {
    throw new Error(
      'registerKeys: None of the four potential key types were provided!'
    );
  }
  if (preKeys != null && preKeys.length === 0) {
    throw new Error('registerKeys: Attempting to upload zero preKeys!');
  }
  if (pqPreKeys != null && pqPreKeys.length === 0) {
    throw new Error('registerKeys: Attempting to upload zero pqPreKeys!');
  }

  const identity = toLibsignalServiceIdKind(serviceIdKind);

  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    const uploads: Array<Promise<void>> = [];
    if (signedPreKey != null) {
      uploads.push(chat.setSignedEcPreKey({ identity, preKey: signedPreKey }));
    }
    if (pqLastResortPreKey != null) {
      uploads.push(
        chat.setLastResortKemPreKey({ identity, preKey: pqLastResortPreKey })
      );
    }
    if (preKeys != null) {
      uploads.push(chat.setOneTimeEcPreKeys({ identity, preKeys }));
    }
    if (pqPreKeys != null) {
      uploads.push(chat.setOneTimeKemPreKeys({ identity, preKeys: pqPreKeys }));
    }
    await Promise.all(uploads);
  });
}

export async function getMessageBackupInfo({
  auth,
}: {
  auth: BackupAuth;
}): Promise<GetMessageBackupInfoResponseType> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    const { cdn, backupDir, backupName } =
      await unauthChat.getMessageBackupInfo({ auth });

    return { cdn, backupDir, backupName };
  });
}

export async function getMediaBackupInfo({
  auth,
}: {
  auth: BackupAuth;
}): Promise<GetMediaBackupInfoResponseType> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    const { backupDir, mediaDir, usedSpace } =
      await unauthChat.getMediaBackupInfo({ auth });

    return { backupDir, mediaDir, usedSpace: Number(usedSpace) };
  });
}

export async function getBackupStream({
  headers,
  cdn,
  backupDir,
  backupName,
  downloadOffset,
  onProgress,
  abortSignal,
}: GetBackupStreamOptionsType): Promise<Readable> {
  return _getAttachment({
    cdnPath: `/backups/${encodeURIComponent(backupDir)}/${encodeURIComponent(backupName)}`,
    cdnNumber: cdn,
    redactor: _createRedactor(backupDir, backupName),
    headers,
    options: {
      downloadOffset,
      onProgress,
      abortSignal,
    },
  });
}
export async function getBackupFileHeaders({
  headers,
  cdn,
  backupDir,
  backupName,
}: Pick<
  GetBackupStreamOptionsType,
  'headers' | 'cdn' | 'backupDir' | 'backupName'
>): Promise<BackupFileHeadersType> {
  const result = await _getAttachmentHeaders({
    cdnPath: `/backups/${encodeURIComponent(backupDir)}/${encodeURIComponent(backupName)}`,
    cdnNumber: cdn,
    redactor: _createRedactor(backupDir, backupName),
    headers,
  });
  const responseHeaders = Object.fromEntries(result.entries());

  return parseUnknown(backupFileHeadersSchema, responseHeaders as unknown);
}

export async function getEphemeralBackupStream({
  cdn,
  key,
  downloadOffset,
  onProgress,
  abortSignal,
}: GetEphemeralBackupStreamOptionsType): Promise<Readable> {
  return _getAttachment({
    cdnNumber: cdn,
    cdnPath: `/attachments/${encodeURIComponent(key)}`,
    redactor: _createRedactor(encodeURIComponent(key)),
    options: {
      downloadOffset,
      onProgress,
      abortSignal,
    },
  });
}

export async function getBackupMediaUploadForm({
  auth,
  uploadSize,
}: {
  auth: BackupAuth;
  uploadSize: number;
}): Promise<AttachmentUploadFormType> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    const { cdn, key, headers, signedUploadUrl } =
      await unauthChat.getMediaUploadForm({
        auth,
        uploadSize,
      });

    return {
      cdn,
      key,
      headers: Object.fromEntries(headers.entries()),
      signedUploadLocation: signedUploadUrl.toString(),
    };
  });
}

export function createFetchForAttachmentUpload({
  signedUploadLocation,
  headers: uploadHeaders,
  cdn,
}: AttachmentUploadFormType): FetchFunctionType {
  strictAssert(cdn === 3, 'Fetch can only be created for CDN 3');
  const { origin: expectedOrigin } = new URL(signedUploadLocation);

  return async (
    endpoint: string | URL,
    init: RequestInit
  ): Promise<Response> => {
    const { origin } = new URL(endpoint);
    strictAssert(origin === expectedOrigin, `Unexpected origin: ${origin}`);

    const fetchOptions = await getFetchOptions({
      // Will be overriden
      type: 'GET',

      certificateAuthority,
      proxyUrl,
      timeout: 0,
      version,

      headers: uploadHeaders,
    });

    return fetch(endpoint, {
      ...fetchOptions,
      ...init,
      headers: {
        ...fetchOptions.headers,
        // FIXME
        // oxlint-disable-next-line typescript/no-misused-spread
        ...init.headers,
      },
    });
  };
}

export async function getBackupUploadForm({
  auth,
  uploadSize,
}: {
  auth: BackupAuth;
  uploadSize: number;
}): Promise<AttachmentUploadFormType> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    const { cdn, key, headers, signedUploadUrl } =
      await unauthChat.getUploadForm({
        auth,
        uploadSize,
      });

    return {
      cdn,
      key,
      headers: Object.fromEntries(headers.entries()),
      signedUploadLocation: signedUploadUrl.toString(),
    };
  });
}

export async function refreshBackup({
  auth,
}: {
  auth: BackupAuth;
}): Promise<void> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    return unauthChat.refreshBackup({ auth });
  });
}

export async function getBackupCredentials({
  startDayInMs,
  endDayInMs,
}: GetBackupCredentialsOptionsType): Promise<GetBackupCredentialsResponseType> {
  const startDayInSeconds = startDayInMs / SECOND;
  const endDayInSeconds = endDayInMs / SECOND;
  return _ajax({
    host: 'chatService',
    call: 'getBackupCredentials',
    httpType: 'GET',
    urlParameters:
      `?redemptionStartSeconds=${startDayInSeconds}&` +
      `redemptionEndSeconds=${endDayInSeconds}`,
    responseType: 'json',
    zodSchema: getBackupCredentialsResponseSchema,
  });
}

export async function getBackupCDNCredentials({
  auth,
  cdnNumber,
}: {
  auth: BackupAuth;
  cdnNumber: number;
}): Promise<GetBackupCDNCredentialsResponseType> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    const { headers: headersMap } = await unauthChat.getBackupCdnCredentials({
      auth,
      cdn: cdnNumber,
    });
    return { headers: Object.fromEntries(headersMap) };
  });
}

export async function setBackupId({
  messagesBackupAuthCredentialRequest,
  mediaBackupAuthCredentialRequest,
}: SetBackupIdOptionsType): Promise<void> {
  await _ajax({
    host: 'chatService',
    call: 'setBackupId',
    httpType: 'PUT',
    jsonData: {
      messagesBackupAuthCredentialRequest: Bytes.toBase64(
        messagesBackupAuthCredentialRequest
      ),
      mediaBackupAuthCredentialRequest: Bytes.toBase64(
        mediaBackupAuthCredentialRequest
      ),
    },
  });
}

export async function setBackupSignatureKey({
  auth,
}: {
  auth: BackupAuth;
}): Promise<void> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    return unauthChat.setBackupPublicKey({ auth });
  });
}

export async function copyBackupMedia({
  auth,
  items,
}: CopyBackupMediaOptionsType): Promise<Array<CopyBackupMediaOutcome>> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();

    const outcomes = new Array<CopyBackupMediaOutcome>();
    for await (const outcome of unauthChat.copyBackupMedia({ auth, items })) {
      outcomes.push(outcome);
    }
    return outcomes;
  });
}

export async function backupListMedia({
  auth,
  cursor,
  limit,
}: BackupListMediaOptionsType): Promise<BackupListMediaResponseType> {
  return _retry(async () => {
    const unauthChat = await socketManager.getUnauthenticatedApi();
    const {
      items,
      backupDir,
      mediaDir,
      cursor: nextCursor,
    } = await unauthChat.listBackupMedia({ auth, cursor, limit });

    return {
      storedMediaObjects: items.map(({ cdn, mediaId, objectLength }) => ({
        cdn,
        mediaId: Bytes.toBase64url(mediaId),
        objectLength: Number(objectLength),
      })),
      backupDir,
      mediaDir,
      cursor: nextCursor,
    };
  });
}

export async function callLinkCreateAuth(
  requestBase64: string
): Promise<CallLinkCreateAuthResponseType> {
  return _ajax({
    host: 'chatService',
    call: 'callLinkCreateAuth',
    urlParameters: '?v101=true',
    httpType: 'POST',
    responseType: 'json',
    jsonData: { createCallLinkCredentialRequest: requestBase64 },
    zodSchema: callLinkCreateAuthResponseSchema,
  });
}

export type CallQualitySurveyType = CallQualitySurvey;

export async function submitCallQualitySurvey(
  survey: CallQualitySurveyType
): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    return chat.submitCallQualitySurvey({ survey });
  });
}

export async function setPhoneNumberDiscoverability(
  newValue: boolean
): Promise<void> {
  await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.setDiscoverableByPhoneNumber({ discoverable: newValue });
  });
}

export async function getMyKeyCounts(
  serviceIdKind: ServiceIdKind
): Promise<ServerKeyCountType> {
  const counts = await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getPreKeyCount();
  });

  if (serviceIdKind === ServiceIdKind.ACI) {
    return {
      count: counts.aciEcPreKeyCount,
      pqCount: counts.aciKemPreKeyCount,
    };
  }

  if (serviceIdKind === ServiceIdKind.PNI) {
    return {
      count: counts.pniEcPreKeyCount,
      pqCount: counts.pniKemPreKeyCount,
    };
  }

  throw new Error(`Unsupported ServiceIdKind: ${serviceIdKind}`);
}

function handleKeys(res: ServerKeyResponseType): ServerKeysType {
  if (!Array.isArray(res.devices)) {
    throw new Error('Invalid response');
  }

  const devices = res.devices.map(device => {
    if (
      !_validateResponse(device, { signedPreKey: 'object' }) ||
      !_validateResponse(device.signedPreKey, {
        publicKey: 'string',
        signature: 'string',
      })
    ) {
      throw new Error('Invalid signedPreKey');
    }

    let preKey;
    if (device.preKey) {
      if (
        !_validateResponse(device, { preKey: 'object' }) ||
        !_validateResponse(device.preKey, { publicKey: 'string' })
      ) {
        throw new Error('Invalid preKey');
      }

      preKey = {
        keyId: device.preKey.keyId,
        publicKey: Bytes.fromBase64(device.preKey.publicKey),
      };
    }

    return {
      deviceId: device.deviceId,
      registrationId: device.registrationId,
      ...(preKey ? { preKey } : null),
      ...(device.signedPreKey
        ? {
            signedPreKey: {
              keyId: device.signedPreKey.keyId,
              publicKey: Bytes.fromBase64(device.signedPreKey.publicKey),
              signature: Bytes.fromBase64(device.signedPreKey.signature),
            },
          }
        : null),
      ...(device.pqPreKey
        ? {
            pqPreKey: {
              keyId: device.pqPreKey.keyId,
              publicKey: Bytes.fromBase64(device.pqPreKey.publicKey),
              signature: Bytes.fromBase64(device.pqPreKey.signature),
            },
          }
        : null),
    };
  });

  return {
    devices,
    identityKey: Bytes.fromBase64(res.identityKey),
  };
}

export async function getKeysForServiceId(
  serviceId: ServiceIdString,
  deviceId?: number
): Promise<ServerKeysType> {
  const keys = await _ajax({
    host: 'chatService',
    call: 'keys',
    httpType: 'GET',
    urlParameters: `/${serviceId}/${deviceId || '*'}`,
    responseType: 'json',
    zodSchema: ServerKeyResponseSchema,
  });
  return handleKeys(keys);
}

export type PreKeysAuthType = Exclude<SealedSenderAuthType, 'story'>;

export type PreKeyBundlesType = Readonly<{
  identityKey: PublicKey;
  preKeyBundles: ReadonlyArray<PreKeyBundle>;
}>;

export async function getKeysForServiceIdUnauth(
  serviceId: ServiceIdString,
  auth: PreKeysAuthType
): Promise<PreKeyBundlesType> {
  try {
    return await _retry(async () => {
      const chat = await socketManager.getUnauthenticatedApi();
      return chat.getPreKeys({
        target: ServiceId.parseFromServiceIdString(serviceId),
        device: 'all',
        auth,
      });
    });
  } catch (error) {
    throw mapGetPreKeysLibsignalError(error);
  }
}

// Temporarily map libsignal errors to HttpError for send jobs and sendToGroup
function mapGetPreKeysLibsignalError(error: unknown): unknown {
  if (!(error instanceof LibSignalErrorBase)) {
    return error;
  }

  if (error.is(ErrorCode.IoError) || error.is(ErrorCode.ChatServiceInactive)) {
    return new HTTPError(`getPreKeys: ${error.message}`, {
      code: 0,
      headers: {},
    });
  }

  if (error.is(ErrorCode.RateLimitedError)) {
    return new HTTPError('getPreKeys: libsignal threw RateLimitedError', {
      code: 429,
      headers: {
        'retry-after': error.retryAfterSecs.toString(),
      },
    });
  }

  return error;
}

function mapSendMessageLibsignalError(
  serviceId: ServiceIdString,
  error: unknown
): unknown {
  if (!(error instanceof LibSignalErrorBase)) {
    return error;
  }

  if (error.is(ErrorCode.ChatServiceInactive) || error.is(ErrorCode.IoError)) {
    return new SendMessageNetworkError(serviceId, error);
  }

  if (error.is(ErrorCode.RateLimitedError)) {
    // TODO: DESKTOP-10234
    return new HTTPError('RateLimitedError', {
      code: 429,
      headers: {
        'retry-after': error.retryAfterSecs.toString(),
      },
    });
  }

  if (error.is(ErrorCode.RateLimitChallengeError)) {
    return new SendMessageChallengeError(serviceId, error);
  }

  if (error.is(ErrorCode.UntrustedIdentity)) {
    return new OutgoingIdentityKeyError(serviceId, error);
  }

  if (error.is(ErrorCode.ServiceIdNotFound)) {
    return new UnregisteredUserError(serviceId, error);
  }

  if (error.is(ErrorCode.RequestUnauthorized)) {
    return new UnauthorizedMessageSendError(serviceId, error);
  }

  if (error.is(ErrorCode.MismatchedDevices)) {
    return new MismatchedDevicesError(
      error.entries.map(entry => ({
        serviceId: fromServiceIdObject(entry.account),
        extraDevices: entry.extraDevices,
        staleDevices: entry.staleDevices,
        missingDevices: entry.missingDevices,
      }))
    );
  }

  log.error('Unknown libsignal send message error', toLogFormat(error));
  return error;
}

function mapSendMessageHttpError(
  serviceId: ServiceIdString,
  error: unknown
): unknown {
  if (!(error instanceof HTTPError)) {
    return error;
  }

  switch (error.code) {
    case -1:
    case 0:
      return new SendMessageNetworkError(serviceId, error);
    case 401:
    case 403:
      return new UnauthorizedMessageSendError(serviceId, error);
    case 404:
      return new UnregisteredUserError(serviceId, error);
    case 409:
    case 410: {
      const response = error.response as {
        extraDevices?: Array<number>;
        missingDevices?: Array<number>;
        staleDevices?: Array<number>;
      };
      return new MismatchedDevicesError([
        {
          serviceId,
          extraDevices: response.extraDevices ?? [],
          missingDevices: response.missingDevices ?? [],
          staleDevices: response.staleDevices ?? [],
        },
      ]);
    }
    case 428:
      return new SendMessageChallengeError(serviceId, error);
    case 429:
      // TODO: DESKTOP-10234
      return error;
    default:
      log.error(
        'unexpected HTTP error when sending message',
        toLogFormat(error)
      );
      return error;
  }
}

export async function sendUnsealedMessage(
  destination: ServiceIdString,
  messages: ReadonlyArray<SingleOutboundUnsealedMessage>,
  timestamp: number,
  {
    online = false,
    urgent = true,
    ourAci,
  }: { online?: boolean; urgent?: boolean; ourAci: AciString }
): Promise<void> {
  try {
    await _retry(async () => {
      const authChat = await socketManager.getAuthenticatedApi();
      if (ourAci === destination) {
        return authChat.sendSyncMessage({
          contents: messages,
          timestamp,
          urgent,
        });
      }
      return authChat.sendMessage({
        destination: ServiceId.parseFromServiceIdString(destination),
        contents: messages,
        timestamp,
        onlineOnly: online,
        urgent,
      });
    });
  } catch (error) {
    throw mapSendMessageLibsignalError(destination, error);
  }
}

export type SealedSenderAuthType =
  | 'story'
  | {
      accessKey: Uint8Array<ArrayBuffer>;
    }
  | GroupSendFullToken
  | 'unrestricted';

export async function sendSealedSenderMessage(
  destination: ServiceIdString,
  messages: ReadonlyArray<SingleOutboundSealedSenderMessage>,
  timestamp: number,
  auth: SealedSenderAuthType,
  {
    online = false,
    urgent = true,
  }: {
    online?: boolean;
    urgent?: boolean;
  }
): Promise<void> {
  try {
    return await _retry(async () => {
      const unauthChat = await socketManager.getUnauthenticatedApi();

      return unauthChat.sendMessage({
        destination: ServiceId.parseFromServiceIdString(destination),
        contents: messages,
        timestamp,
        auth,
        onlineOnly: online,
        urgent,
      });
    });
  } catch (error) {
    throw mapSendMessageLibsignalError(destination, error);
  }
}

export async function sendMessagesUnauthLegacy(
  destination: ServiceIdString,
  messages: ReadonlyArray<OutgoingMessageType>,
  timestamp: number,
  {
    accessKey,
    groupSendToken,
    online,
    urgent = true,
    story = false,
  }: {
    accessKey: string | null;
    groupSendToken: GroupSendToken | null;
    online?: boolean;
    story?: boolean;
    urgent?: boolean;
  }
): Promise<void> {
  const jsonData = {
    messages: messages.map(msg => ({
      type: msg.type,
      destinationDeviceId: msg.deviceId,
      destinationRegistrationId: msg.registrationId,
      content: Bytes.toBase64(
        msg.contents instanceof CiphertextMessage
          ? msg.contents.serialize()
          : msg.contents
      ),
    })),
    timestamp,
    online: Boolean(online),
    urgent,
  };

  log.info(`send/${timestamp}/${destination}/sendMessagesUnauth`);
  try {
    await _ajax({
      host: 'chatService',
      call: 'messages',
      httpType: 'PUT',
      urlParameters: `/${destination}?story=${booleanToString(story)}`,
      jsonData,
      responseType: 'json',
      unauthenticated: true,
      accessKey: accessKey ?? undefined,
      groupSendToken: groupSendToken ?? undefined,
      // TODO DESKTOP-8719
      zodSchema: z.unknown(),
    });
  } catch (error) {
    throw mapSendMessageHttpError(destination, error);
  }
}

export async function sendMessagesLegacy(
  destination: ServiceIdString,
  messages: ReadonlyArray<OutgoingMessageType>,
  timestamp: number,
  {
    online,
    urgent = true,
    story = false,
  }: { online?: boolean; story?: boolean; urgent?: boolean }
): Promise<void> {
  const jsonData = {
    messages: messages.map(msg => ({
      type: msg.type,
      destinationDeviceId: msg.deviceId,
      destinationRegistrationId: msg.registrationId,
      content: Bytes.toBase64(
        msg.contents instanceof CiphertextMessage
          ? msg.contents.serialize()
          : msg.contents
      ),
    })),
    timestamp,
    online: Boolean(online),
    urgent,
  };

  log.info(`send/${timestamp}/${destination}/sendMessages`);
  try {
    await _ajax({
      host: 'chatService',
      call: 'messages',
      httpType: 'PUT',
      urlParameters: `/${destination}?story=${booleanToString(story)}`,
      jsonData,
      responseType: 'json',
      // TODO DESKTOP-8719
      zodSchema: z.unknown(),
    });
  } catch (error) {
    throw mapSendMessageHttpError(destination, error);
  }
}

function booleanToString(value: boolean | undefined): string {
  return value ? 'true' : 'false';
}

export async function sendMulti(
  payload: Uint8Array<ArrayBuffer>,
  groupSendToken: GroupSendToken | null,
  timestamp: number,
  {
    online = false,
    urgent = true,
    story = false,
  }: {
    online?: boolean;
    story?: boolean;
    urgent?: boolean;
  }
): Promise<SendMultiResponseType> {
  log.info(`send/${timestamp}/<multiple>/sendMulti`);

  let auth: 'story' | GroupSendFullToken;
  if (story) {
    if (groupSendToken?.length) {
      log.warn('sendMulti: story=true and groupSendToken was provided');
    }
    auth = 'story';
  } else if (groupSendToken?.length) {
    auth = new GroupSendFullToken(groupSendToken);
  } else {
    throw new Error('sendMulti: missing groupSendToken and story=false');
  }

  const result = await _retry(async () => {
    const chat = await socketManager.getUnauthenticatedApi();
    return chat.sendMultiRecipientMessage({
      payload,
      timestamp,
      auth,
      onlineOnly: online,
      urgent,
    });
  });

  return {
    uuids404: result.unregisteredIds.map(fromServiceIdObject),
  };
}

function redactStickerUrl(stickerUrl: string): string {
  return stickerUrl.replace(
    /(\/stickers\/)([^/]+)(\/)/,
    (_, begin: string, packId: string, end: string) =>
      `${begin}${redactPackId(packId)}${end}`
  );
}

export async function getSticker(
  packId: string,
  stickerId: number
): Promise<Uint8Array<ArrayBuffer>> {
  if (!isPackIdValid(packId)) {
    throw new Error('getSticker: pack ID was invalid');
  }
  return _outerAjax(
    `${cdnUrlObject['0']}/stickers/${packId}/full/${stickerId}`,
    {
      certificateAuthority,
      maxResponseSize: MAX_STICKER_CIPHERTEXT_BYTE_LENGTH,
      proxyUrl,
      responseType: 'bytes',
      type: 'GET',
      redactUrl: redactStickerUrl,
      version,
    }
  );
}

export async function getStickerPackManifest(
  packId: string
): Promise<StickerPackManifestType> {
  if (!isPackIdValid(packId)) {
    throw new Error('getStickerPackManifest: pack ID was invalid');
  }
  return _outerAjax(`${cdnUrlObject['0']}/stickers/${packId}/manifest.proto`, {
    certificateAuthority,
    maxResponseSize: MAX_STICKER_PACK_MANIFEST_CIPHERTEXT_BYTE_LENGTH,
    proxyUrl,
    responseType: 'bytes',
    type: 'GET',
    redactUrl: redactStickerUrl,
    version,
  });
}

type ServerV2AttachmentType = {
  key: string;
  credential: string;
  acl: string;
  algorithm: string;
  date: string;
  policy: string;
  signature: string;
};

function makePutParams(
  {
    key,
    credential,
    acl,
    algorithm,
    date,
    policy,
    signature,
  }: ServerV2AttachmentType,
  encryptedBin: Uint8Array<ArrayBuffer>
) {
  // Note: when using the boundary string in the POST body, it needs to be prefixed by
  //   an extra --, and the final boundary string at the end gets a -- prefix and a --
  //   suffix.
  const boundaryString = `----------------${getGuid().replace(/-/g, '')}`;
  const CRLF = '\r\n';
  const getSection = (name: string, value: string) =>
    [
      `--${boundaryString}`,
      `Content-Disposition: form-data; name="${name}"${CRLF}`,
      value,
    ].join(CRLF);

  const start = [
    getSection('key', key),
    getSection('x-amz-credential', credential),
    getSection('acl', acl),
    getSection('x-amz-algorithm', algorithm),
    getSection('x-amz-date', date),
    getSection('policy', policy),
    getSection('x-amz-signature', signature),
    getSection('Content-Type', 'application/octet-stream'),
    `--${boundaryString}`,
    'Content-Disposition: form-data; name="file"',
    `Content-Type: application/octet-stream${CRLF}${CRLF}`,
  ].join(CRLF);
  const end = `${CRLF}--${boundaryString}--${CRLF}`;

  const startBuffer = Bytes.fromString(start);
  const attachmentBuffer = encryptedBin;
  const endBuffer = Bytes.fromString(end);

  const data = Bytes.concatenate([startBuffer, attachmentBuffer, endBuffer]);

  return {
    data,
    contentType: `multipart/form-data; boundary=${boundaryString}`,
    headers: {
      'Content-Length': data.length.toString(),
    },
  };
}

export async function putStickers(
  encryptedManifest: Uint8Array<ArrayBuffer>,
  encryptedStickers: ReadonlyArray<Uint8Array<ArrayBuffer>>,
  onProgress?: () => void
): Promise<string> {
  // Get manifest and sticker upload parameters
  const {
    packId,
    manifestUploadForm: manifest,
    stickerUploadForms: stickers,
  } = await _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.getStickerUploadForms({
      numberOfStickers: encryptedStickers.length,
    });
  });

  // Upload manifest
  const manifestParams = makePutParams(manifest, encryptedManifest);
  // This is going to the CDN, not the service, so we use _outerAjax
  await _outerAjax(`${cdnUrlObject['0']}/`, {
    ...manifestParams,
    certificateAuthority,
    proxyUrl,
    timeout: 0,
    type: 'POST',
    version,
    responseType: 'raw',
  });

  // Upload stickers
  const queue = new PQueue({
    concurrency: 3,
    timeout: MINUTE * 30,
  });
  await Promise.all(
    stickers.map(async (sticker: ServerV2AttachmentType, index: number) => {
      const encryptedSticker = encryptedStickers[index];
      strictAssert(encryptedSticker, 'Missing encryptedSticker');
      const stickerParams = makePutParams(sticker, encryptedSticker);
      await queue.add(async () =>
        _outerAjax(`${cdnUrlObject['0']}/`, {
          ...stickerParams,
          certificateAuthority,
          proxyUrl,
          timeout: 0,
          type: 'POST',
          version,
          responseType: 'raw',
        })
      );
      if (onProgress) {
        onProgress();
      }
    })
  );

  // Done!
  return packId;
}

// Transit tier is the default place for normal (non-backup) attachments.
// Called "transit" because it is transitory
export async function getAttachment({
  cdnKey,
  cdnNumber,
  options,
}: {
  cdnKey: string;
  cdnNumber?: number;
  options?: {
    disableRetries?: boolean;
    timeout?: number;
    downloadOffset?: number;
    abortSignal?: AbortSignal;
  };
}): Promise<Readable> {
  return _getAttachment({
    cdnPath: `/attachments/${encodeURIComponent(cdnKey)}`,
    cdnNumber: cdnNumber ?? 0,
    redactor: _createRedactor(encodeURIComponent(cdnKey)),
    options,
  });
}

export async function getAttachmentFromBackupTier({
  mediaId,
  backupDir,
  mediaDir,
  cdnNumber,
  headers,
  options,
}: GetAttachmentFromBackupTierArgsType): Promise<Readable> {
  return _getAttachment({
    cdnPath: urlPathFromComponents(['backups', backupDir, mediaDir, mediaId]),
    cdnNumber,
    headers,
    redactor: _createRedactor(backupDir, mediaDir, mediaId),
    options,
  });
}

function getCheckedCdnUrl(cdnNumber: number, cdnPath: string) {
  const baseUrl = cdnUrlObject[cdnNumber] ?? cdnUrlObject['0'];
  const { origin: expectedOrigin } = new URL(baseUrl);
  const fullCdnUrl = `${baseUrl}${cdnPath}`;
  const { origin } = new URL(fullCdnUrl);

  strictAssert(origin === expectedOrigin, `Unexpected origin: ${origin}`);
  return fullCdnUrl;
}

async function _getAttachmentHeaders({
  cdnPath,
  cdnNumber,
  headers = {},
  redactor,
}: Omit<GetAttachmentArgsType, 'options'>): Promise<Headers> {
  const fullCdnUrl = getCheckedCdnUrl(cdnNumber, cdnPath);
  const response = await _outerAjax(fullCdnUrl, {
    headers,
    certificateAuthority,
    proxyUrl,
    responseType: 'raw',
    timeout: DEFAULT_TIMEOUT,
    type: 'HEAD',
    redactUrl: redactor,
    version,
  });
  return response.headers;
}

async function _getAttachment({
  cdnPath,
  cdnNumber,
  headers = {},
  redactor,
  options,
}: GetAttachmentArgsType): Promise<Readable> {
  const abortController = new AbortController();

  let streamWithDetails: StreamWithDetailsType | undefined;

  const cancelRequest = (reason: unknown) => {
    abortController.abort(reason);
  };

  options?.abortSignal?.addEventListener('abort', () =>
    cancelRequest(options.abortSignal?.reason)
  );

  registerInflightRequest(cancelRequest);

  let totalBytes = 0;

  // This is going to the CDN, not the service, so we use _outerAjax
  try {
    const targetHeaders = { ...headers };
    if (options?.downloadOffset) {
      targetHeaders.range = `bytes=${options.downloadOffset}-`;
    }
    const fullCdnUrl = getCheckedCdnUrl(cdnNumber, cdnPath);

    streamWithDetails = await _outerAjax(fullCdnUrl, {
      headers: targetHeaders,
      certificateAuthority,
      disableRetries: options?.disableRetries,
      proxyUrl,
      responseType: 'streamwithdetails',
      timeout: options?.timeout ?? DEFAULT_TIMEOUT,
      type: 'GET',
      redactUrl: redactor,
      version,
      abortSignal: abortController.signal,
    });

    if (targetHeaders.range == null) {
      const contentLength =
        streamWithDetails.response.headers.get('content-length');
      strictAssert(
        contentLength != null,
        'Attachment Content-Length is absent'
      );

      const maybeSize = safeParseNumber(contentLength);
      strictAssert(
        maybeSize != null,
        'Attachment Content-Length is not a number'
      );

      totalBytes = maybeSize;
    } else {
      strictAssert(
        streamWithDetails.response.status === 206,
        `Expected 206 status code for offset ${options?.downloadOffset}`
      );
      strictAssert(
        !streamWithDetails.contentType?.includes('multipart'),
        'Expected non-multipart response'
      );

      const range = streamWithDetails.response.headers.get('content-range');
      strictAssert(range != null, 'Attachment Content-Range is absent');

      const match = PARSE_RANGE_HEADER.exec(range);
      strictAssert(match != null, 'Attachment Content-Range is invalid');
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const maybeSize = safeParseNumber(match[1]!);
      strictAssert(
        maybeSize != null,
        'Attachment Content-Range[1] is not a number'
      );

      totalBytes = maybeSize;
    }
  } finally {
    if (!streamWithDetails) {
      unregisterInFlightRequest(cancelRequest);
    } else {
      streamWithDetails.stream.on('close', () => {
        unregisterInFlightRequest(cancelRequest);
      });
    }
  }

  const timeoutStream = getTimeoutStream({
    name: `getAttachment(${redactor(cdnPath)})`,
    timeout: GET_ATTACHMENT_CHUNK_TIMEOUT,
    abortController,
  });

  const combinedStream = streamWithDetails.stream
    // We do this manually; pipe() doesn't flow errors through the streams for us
    .on('error', (error: Error) => {
      timeoutStream.emit('error', error);
    })
    .pipe(timeoutStream);

  if (options?.onProgress) {
    const { onProgress } = options;
    let currentBytes = options.downloadOffset ?? 0;

    combinedStream.pause();
    combinedStream.on('data', chunk => {
      currentBytes += chunk.byteLength;
      onProgress(currentBytes, totalBytes);
    });
    onProgress(0, totalBytes);
  }

  return combinedStream;
}

export type GetAttachmentUploadFormOptionsType = Readonly<{
  uploadSize: number;
}>;

export async function getAttachmentUploadForm({
  uploadSize,
}: GetAttachmentUploadFormOptionsType): Promise<AttachmentUploadFormType> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    const { cdn, key, headers, signedUploadUrl } = await chat.getUploadForm({
      uploadSize: BigInt(uploadSize),
    });

    return {
      cdn,
      key,
      headers: Object.fromEntries(headers.entries()),
      signedUploadLocation: signedUploadUrl.toString(),
    };
  });
}

export async function putEncryptedAttachment(
  encryptedBin: (start: number, end?: number) => Readable,
  encryptedSize: number,
  uploadForm: AttachmentUploadFormType,
  abortSignal?: AbortSignal
): Promise<void> {
  const { signedUploadLocation, headers } = uploadForm;

  // This is going to the CDN, not the service, so we use _outerAjax
  const { response: uploadResponse } = await _outerAjax(signedUploadLocation, {
    abortSignal,
    responseType: 'byteswithdetails',
    certificateAuthority,
    proxyUrl,
    timeout: 0,
    type: 'POST',
    version,
    headers,
    redactUrl: () => {
      const tmp = new URL(signedUploadLocation);
      tmp.search = '';
      tmp.pathname = '';
      return `${tmp}[REDACTED]`;
    },
  });

  const uploadLocation = uploadResponse.headers.get('location');
  strictAssert(uploadLocation, 'attachment upload form header has no location');

  const redactUrl = () => {
    const tmp = new URL(uploadLocation);
    tmp.search = '';
    tmp.pathname = '';
    return `${tmp}[REDACTED]`;
  };

  const MAX_RETRIES = 10;
  for (
    let start = 0, retries = 0;
    start < encryptedSize && retries < MAX_RETRIES;
    retries += 1
  ) {
    const logId = `putEncryptedAttachment(attempt=${retries})`;

    abortSignal?.throwIfAborted();

    if (retries !== 0) {
      log.warn(`${logId}: resuming from ${start}`);
    }

    try {
      // This is going to the CDN, not the service, so we use _outerAjax
      // oxlint-disable-next-line no-await-in-loop
      await _outerAjax(uploadLocation, {
        abortSignal,
        disableRetries: true,
        certificateAuthority,
        proxyUrl,
        timeout: 0,
        type: 'PUT',
        version,
        headers: {
          'Content-Range': `bytes ${start}-*/${encryptedSize}`,
        },
        data: () => encryptedBin(start),
        redactUrl,
        responseType: 'raw',
      });

      if (retries !== 0) {
        log.warn(`${logId}: Attachment upload succeeded`);
      }
      return;
    } catch (error) {
      log.warn(
        `${logId}: Failed to upload attachment chunk: ${toLogFormat(error)}`
      );
      abortSignal?.throwIfAborted();
    }

    // oxlint-disable-next-line no-await-in-loop
    const result: BytesWithDetailsType = await _outerAjax(uploadLocation, {
      abortSignal,
      certificateAuthority,
      proxyUrl,
      type: 'PUT',
      version,
      headers: {
        'Content-Range': `bytes */${encryptedSize}`,
      },
      data: new Uint8Array(0),
      redactUrl,
      responseType: 'byteswithdetails',
    });
    const { response } = result;
    strictAssert(response.status === 308, 'Invalid server response');
    const range = response.headers.get('range');
    if (range != null) {
      const match = range.match(/^bytes=0-(\d+)$/);
      strictAssert(match != null, `Invalid range header: ${range}`);
      // oxlint-disable-next-line typescript/no-non-null-assertion
      start = parseInt(match[1]!, 10);
    } else {
      log.warn(`${logId}: No range header`);
    }
  }

  throw new Error('Upload failed');
}

function getHeaderPadding() {
  const max = randomInt(1, 64);
  let characters = '';

  for (let i = 0; i < max; i += 1) {
    characters += String.fromCharCode(randomInt(65, 122));
  }

  return characters;
}

export async function fetchLinkPreviewMetadata(
  href: string,
  abortSignal: AbortSignal
): Promise<null | linkPreviewFetch.LinkPreviewMetadata> {
  return linkPreviewFetch.fetchLinkPreviewMetadata(
    fetchForLinkPreviews,
    href,
    abortSignal
  );
}

export async function fetchLinkPreviewImage(
  href: string,
  abortSignal: AbortSignal
): Promise<null | linkPreviewFetch.LinkPreviewImage> {
  return linkPreviewFetch.fetchLinkPreviewImage(
    fetchForLinkPreviews,
    href,
    abortSignal
  );
}

export async function fetchJsonViaProxy(
  params: ProxiedRequestParams
): Promise<JSONWithDetailsType> {
  return _outerAjax(params.url, {
    responseType: 'jsonwithdetails',
    // TODO DESKTOP-8719
    zodSchema: z.unknown(),
    proxyUrl: contentProxyUrl,
    type: params.method,
    redirect: 'follow',
    redactUrl: () => '[REDACTED_URL]',
    headers: {
      'X-SignalPadding': getHeaderPadding(),
      ...params.headers,
    },
    version,
    abortSignal: params.signal,
  });
}

export async function fetchBytesViaProxy(
  params: ProxiedRequestParams
): Promise<BytesWithDetailsType> {
  return _outerAjax(params.url, {
    responseType: 'byteswithdetails',
    proxyUrl: contentProxyUrl,
    type: params.method,
    redirect: 'follow',
    redactUrl: () => '[REDACTED_URL]',
    headers: {
      'X-SignalPadding': getHeaderPadding(),
      ...params.headers,
    },
    version,
    abortSignal: params.signal,
  });
}

export async function makeSfuRequest(
  targetUrl: string,
  type: HTTPCodeType,
  headers: HeaderListType,
  body: Uint8Array<ArrayBuffer> | undefined
): Promise<BytesWithDetailsType> {
  return _outerAjax(targetUrl, {
    certificateAuthority,
    data: body,
    headers,
    proxyUrl,
    responseType: 'byteswithdetails',
    timeout: 0,
    type,
    version,
  });
}

// Groups

function generateGroupAuth(
  groupPublicParamsHex: string,
  authCredentialPresentationHex: string
) {
  return Bytes.toBase64(
    Bytes.fromString(`${groupPublicParamsHex}:${authCredentialPresentationHex}`)
  );
}

export async function getGroupCredentials({
  startDayInMs,
  endDayInMs,
}: GetGroupCredentialsOptionsType): Promise<GetGroupCredentialsResultType> {
  const startDayInSeconds = startDayInMs / SECOND;
  const endDayInSeconds = endDayInMs / SECOND;

  const response = await _ajax({
    host: 'chatService',
    call: 'getGroupCredentials',
    urlParameters:
      `?redemptionStartSeconds=${startDayInSeconds}&` +
      `redemptionEndSeconds=${endDayInSeconds}&` +
      'v101=true&' +
      'zkcCredential=true',
    httpType: 'GET',
    responseType: 'json',
    // TODO DESKTOP-8719
    zodSchema: z.unknown(),
  });

  return response as GetGroupCredentialsResultType;
}

export async function getExternalGroupCredential(
  options: GroupCredentialsType
): Promise<Proto.ExternalGroupCredential.Params> {
  const basicAuth = generateGroupAuth(
    options.groupPublicParamsHex,
    options.authCredentialPresentationHex
  );

  const response = await _ajax({
    basicAuth,
    call: 'groupToken',
    httpType: 'GET',
    contentType: 'application/x-protobuf',
    responseType: 'bytes',
    host: 'storageService',
    disableSessionResumption: true,
  });

  return Proto.ExternalGroupCredential.decode(response);
}

function verifyAttributes(attributes: Proto.AvatarUploadAttributes.Params) {
  const { key, credential, acl, algorithm, date, policy, signature } =
    attributes;

  if (
    !key ||
    !credential ||
    !acl ||
    !algorithm ||
    !date ||
    !policy ||
    !signature
  ) {
    throw new Error(
      'verifyAttributes: Missing value from AvatarUploadAttributes'
    );
  }

  return {
    key,
    credential,
    acl,
    algorithm,
    date,
    policy,
    signature,
  };
}

export async function uploadAvatar(
  uploadAvatarRequestHeaders: UploadAvatarHeadersType,
  avatarData: Uint8Array<ArrayBuffer>
): Promise<string> {
  const verified = verifyAttributes(uploadAvatarRequestHeaders);
  const { key } = verified;

  const manifestParams = makePutParams(verified, avatarData);

  await _outerAjax(`${cdnUrlObject['0']}/`, {
    ...manifestParams,
    certificateAuthority,
    proxyUrl,
    timeout: 0,
    type: 'POST',
    version,
    responseType: 'raw',
  });

  return key;
}

export async function uploadGroupAvatar(
  avatarData: Uint8Array<ArrayBuffer>,
  options: GroupCredentialsType
): Promise<string> {
  const basicAuth = generateGroupAuth(
    options.groupPublicParamsHex,
    options.authCredentialPresentationHex
  );

  const response = await _ajax({
    basicAuth,
    call: 'getGroupAvatarUpload',
    httpType: 'GET',
    responseType: 'bytes',
    host: 'storageService',
    disableSessionResumption: true,
  });
  const attributes = Proto.AvatarUploadAttributes.decode(response);

  const verified = verifyAttributes(attributes);
  const { key } = verified;

  const manifestParams = makePutParams(verified, avatarData);

  await _outerAjax(`${cdnUrlObject['0']}/`, {
    ...manifestParams,
    certificateAuthority,
    proxyUrl,
    timeout: 0,
    type: 'POST',
    version,
    responseType: 'raw',
  });

  return key;
}

export async function getGroupAvatar(
  key: string
): Promise<Uint8Array<ArrayBuffer>> {
  return _outerAjax(`${cdnUrlObject['0']}/${encodeURIComponent(key)}`, {
    certificateAuthority,
    proxyUrl,
    responseType: 'bytes',
    timeout: 0,
    type: 'GET',
    version,
    redactUrl: _createRedactor(encodeURIComponent(key)),
  });
}

export function createBoostPaymentIntent(
  options: CreateBoostOptionsType
): Promise<CreateBoostResultType> {
  const { currency, amount, level, paymentMethod, donationPermitBase64 } =
    options;

  return _ajax({
    unauthenticated: true,
    host: 'chatService',
    call: 'createBoost',
    httpType: 'POST',
    jsonData: {
      currency,
      amount,
      level,
      paymentMethod,
    },
    headers: {
      'Donation-Permit': donationPermitBase64,
    },
    responseType: 'json',
    zodSchema: CreateBoostResultSchema,
  });
}

export async function createBoostReceiptCredentials(
  options: CreateBoostReceiptCredentialsOptionsType
): Promise<JSONWithDetailsType<CreateBoostReceiptCredentialsResultType>> {
  return _ajax({
    unauthenticated: true,
    host: 'chatService',
    call: 'boostReceiptCredentials',
    httpType: 'POST',
    jsonData: options,
    responseType: 'jsonwithdetails',
    zodSchema: CreateBoostReceiptCredentialsResultSchema,
  });
}

// https://docs.stripe.com/api/payment_intents/confirm?api-version=2025-05-28.basil
export function confirmIntentWithStripe(
  options: ConfirmIntentWithStripeOptionsType
): Promise<ConfirmIntentWithStripeResultType> {
  const {
    clientSecret,
    idempotencyKey,
    paymentIntentId,
    paymentMethodId,
    returnUrl,
  } = options;
  const safePaymentIntentId = encodeURIComponent(paymentIntentId);
  const url = `https://api.stripe.com/v1/payment_intents/${safePaymentIntentId}/confirm`;
  const formData = {
    client_secret: clientSecret,
    payment_method: paymentMethodId,
    return_url: returnUrl,
  };
  const basicAuth = getBasicAuth({
    username: stripePublishableKey,
    password: '',
  });
  const formBytes = Bytes.fromString(new URLSearchParams(formData).toString());

  // This is going to Stripe, so we use _outerAjax
  return _outerAjax(url, {
    data: formBytes,
    headers: {
      Authorization: basicAuth,
      'Content-Type': CONTENT_TYPE_FORM_ENCODING,
      'Content-Length': formBytes.byteLength.toString(),
      'Idempotency-Key': idempotencyKey,
    },
    proxyUrl,
    redactUrl: () => {
      return url.replace(safePaymentIntentId, '[REDACTED]');
    },
    responseType: 'json',
    type: 'POST',
    version,
    zodSchema: ConfirmIntentWithStripeResultSchema,
  });
}

// https://docs.stripe.com/api/payment_methods/create?api-version=2025-05-28.basil&lang=node#create_payment_method-card
export function createPaymentMethodWithStripe(
  options: CreatePaymentMethodWithStripeOptionsType
): Promise<CreatePaymentMethodWithStripeResultType> {
  const { cardDetail } = options;
  const formData = {
    type: 'card',
    'card[cvc]': cardDetail.cvc,
    'card[exp_month]': cardDetail.expirationMonth,
    'card[exp_year]': cardDetail.expirationYear,
    'card[number]': cardDetail.number,
  };
  const basicAuth = getBasicAuth({
    username: stripePublishableKey,
    password: '',
  });
  const formBytes = Bytes.fromString(new URLSearchParams(formData).toString());

  // This is going to Stripe, so we use _outerAjax
  return _outerAjax('https://api.stripe.com/v1/payment_methods', {
    data: formBytes,
    headers: {
      Authorization: basicAuth,
      'Content-Type': CONTENT_TYPE_FORM_ENCODING,
      'Content-Length': formBytes.byteLength.toString(),
    },
    proxyUrl,
    responseType: 'json',
    type: 'POST',
    version,
    zodSchema: CreatePaymentMethodWithStripeResultSchema,
  });
}

export function createPaypalBoostPayment(
  options: CreatePaypalBoostOptionsType
): Promise<CreatePaypalBoostResultType> {
  return _ajax({
    unauthenticated: true,
    host: 'chatService',
    call: 'createPaypalBoost',
    httpType: 'POST',
    jsonData: options,
    responseType: 'json',
    zodSchema: CreatePaypalBoostResultSchema,
  });
}

export function confirmPaypalBoostPayment(
  options: ConfirmPaypalBoostOptionsType
): Promise<ConfirmPaypalBoostResultType> {
  return _ajax({
    unauthenticated: true,
    host: 'chatService',
    call: 'confirmPaypalBoost',
    httpType: 'POST',
    jsonData: options,
    responseType: 'json',
    zodSchema: ConfirmPaypalBoostResultSchema,
  });
}

export async function createDonationPermits({
  requestContext,
  serverParams,
}: CreateDonationPermitsOptionsType): Promise<Array<DonationPermit>> {
  return _retry(async () => {
    const chat = await socketManager.getAuthenticatedApi();
    return chat.createDonationPermits({ requestContext, serverParams });
  });
}

export async function createGroup(
  group: Proto.Group.Params,
  options: GroupCredentialsType
): Promise<Proto.GroupResponse.Params> {
  const basicAuth = generateGroupAuth(
    options.groupPublicParamsHex,
    options.authCredentialPresentationHex
  );
  const data = Proto.Group.encode(group);

  const response = await _ajax({
    basicAuth,
    call: 'groups',
    contentType: 'application/x-protobuf',
    data,
    host: 'storageService',
    disableSessionResumption: true,
    httpType: 'PUT',
    responseType: 'bytes',
  });

  return Proto.GroupResponse.decode(response);
}

export async function getGroup(
  options: GroupCredentialsType
): Promise<Proto.GroupResponse.Params> {
  const basicAuth = generateGroupAuth(
    options.groupPublicParamsHex,
    options.authCredentialPresentationHex
  );

  const response = await _ajax({
    basicAuth,
    call: 'groups',
    contentType: 'application/x-protobuf',
    host: 'storageService',
    disableSessionResumption: true,
    httpType: 'GET',
    responseType: 'bytes',
  });

  return Proto.GroupResponse.decode(response);
}

export async function getGroupFromLink(
  inviteLinkPassword: string | undefined,
  auth: GroupCredentialsType
): Promise<Proto.GroupJoinInfo> {
  const basicAuth = generateGroupAuth(
    auth.groupPublicParamsHex,
    auth.authCredentialPresentationHex
  );
  const safeInviteLinkPassword = inviteLinkPassword
    ? toWebSafeBase64(inviteLinkPassword)
    : undefined;

  const response = await _ajax({
    basicAuth,
    call: 'groupsViaLink',
    contentType: 'application/x-protobuf',
    host: 'storageService',
    disableSessionResumption: true,
    httpType: 'GET',
    responseType: 'bytes',
    urlParameters: safeInviteLinkPassword,
    redactUrl: _createRedactor(safeInviteLinkPassword),
  });

  return Proto.GroupJoinInfo.decode(response);
}

export async function modifyGroup(
  changes: Proto.GroupChange.Actions.Params,
  options: GroupCredentialsType,
  inviteLinkBase64?: string
): Promise<Proto.GroupChangeResponse.Params> {
  const basicAuth = generateGroupAuth(
    options.groupPublicParamsHex,
    options.authCredentialPresentationHex
  );
  const data = Proto.GroupChange.Actions.encode(changes);
  const safeInviteLinkPassword = inviteLinkBase64
    ? toWebSafeBase64(inviteLinkBase64)
    : undefined;

  const response = await _ajax({
    basicAuth,
    call: 'groups',
    contentType: 'application/x-protobuf',
    data,
    host: 'storageService',
    disableSessionResumption: true,
    httpType: 'PATCH',
    responseType: 'bytes',
    urlParameters: safeInviteLinkPassword
      ? `?inviteLinkPassword=${safeInviteLinkPassword}`
      : undefined,
    redactUrl: safeInviteLinkPassword
      ? _createRedactor(safeInviteLinkPassword)
      : undefined,
  });

  return Proto.GroupChangeResponse.decode(response);
}

export async function getGroupLog(
  options: GetGroupLogOptionsType,
  credentials: GroupCredentialsType
): Promise<GroupLogResponseType> {
  const basicAuth = generateGroupAuth(
    credentials.groupPublicParamsHex,
    credentials.authCredentialPresentationHex
  );

  const {
    startVersion,
    includeFirstState,
    includeLastState,
    maxSupportedChangeEpoch,
    cachedEndorsementsExpiration,
  } = options;

  // If we don't know starting revision - fetch it from the server
  if (startVersion === undefined) {
    const { data: joinedData } = await _ajax({
      basicAuth,
      call: 'groupJoinedAtVersion',
      contentType: 'application/x-protobuf',
      host: 'storageService',
      disableSessionResumption: true,
      httpType: 'GET',
      responseType: 'byteswithdetails',
    });

    const { joinedAtVersion } = Proto.Member.decode(joinedData);

    return getGroupLog(
      {
        ...options,
        startVersion: joinedAtVersion ?? 0,
      },
      credentials
    );
  }

  const withDetails = await _ajax({
    basicAuth,
    call: 'groupLog',
    contentType: 'application/x-protobuf',
    host: 'storageService',
    disableSessionResumption: true,
    httpType: 'GET',
    responseType: 'byteswithdetails',
    headers: {
      'Cached-Send-Endorsements': String(cachedEndorsementsExpiration ?? 0),
    },
    urlParameters:
      `/${startVersion}?` +
      `includeFirstState=${includeFirstState}&` +
      `includeLastState=${includeLastState}&` +
      `maxSupportedChangeEpoch=${maxSupportedChangeEpoch}`,
  });
  const { data, response } = withDetails;
  const changes = Proto.GroupChanges.decode(data);
  const { groupSendEndorsementsResponse } = changes;

  if (response && response.status === 206) {
    const range = response.headers.get('Content-Range');
    const match = PARSE_GROUP_LOG_RANGE_HEADER.exec(range || '');

    // oxlint-disable-next-line typescript/no-non-null-assertion
    const start = match ? parseInt(match[1]!, 10) : undefined;
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const end = match ? parseInt(match[2]!, 10) : undefined;
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const currentRevision = match ? parseInt(match[3]!, 10) : undefined;

    if (
      match &&
      isNumber(start) &&
      isNumber(end) &&
      isNumber(currentRevision)
    ) {
      return {
        paginated: true,
        changes,
        start,
        end,
        currentRevision,
        groupSendEndorsementsResponse,
      };
    }
  }

  return {
    paginated: false,
    changes,
    groupSendEndorsementsResponse,
  };
}

export async function getSubscription(
  subscriberId: Uint8Array<ArrayBuffer>
): Promise<SubscriptionResponseType> {
  const formattedId = toWebSafeBase64(Bytes.toBase64(subscriberId));
  return _ajax({
    host: 'chatService',
    call: 'subscriptions',
    httpType: 'GET',
    urlParameters: `/${formattedId}`,
    responseType: 'json',
    unauthenticated: true,
    accessKey: undefined,
    groupSendToken: undefined,
    redactUrl: _createRedactor(formattedId),
    zodSchema: subscriptionResponseSchema,
  });
}

export async function getHasSubscription(
  subscriberId: Uint8Array<ArrayBuffer>
): Promise<boolean> {
  const data = await getSubscription(subscriberId);
  if (!data.subscription) {
    return false;
  }
  return data.subscription.active;
}

export function getProvisioningConnection(
  listener: ProvisioningConnectionListener,
  timeout: number
): Promise<ProvisioningConnection> {
  return socketManager.getProvisioningConnection(listener, timeout);
}

export async function cdsLookup({
  e164s,
  acisAndAccessKeys = [],
  returnAcisWithoutUaks,
}: CdsLookupOptionsType): Promise<CDSResponseType> {
  return cds.request({
    e164s,
    acisAndAccessKeys,
    returnAcisWithoutUaks,
  });
}

export async function deleteAccount(): Promise<void> {
  // Not retried: the server drops the connection when it deletes the account.
  const chat = await socketManager.getAuthenticatedApi();
  await chat.deleteAccount();
}

const authSchema = z.object({
  username: z.string(),
  password: z.string(),
});
export type AuthType = z.infer<typeof authSchema>;

async function getBackupAuth(): Promise<AuthType> {
  return _ajax({
    host: 'chatService',
    call: 'backupAuth',
    httpType: 'GET',
    zodSchema: authSchema,
    responseType: 'json',
  });
}

export type RestoreResponseType = Readonly<
  | {
      success: false;
      error: 'missing';
    }
  | {
      success: false;
      error: 'pin-incorrect';
      triesRemaining: number;
    }
  | {
      success: true;
      data: Uint8Array<ArrayBuffer>;
      triesRemaining: number;
    }
>;

export async function restoreFromSVR2(
  options: { pin: string },
  getAuth = getBackupAuth
): Promise<RestoreResponseType> {
  const logId = 'restoreFromSVR2';

  if (window.SignalCI) {
    log.info(`${logId}: Running under CI; using stored response`);
    const response = window.SignalCI.getSVR2RestoreResponse();
    if (!response) {
      throw new Error(`${logId}: No response saved before restoring under CI`);
    }
    return response;
  }

  const auth = await getAuth();
  const svr2 = libsignalNet.svr2(auth);
  const pinData = Bytes.fromString(options.pin);

  try {
    const { masterKey, triesRemaining } = await svr2.restore({
      normalizedPin: pinData,
    });
    return {
      success: true,
      data: masterKey,
      triesRemaining,
    };
  } catch (error) {
    if (error instanceof LibSignalErrorBase) {
      if (error.is(ErrorCode.SvrDataMissing)) {
        return {
          success: false,
          error: 'missing',
        };
      }
      if (error.is(ErrorCode.SvrRestoreFailed)) {
        return {
          success: false,
          error: 'pin-incorrect',
          triesRemaining: error.triesRemaining,
        };
      }
    }

    throw error;
  }
}

export async function deleteFromSVR2(getAuth = getBackupAuth): Promise<void> {
  if (window.SignalCI) {
    log.info('deleteFromSVR2: Returning early under CI');
    return;
  }

  const auth = await getAuth();
  const svr2 = libsignalNet.svr2(auth);

  await svr2.delete();
}

const MAX_SVR2_TRIES = 10;
const MAX_STORE_ATTEMPTS = 3;

export type StoreParameters = {
  pin: string;
  data: Uint8Array<ArrayBuffer>;
  sessionData?: Uint8Array<ArrayBuffer>;
};
type StoreResponse =
  | { success: true }
  | {
      success: false;
      sessionData: Uint8Array<ArrayBuffer> | undefined;
    };

export async function storeWithSVR2(
  options: StoreParameters,
  getAuth = getBackupAuth
): Promise<StoreResponse> {
  const logId = 'storeWithSVR2';

  if (window.SignalCI) {
    log.info(`${logId}: Running under CI; saving data`);
    window.SignalCI.handleEvent('svrStore', {
      pin: options.pin,
      dataBase64: Bytes.toBase64(options.data),
    });
    return { success: true };
  }

  const auth = await getAuth();
  const svr2 = libsignalNet.svr2(auth);

  const { pin, data } = options;
  const pinData = Bytes.fromString(pin);

  log.info(`${logId}: startBackup...`);
  const session = await svr2.startBackup(
    { normalizedPin: pinData },
    data,
    MAX_SVR2_TRIES
  );

  let attempts = 1;

  // oxlint-disable-next-line no-constant-condition
  while (true) {
    try {
      log.info(`${logId}: finishBackup (attempt=${attempts})...`);
      // oxlint-disable-next-line no-await-in-loop
      await svr2.finishBackup(session);

      log.info(`${logId}: complete (attempt=${attempts})`);
      return {
        success: true,
      };
    } catch (error) {
      log.error(
        `${logId}: Failed to finish store, attempt ${attempts} of ${MAX_STORE_ATTEMPTS}`,
        toLogFormat(error)
      );

      if (attempts >= MAX_STORE_ATTEMPTS) {
        log.error(
          `${logId}: Failed after ${MAX_STORE_ATTEMPTS} to finish store`
        );
        return { success: false, sessionData: session.serialize() };
      }

      const duration = exponentialBackoffSleepTime(attempts, {
        firstBackoffs: [SECOND],
        multiplier: 3,
        maxBackoffTime: SECOND * 30,
      });
      // oxlint-disable-next-line no-await-in-loop
      await sleep(duration);

      attempts += 1;
    }
  }
}

const MAX_MIGRATE_ATTEMPTS = 3;

export async function migrateSVR2(
  options: StoreParameters,
  getAuth = getBackupAuth
): Promise<StoreResponse> {
  const logId = 'migrateSVR2';

  if (window.SignalCI) {
    log.info(`${logId}: Running under CI; saving data`);
    window.SignalCI.handleEvent('svrStore', options);
    return { success: true };
  }

  const auth = await getAuth();
  const svr2 = libsignalNet.svr2(auth);

  const { pin, data } = options;
  const pinData = Bytes.fromString(pin);

  let attempts = 0;
  let session: Svr2MigrationSession | undefined = options.sessionData
    ? Svr2MigrationSession.deserialize(options.sessionData)
    : undefined;

  // oxlint-disable-next-line no-constant-condition
  while (true) {
    try {
      attempts += 1;

      if (attempts >= MAX_MIGRATE_ATTEMPTS) {
        log.error(
          `${logId}: failed after ${MAX_MIGRATE_ATTEMPTS} to finish migration`
        );
        return { success: false, sessionData: session?.serialize() };
      }

      log.info(`${logId}: migrating, attempts=${attempts}...`);

      // oxlint-disable-next-line no-await-in-loop
      session = await svr2.migrate(
        { normalizedPin: pinData },
        data,
        MAX_SVR2_TRIES
      );

      if (session.isComplete()) {
        log.info(`${logId}: complete (attempt=${attempts})`);
        return {
          success: true,
        };
      }

      const duration = exponentialBackoffSleepTime(attempts, {
        firstBackoffs: [SECOND * 2],
        multiplier: 3,
        maxBackoffTime: SECOND * 30,
      });

      log.info(
        `${logId}: not complete; waiting ${duration}ms then trying again; (attempts=${attempts})...`
      );

      // oxlint-disable-next-line no-await-in-loop
      await sleep(duration);
    } catch (error) {
      log.error(
        `${logId}: error during migration; attempt ${attempts} of ${MAX_MIGRATE_ATTEMPTS}: `,
        toLogFormat(error)
      );
    }
  }
}

const onIncorrectHeadersFromStorageService = throttle(
  () => {
    if (!isProduction(window.getVersion())) {
      window.reduxActions.toast.showToast({
        toastType: ToastType.InvalidStorageServiceHeaders,
      });
    }
  },
  5 * MINUTE,
  { trailing: false }
);
