// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  AudioDevice,
  AudioDeviceList,
  CallId,
  CallSettings,
  CallSummary,
  DeviceId,
  GroupCallObserver,
  GroupCallSvcConfig,
  NonWindowsDefaultAudioDevice,
  PeekInfo,
  UserId,
  VideoFrameSource,
  VideoRequest,
  WindowsDefaultAudioDevices,
} from '@signalapp/ringrtc';
import {
  AnswerMessage,
  BusyMessage,
  Call,
  CallingMessage,
  CallMessageUrgency,
  CallLinkRootKey,
  CallLogLevel,
  CallState,
  CallEndReason,
  CallRejectReason,
  ConnectionState,
  DataMode,
  JoinState,
  HttpMethod,
  GroupCall,
  GroupMemberInfo,
  HangupMessage,
  HangupType,
  IceCandidateMessage,
  OfferMessage,
  OfferType,
  OpaqueMessage,
  RingCancelReason,
  RingRTC,
  RingUpdate,
  GroupCallKind,
  SpeechEvent,
  cleanAudioDeviceForLogging,
  cleanAudioDeviceListForLogging,
  truncateForLogging,
} from '@signalapp/ringrtc';
import * as muteStateChange from '@signalapp/mute-state-change';
import lodash from 'lodash';
import type { CallLinkAuthCredentialPresentation } from '@signalapp/libsignal-client/zkgroup.js';
import {
  CallLinkSecretParams,
  CreateCallLinkCredentialRequestContext,
  CreateCallLinkCredentialResponse,
  GenericServerPublicParams,
  ServerPublicParams,
} from '@signalapp/libsignal-client/zkgroup.js';
import { Aci } from '@signalapp/libsignal-client';
import {
  CanvasVideoRenderer,
  GumVideoCapturer,
} from '../calling/VideoSupport.preload.ts';
import type {
  GumVideoCaptureOptions,
  SizeCallbackType,
} from '../calling/VideoSupport.preload.ts';
import type {
  ActionsType as CallingReduxActionsType,
  GroupCallParticipantInfoType,
  GroupCallPeekInfoType,
} from '../state/ducks/calling.preload.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import { getConversationCallMode } from '../util/getConversationCallMode.std.ts';
import { isMe } from '../util/whatTypeOfConversation.dom.ts';
import { getAbsoluteTempPath } from '../util/migrations.preload.ts';
import { isKnownProtoEnumMember } from '../util/isKnownProtoEnumMember.std.ts';
import type {
  AvailableIODevicesType,
  IceServerType,
  IceServerCacheType,
  MediaDeviceSettings,
  PresentedSource,
  AudioDevicePref,
} from '../types/Calling.std.ts';
import {
  CallEndedReason,
  GroupCallConnectionState,
  GroupCallJoinState,
  ScreenShareStatus,
  getDefaultAudioPreference,
  getEmptyAudioDeviceList,
} from '../types/Calling.std.ts';
import { CallMode, LocalCallEvent } from '../types/CallDisposition.std.ts';
import {
  findBestMatchingAudioDevice,
  findBestMatchingCameraId,
} from '../calling/findBestMatchingDevice.std.ts';
import { normalizeAci } from '../util/normalizeAci.std.ts';
import { isAciString } from '../util/isAciString.std.ts';
import * as Errors from '../types/errors.std.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import * as Bytes from '../Bytes.std.ts';
import { uuidToBytes, bytesToUuid } from '../util/uuidToBytes.std.ts';
import { drop } from '../util/drop.std.ts';
import { dropNull } from '../util/dropNull.std.ts';
import { getOwn } from '../util/getOwn.std.ts';
import * as durations from '../util/durations/index.std.ts';
import { clearTimeoutIfNecessary } from '../util/clearTimeoutIfNecessary.std.ts';
import { fetchMembershipProof, getMembershipList } from '../groups.preload.ts';
import type { ProcessedEnvelope } from '../textsecure/Types.d.ts';
import type { GetIceServersResultType } from '../textsecure/WebAPI.preload.ts';
import {
  callLinkCreateAuth,
  getIceServers,
  makeSfuRequest,
} from '../textsecure/WebAPI.preload.ts';
import { missingCaseError } from '../util/missingCaseError.std.ts';
import { getNotifyWhileMutedForConversation } from '../util/notifyWhileMuted.dom.ts';
import { normalizeGroupCallTimestamp } from '../util/ringrtc/normalizeGroupCallTimestamp.std.ts';
import { requestCameraPermissions } from '../util/callingPermissions.dom.ts';
import {
  AUDIO_LEVEL_INTERVAL_MS,
  REQUESTED_VIDEO_WIDTH,
  REQUESTED_VIDEO_HEIGHT,
  REQUESTED_VIDEO_FRAMERATE,
  REQUESTED_GROUP_VIDEO_WIDTH,
  REQUESTED_GROUP_VIDEO_HEIGHT,
  REQUESTED_SCREEN_SHARE_WIDTH,
  REQUESTED_SCREEN_SHARE_HEIGHT,
  REQUESTED_SCREEN_SHARE_FRAMERATE,
  SVC_DEFAULT_MODE,
  SVC_DEFAULT_MODE_FOR_SCREENSHARE,
} from '../calling/constants.std.ts';
import { callingMessageToProto } from '../util/callingMessageToProto.node.ts';
import { requestMicrophonePermissions } from '../util/requestMicrophonePermissions.dom.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import {
  notificationService,
  NotificationSetting,
  FALLBACK_NOTIFICATION_TITLE,
  shouldSaveNotificationAvatarToDisk,
} from './notifications.dom.ts';
import { createLogger } from '../logging/log.std.ts';
import { assertDev, strictAssert } from '../util/assert.std.ts';
import {
  formatLocalDeviceState,
  formatPeekInfo,
  getPeerIdFromConversation,
  getCallDetailsFromEndedDirectCall,
  getCallEventDetails,
  getLocalCallEventFromJoinState,
  getLocalCallEventFromDirectCall,
  getCallDetailsFromDirectCall,
  getCallDetailsFromGroupCallMeta,
  updateCallHistoryFromLocalEvent,
  getGroupCallMeta,
  getCallIdFromRing,
  getLocalCallEventFromRingUpdate,
  convertJoinState,
  updateAdhocCallHistory,
  getCallIdFromEra,
  getCallDetailsForAdhocCall,
  isGroupCallHistoryWithUnknownCreator,
} from '../util/callDisposition.preload.ts';
import { isNormalNumber } from '../util/isNormalNumber.std.ts';
import type { AciString, ServiceIdString } from '../types/ServiceId.std.ts';
import { isServiceIdString, isPniString } from '../types/ServiceId.std.ts';
import { NotificationType } from '../types/notifications.std.ts';
import { isSignalConnection } from '../util/getSignalConnections.dom.ts';
import { toAdminKeyBytes } from '../util/callLinks.std.ts';
import {
  getRoomIdFromRootKey,
  callLinkRestrictionsToRingRTC,
  callLinkStateFromRingRTC,
} from '../util/callLinksRingrtc.node.ts';
import { getCallLinkAuthCredentialPresentation } from '../util/callLinks/zkgroup.preload.ts';
import {
  conversationJobQueue,
  conversationQueueJobEnum,
} from '../jobs/conversationJobQueue.preload.ts';
import type { CallLinkType, CallLinkStateType } from '../types/CallLink.std.ts';
import { CallLinkRestrictions } from '../types/CallLink.std.ts';
import { getConversationIdForLogging } from '../util/idForLogging.dom.ts';
import { sendCallLinkUpdateSync } from '../util/sendCallLinkUpdateSync.preload.ts';
import { createIdenticon } from '../util/createIdenticon.preload.tsx';
import { getColorForCallLink } from '../util/getColorForCallLink.std.ts';
import { sleep } from '../util/sleep.std.ts';
import OS from '../util/os/osPreload.dom.ts';
import { signalProtocolStore } from '../SignalProtocolStore.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { onUserChanged } from '../textsecure/storage/User.std.ts';
import { CallQualitySurvey } from '../types/CallQualitySurvey.std.ts';
import {
  isCallFailure,
  shouldShowCallQualitySurvey,
} from '../util/callQualitySurvey.std.ts';
import * as RemoteConfig from '../RemoteConfig.std.ts';
import { isAlpha, isBeta, isProduction } from '../util/version.std.ts';
import { parseIntOrThrow } from '../util/parseIntOrThrow.std.ts';

const { i18n } = window.SignalContext;

const { uniqBy, noop, compact } = lodash;

const log = createLogger('calling');
const ringrtcLog = createLogger('@signalapp/ringrtc');

const { wasGroupCallRingPreviouslyCanceled } = DataReader;
const {
  processGroupCallRingCancellation,
  cleanExpiredGroupCallRingCancellations,
} = DataWriter;

const RINGRTC_HTTP_METHOD_TO_OUR_HTTP_METHOD = new Map<
  HttpMethod,
  'GET' | 'PUT' | 'POST' | 'DELETE'
>([
  [HttpMethod.Get, 'GET'],
  [HttpMethod.Put, 'PUT'],
  [HttpMethod.Post, 'POST'],
  [HttpMethod.Delete, 'DELETE'],
]);

const CLEAN_EXPIRED_GROUP_CALL_RINGS_INTERVAL = 10 * durations.MINUTE;
const OUTGOING_SIGNALING_WAIT = 15 * durations.SECOND;
const CALL_QUALITY_SURVEY_DELAY = 2.5 * durations.SECOND;

const ICE_SERVER_IS_IP_LIKE = /(turn|turns|stun):[.\d]+/;

// We send group call update messages to tell other clients to peek, which triggers
//   notifications, timeline messages, big green "Join" buttons, and so on. This enum
//   represents the three possible states we can be in. This helps ensure that we don't
//   send an update on disconnect if we never sent one when we joined.
enum GroupCallUpdateMessageState {
  SentNothing,
  SentJoin,
  SentLeft,
}

type CallingReduxInterface = Pick<
  CallingReduxActionsType,
  | 'callStateChange'
  | 'cancelIncomingGroupCallRing'
  | 'cancelPresenting'
  | 'declineCall'
  | 'directCallAudioLevelsChange'
  | 'groupCallAudioLevelsChange'
  | 'groupCallEnded'
  | 'groupCallRaisedHandsChange'
  | 'groupCallStateChange'
  | 'joinedAdhocCall'
  | 'receiveGroupCallReactions'
  | 'receiveIncomingDirectCall'
  | 'receiveIncomingGroupCall'
  | 'refreshIODevices'
  | 'remoteAudioChange'
  | 'remoteSharingScreenChange'
  | 'remoteVideoChange'
  | 'sendGroupCallRaiseHand'
  | 'startCallingLobby'
  | 'startCallLinkLobby'
  | 'startCallLinkLobbyByRoomId'
  | 'peekNotConnectedGroupCall'
  | 'setSuggestLowerHand'
  | 'setLocalAudio'
  | 'setMutedBy'
  | 'onObservedRemoteMute'
> & {
  areAnyCallsActiveOrRinging: () => boolean;
};

export type SetPresentingOptionsType = Readonly<{
  conversationId: string;
  mediaStream?: MediaStream;
  source?: PresentedSource;
  callLinkRootKey?: string;
}>;

function getIncomingCallNotification(): boolean {
  return itemStorage.get('incoming-call-notification', true);
}
function getAlwaysRelayCalls(): boolean {
  return itemStorage.get('always-relay-calls', false);
}

function getPreferredAudioInputDevice(): AudioDevicePref {
  const stored = itemStorage.get('preferred-audio-input-device');
  if (stored != null) {
    return stored;
  }
  return getDefaultAudioPreference(OS.isWindows());
}

async function setPreferredAudioInputDevice(
  device: AudioDevicePref
): Promise<void> {
  await itemStorage.put('preferred-audio-input-device', device);
}

function getPreferredAudioOutputDevice(): AudioDevicePref {
  const stored = itemStorage.get('preferred-audio-output-device');
  if (stored != null) {
    return stored;
  }
  return getDefaultAudioPreference(OS.isWindows());
}

async function setPreferredAudioOutputDevice(
  device: AudioDevicePref
): Promise<void> {
  await itemStorage.put('preferred-audio-output-device', device);
}

function getPreferredVideoInputDevice(): string | null {
  return itemStorage.get('preferred-video-input-device') ?? null;
}
async function setPreferredVideoInputDevice(device: string): Promise<void> {
  await itemStorage.put('preferred-video-input-device', device);
}

function cleanPrefForLogging(pref: AudioDevicePref): string {
  if (pref.type === 'specificDevice') {
    return truncateForLogging(pref.device.name);
  }
  return pref.type;
}

function cleanForLogging(settings?: MediaDeviceSettings): unknown {
  if (!settings) {
    return settings;
  }

  return {
    availableCameras: settings.availableCameras.map(camera => {
      const { deviceId, kind, label, groupId } = camera;
      return {
        deviceId,
        kind,
        label: truncateForLogging(label),
        groupId,
      };
    }),
    availableMicrophones: cleanAudioDeviceListForLogging(
      settings.availableMicrophones
    ),
    availableSpeakers: cleanAudioDeviceListForLogging(
      settings.availableSpeakers
    ),
    selectedMicrophone: cleanPrefForLogging(settings.selectedMicrophone),
    selectedSpeaker: cleanPrefForLogging(settings.selectedSpeaker),
    selectedCamera: settings.selectedCamera,
  };
}

function maybeShowCallQualitySurvey(
  summary: CallSummary,
  callType: CallQualitySurvey.CallType
): void {
  const lastSurveyTime = itemStorage.get('lastCallQualitySurveyTime') ?? null;
  const lastFailureSurveyTime =
    itemStorage.get('lastCallQualityFailureSurveyTime') ?? null;
  const cqsTestMode = itemStorage.get('cqsTestMode') ?? false;
  const ourE164 = itemStorage.user.getOptionalNumber();

  if (
    !shouldShowCallQualitySurvey({
      callSummary: summary,
      lastSurveyTime,
      lastFailureSurveyTime,
      e164: ourE164,
      cqsTestMode,
    })
  ) {
    return;
  }

  drop(itemStorage.put('lastCallQualitySurveyTime', Date.now()));
  if (isCallFailure(summary.callEndReasonText)) {
    drop(itemStorage.put('lastCallQualityFailureSurveyTime', Date.now()));
  }

  setTimeout(() => {
    window.reduxActions.calling.showCallQualitySurvey({
      callSummary: summary,
      callType,
    });
  }, CALL_QUALITY_SURVEY_DELAY);
}

function protoOfferTypeToCalling(
  offer: Proto.CallMessage.Offer['type']
): OfferType {
  if (!isKnownProtoEnumMember(Proto.CallMessage.Offer.Type, offer)) {
    return OfferType.AudioCall;
  }

  const { Type } = Proto.CallMessage.Offer;
  switch (offer) {
    case Type.OFFER_AUDIO_CALL:
      return OfferType.AudioCall;
    case Type.OFFER_VIDEO_CALL:
      return OfferType.VideoCall;
    default:
      throw missingCaseError(offer);
  }
}

function protoHangupTypeToCalling(
  hangup: Proto.CallMessage.Hangup['type']
): HangupType {
  if (!isKnownProtoEnumMember(Proto.CallMessage.Hangup.Type, hangup)) {
    return HangupType.Normal;
  }

  const { Type } = Proto.CallMessage.Hangup;
  switch (hangup) {
    case Type.HANGUP_NORMAL:
      return HangupType.Normal;
    case Type.HANGUP_ACCEPTED:
      return HangupType.Accepted;
    case Type.HANGUP_DECLINED:
      return HangupType.Declined;
    case Type.HANGUP_BUSY:
      return HangupType.Busy;
    case Type.HANGUP_NEED_PERMISSION:
      return HangupType.NeedPermission;
    default:
      throw missingCaseError(hangup);
  }
}

function protoToCallingMessage({
  offer,
  answer,
  iceUpdate,
  busy,
  hangup,
  destinationDeviceId,
  opaque,
}: Proto.CallMessage): CallingMessage {
  const newIceCandidates: Array<IceCandidateMessage> = [];
  if (iceUpdate) {
    iceUpdate.forEach(candidate => {
      if (candidate.id && candidate.opaque) {
        newIceCandidates.push(
          new IceCandidateMessage(candidate.id, candidate.opaque)
        );
      }
    });
  }

  return {
    offer:
      offer && offer.id && offer.opaque
        ? new OfferMessage(
            offer.id,
            protoOfferTypeToCalling(offer.type),
            offer.opaque
          )
        : undefined,
    answer:
      answer && answer.id && answer.opaque
        ? new AnswerMessage(answer.id, answer.opaque)
        : undefined,
    iceCandidates: newIceCandidates.length > 0 ? newIceCandidates : undefined,
    busy: busy && busy.id ? new BusyMessage(busy.id) : undefined,
    hangup:
      hangup && hangup.id
        ? new HangupMessage(
            hangup.id,
            protoHangupTypeToCalling(hangup.type),
            hangup.deviceId || 0
          )
        : undefined,
    destinationDeviceId: dropNull(destinationDeviceId),
    opaque: opaque
      ? {
          data: opaque.data ? opaque.data : undefined,
        }
      : undefined,
  };
}

export type NotifyScreenShareStatusOptionsType = Readonly<
  {
    conversationId?: string;
    isPresenting: boolean;
  } & (
    | {
        callMode: CallMode.Direct;
        callState: CallState;
      }
    | {
        callMode: CallMode.Group | CallMode.Adhoc;
        connectionState: GroupCallConnectionState;
      }
  )
>;

async function ensureSystemPermissions({
  hasLocalVideo,
  hasLocalAudio,
}: {
  hasLocalVideo: boolean;
  hasLocalAudio: boolean;
}): Promise<void> {
  if (hasLocalAudio) {
    // oxlint-disable-next-line typescript/await-thenable
    await window.reduxActions.globalModals.ensureSystemMediaPermissions(
      'microphone',
      'call'
    );
  }
  if (hasLocalVideo) {
    // oxlint-disable-next-line typescript/await-thenable
    await window.reduxActions.globalModals.ensureSystemMediaPermissions(
      'camera',
      'call'
    );
  }
}

async function checkCameraPermission(): Promise<boolean> {
  // If user never went through on boarding, the value is going to be
  // `undefined` and we should ask for permissions. If it is explicitly `false`
  // camera is intentionally not available.
  const cameraPermission = await window.IPC.getMediaCameraPermissions();
  if (cameraPermission === false) {
    return false;
  }
  const status = await window.IPC.getMediaAccessStatus('camera');
  return status !== 'denied';
}

function getLogId(
  options:
    | {
        source: string;
        additional?: string;
        conversationId: string | undefined;
      }
    | {
        source: string;
        additional?: string;
        conversation: ConversationModel | undefined;
      }
    | {
        source: string;
        additional?: string;
        conversationType: ConversationType | undefined;
      }
): string {
  const { source, additional } = options;
  let idForLogging: string;

  if ('conversationId' in options) {
    idForLogging =
      window.ConversationController.get(
        options.conversationId
      )?.idForLogging() ?? 'not found';
  } else if ('conversation' in options) {
    idForLogging = options.conversation?.idForLogging() ?? 'not found';
  } else {
    const { conversationType } = options;
    idForLogging = conversationType
      ? getConversationIdForLogging(conversationType)
      : 'not found';
  }

  const additionalText = additional ? `/${additional}` : '';

  return `${source}(${idForLogging}${additionalText})`;
}

const DIRECT_CALL_OPTIONS: GumVideoCaptureOptions = {
  maxWidth: REQUESTED_VIDEO_WIDTH,
  maxHeight: REQUESTED_VIDEO_HEIGHT,
  maxFramerate: REQUESTED_VIDEO_FRAMERATE,
};

const GROUP_CALL_OPTIONS: GumVideoCaptureOptions = {
  maxWidth: REQUESTED_GROUP_VIDEO_WIDTH,
  maxHeight: REQUESTED_GROUP_VIDEO_HEIGHT,
  maxFramerate: REQUESTED_VIDEO_FRAMERATE,
};

export type SetLocalPreviewContainerType = {
  container: HTMLDivElement | undefined;
  sizeCallback: SizeCallbackType | undefined;
};

type GroupCallWithIncomingAudioMute = GroupCall & {
  setIncomingAudioMuted(demuxId: number, muted: boolean): void;
};

// Muting a participant on this device only needs a RingRTC build that has
// GroupCall#setIncomingAudioMuted. The published @signalapp/ringrtc doesn't,
// so check before using it.
function supportsIncomingAudioMute(
  groupCall: GroupCall
): groupCall is GroupCallWithIncomingAudioMute {
  return (
    typeof (groupCall as Partial<GroupCallWithIncomingAudioMute>)
      .setIncomingAudioMuted === 'function'
  );
}

type GroupCallWithIncomingAudioVolume = GroupCall & {
  setIncomingAudioVolume(demuxId: number, volume: number): void;
};

// Same for changing a participant's volume on this device only, with
// GroupCall#setIncomingAudioVolume.
function supportsIncomingAudioVolume(
  groupCall: GroupCall
): groupCall is GroupCallWithIncomingAudioVolume {
  return (
    typeof (groupCall as Partial<GroupCallWithIncomingAudioVolume>)
      .setIncomingAudioVolume === 'function'
  );
}

class CallingClass {
  readonly #videoCapturer: GumVideoCapturer;
  readonly videoRenderer: CanvasVideoRenderer;

  #localPreviewContainer: HTMLDivElement | undefined;
  #localPreview: HTMLVideoElement | undefined;
  #reduxInterface?: CallingReduxInterface;
  #_sfuUrl?: string;

  public get sfuUrl(): string | undefined {
    return itemStorage.get('sfuUrl') ?? this.#_sfuUrl;
  }

  public _iceServerOverride?: GetIceServersResultType | string;

  // A cache to limit requests for relay servers.
  #iceServersCache: IceServerCacheType | undefined;

  #mediaDeviceSettings?: MediaDeviceSettings;
  #appliedCameraId: string | undefined;
  #appliedMicrophoneId: string | undefined;
  #appliedSpeakerId: string | undefined;
  #deviceReselectionTimer?: NodeJS.Timeout;
  #callsLookup: { [key: string]: Call | GroupCall };

  #cameraEnabled = false;

  readonly #registeredAssets = new Map<string, boolean>();

  // Send our profile key to other participants in call link calls to ensure they
  // can see our profile info. Only send once per aci until the next app start.
  readonly #sendProfileKeysForAdhocCallCache: Set<AciString>;

  // Participants whose audio is muted on this device only, by call. Keyed by
  // ACI so the mute survives a participant rejoining with a new demux ID.
  readonly #locallyMutedAcisByCall = new Map<string, Set<AciString>>();
  // The demux IDs that RingRTC currently has muted locally, by call.
  readonly #appliedLocalAudioMutesByCall = new Map<string, Set<number>>();
  // Participants whose volume is changed on this device only, by call. Also
  // keyed by ACI. 1 is the original volume.
  readonly #localAudioVolumesByCall = new Map<string, Map<AciString, number>>();
  // The volumes that RingRTC currently has, by demux ID, by call.
  readonly #appliedLocalAudioVolumesByCall = new Map<
    string,
    Map<number, number>
  >();

  constructor() {
    this.#videoCapturer = new GumVideoCapturer();
    this.videoRenderer = new CanvasVideoRenderer();

    this.#callsLookup = {};
    this.#sendProfileKeysForAdhocCallCache = new Set();
  }

  initialize(reduxInterface: CallingReduxInterface, sfuUrl: string): void {
    this.#reduxInterface = reduxInterface;
    if (!reduxInterface) {
      throw new Error('CallingClass.initialize: Invalid uxActions.');
    }

    this.#_sfuUrl = sfuUrl;

    const smartFlushing = RemoteConfig.getValue(
      'desktop.calling.smartFlushing'
    );
    RingRTC.setConfig({
      field_trials: smartFlushing
        ? { 'WebRTC-Audio-NetEqSmartFlushing': smartFlushing }
        : undefined,
    });

    RingRTC.handleOutgoingSignaling = this.#handleOutgoingSignaling.bind(this);
    RingRTC.handleIncomingCall = this.#handleIncomingCall.bind(this);
    RingRTC.handleStartCall = this.#handleStartCall.bind(this);
    RingRTC.handleOutputDeviceChanged =
      this.#handleOutputDeviceChanged.bind(this);
    RingRTC.handleInputDeviceChanged =
      this.#handleInputDeviceChanged.bind(this);
    RingRTC.handleSettleStartPlayback =
      this.#handleSettleStartPlayback.bind(this);
    RingRTC.handleSettleStartRecording =
      this.#handleSettleStartRecording.bind(this);
    RingRTC.handleRejectedIncomingCallRequest =
      this.#handleRejectedIncomingCallRequest.bind(this);
    RingRTC.handleLogMessage = this.#handleLogMessage.bind(this);
    RingRTC.handleSendHttpRequest = this.#handleSendHttpRequest.bind(this);
    RingRTC.handleSendCallMessage = this.#handleSendCallMessage.bind(this);
    RingRTC.handleSendCallMessageToGroup =
      this.#handleSendCallMessageToGroup.bind(this);
    RingRTC.handleGroupCallRingUpdate =
      this.#handleGroupCallRingUpdate.bind(this);

    this.#attemptToGiveOurServiceIdToRingRtc();
    onUserChanged(() => {
      this.#attemptToGiveOurServiceIdToRingRtc();
    });

    window.IPC.onStopScreenShare(() => {
      reduxInterface.cancelPresenting();
    });

    drop(this.#cleanExpiredGroupCallRingsAndLoop());
    drop(this.cleanupStaleRingingCalls());

    if (process.platform === 'darwin') {
      drop(this.#enumerateMediaDevices());
    }

    // This has effect only on macOS >= 14.0
    muteStateChange.subscribe(isMuted => {
      log.info(`muteState notification: isMuted=${isMuted}`);

      // Immediately mute all calls
      for (const call of Object.values(this.#callsLookup)) {
        call.setOutgoingAudioMuted(isMuted);
      }

      // Trigger UI update
      reduxInterface.setLocalAudio({ enabled: !isMuted, isUIOnly: true });
    });
  }

  #attemptToGiveOurServiceIdToRingRtc(): void {
    const ourAci = itemStorage.user.getAci();
    if (!ourAci) {
      // This can happen if we're not linked. It's okay if we hit this case.
      return;
    }

    RingRTC.setSelfUuid(uuidToBytes(ourAci));
  }

  async startCallingLobby({
    conversation,
    hasLocalAudio,
    preferLocalVideo,
  }: Readonly<{
    conversation: Readonly<ConversationType>;
    hasLocalAudio: boolean;
    preferLocalVideo: boolean;
  }>): Promise<
    | undefined
    | ({ hasLocalAudio: boolean; hasLocalVideo: boolean } & (
        | { callMode: CallMode.Direct }
        | {
            callMode: CallMode.Group;
            connectionState: GroupCallConnectionState;
            joinState: GroupCallJoinState;
            peekInfo?: GroupCallPeekInfoType;
            remoteParticipants: Array<GroupCallParticipantInfoType>;
          }
      ))
  > {
    const logId = getLogId({
      source: 'CallingClass.startCallingLobby',
      conversationType: conversation,
    });
    log.info(logId);

    const callMode = getConversationCallMode(conversation);
    switch (callMode) {
      case null:
        log.error(
          `${logId}: Conversation does not support calls, new call not allowed.`
        );
        return;
      case CallMode.Direct: {
        const conversationModel = window.ConversationController.get(
          conversation.id
        );
        if (
          !conversationModel ||
          !this.#getRemoteUserIdFromConversation(conversationModel)
        ) {
          log.error(
            `${logId}: Missing remote user identifier, new call not allowed.`
          );
          return;
        }
        break;
      }
      case CallMode.Group:
        break;
      case CallMode.Adhoc:
        log.error(
          `${logId}: not implemented for adhoc calls. Did you mean: startCallLinkLobby()?`
        );
        return;
      default:
        throw missingCaseError(callMode);
    }

    if (!this.#reduxInterface) {
      log.error(`${logId}: Missing uxActions, new call not allowed.`);
      return;
    }

    if (!this.#localDeviceId) {
      log.error(
        `${logId}: Missing local device identifier, new call not allowed.`
      );
      return;
    }

    const hasLocalVideo = preferLocalVideo && (await checkCameraPermission());

    const haveMediaPermissions = await this.#requestPermissions(hasLocalVideo);
    if (!haveMediaPermissions) {
      log.info(`${logId}: Permissions were denied, new call not allowed.`);
      return;
    }

    log.info(`${logId}: Starting lobby`);
    await ensureSystemPermissions({ hasLocalAudio, hasLocalVideo });
    muteStateChange.setIsMuted(!hasLocalAudio);

    // It's important that this function comes before any calls to
    //   `videoCapturer.enableCapture` or `videoCapturer.enableCaptureAndSend` because of
    //   a small RingRTC bug.
    //
    // If we tell RingRTC to start capturing video (with those methods or with
    //   `RingRTC.setPreferredDevice`, which also captures video) multiple times in quick
    //   succession, it will call the asynchronous `getUserMedia` twice. It'll save the
    //   results in the same variable, which means the first call can be overridden.
    //   Later, when we try to turn the camera off, we'll only disable the *second* result
    //   of `getUserMedia` and the camera will stay on.
    //
    // We get around this by `await`ing, making sure we're all done with `getUserMedia`,
    //   and then continuing.
    //
    // We should be able to move this below `this.connectGroupCall` once that RingRTC bug
    //   is fixed. See DESKTOP-1032.
    await this.#startDeviceReselectionTimer();

    const enableLocalCameraIfNecessary = hasLocalVideo
      ? () => drop(this.enableLocalCamera(callMode))
      : noop;

    switch (callMode) {
      case CallMode.Direct:
        // We could easily support this in the future if we need to.
        assertDev(
          hasLocalAudio,
          'Expected local audio to be enabled for direct call lobbies'
        );
        enableLocalCameraIfNecessary();

        drop(
          (async () => {
            try {
              await RingRTC.setMicrophoneWarmupEnabled(hasLocalAudio);
            } catch {
              // TODO: DESKTOP-10656: handle this error case
              log.error('failed to start audio warmup');
            }
          })()
        );

        log.info(`${logId}: Returning direct call`);
        return {
          callMode: CallMode.Direct,
          hasLocalAudio,
          hasLocalVideo,
        };
      case CallMode.Group: {
        if (
          !conversation.groupId ||
          !conversation.publicParams ||
          !conversation.secretParams
        ) {
          log.error(
            `${logId}: Conversation is missing required parameters. Cannot connect group call`
          );
          return;
        }
        const groupCall = this.connectGroupCall(conversation.id, {
          groupId: conversation.groupId,
          publicParams: conversation.publicParams,
          secretParams: conversation.secretParams,
        });

        log.info(`${logId}: setOutgoingAudioMuted(${!hasLocalAudio})`);
        groupCall.setOutgoingAudioMuted(!hasLocalAudio);
        log.info(`${logId}: setOutgoingVideoMuted(${!hasLocalVideo})`);
        groupCall.setOutgoingVideoMuted(!hasLocalVideo);

        drop(
          (async () => {
            try {
              await RingRTC.setMicrophoneWarmupEnabled(hasLocalAudio);
            } catch {
              // TODO: DESKTOP-10656: handle this error case
              log.error('failed to start audio warmup');
            }
          })()
        );

        enableLocalCameraIfNecessary();

        log.info(`${logId}: Returning group call`);
        return {
          callMode: CallMode.Group,
          ...this.#formatGroupCallForRedux(groupCall),
        };
      }
      default:
        throw missingCaseError(callMode);
    }
  }

  stopCallingLobby(conversationId?: string): void {
    const logId = getLogId({
      source: 'CallingClass.stopCallingLobby',
      conversationId,
    });
    log.info(logId);

    this.disableLocalVideo();
    this.#stopDeviceReselectionTimer();

    drop(
      (async () => {
        try {
          await RingRTC.setMicrophoneWarmupEnabled(false);
        } catch {
          // TODO: DESKTOP-10656: handle this error case
          // RingRTC doesn't yet surface failures stopping a stream, but it
          // might in future if that is useful
          // (As of Oct 2026, we would only expect failures here in cases where,
          //  for example, we had not actually started recording.)
          log.error('failed to stop audio warmup');
        }
      })()
    );

    if (conversationId) {
      this.#getGroupCall(conversationId)?.disconnect();
    }
  }

  async createCallLink(): Promise<CallLinkType> {
    strictAssert(
      this.sfuUrl,
      'createCallLink() missing SFU URL; not creating call link'
    );

    const { sfuUrl } = this;
    const userId = Aci.parseFromServiceIdString(
      itemStorage.user.getCheckedAci()
    );

    const rootKey = CallLinkRootKey.generate();
    const rootKeyBytes: Uint8Array<ArrayBuffer> = rootKey.bytes;
    const roomId = rootKey.deriveRoomId();
    const roomIdBytes: Uint8Array<ArrayBuffer> = roomId;
    const roomIdHex = Bytes.toHex(roomIdBytes);
    const logId = `createCallLink(${roomIdHex})`;

    log.info(`${logId}: Creating call link`);

    const adminKey = CallLinkRootKey.generateAdminPassKey();
    const adminKeyBytes: Uint8Array<ArrayBuffer> = adminKey;

    const context =
      CreateCallLinkCredentialRequestContext.forRoomId(roomIdBytes);
    const requestBase64 = Bytes.toBase64(context.getRequest().serialize());

    const { credential: credentialBase64 } =
      await callLinkCreateAuth(requestBase64);

    const response = new CreateCallLinkCredentialResponse(
      Bytes.fromBase64(credentialBase64)
    );

    const genericServerPublicParams = new GenericServerPublicParams(
      Bytes.fromBase64(window.getGenericServerPublicParams())
    );
    const credential = context.receive(
      response,
      userId,
      genericServerPublicParams
    );

    const secretParams = CallLinkSecretParams.deriveFromRootKey(rootKeyBytes);

    const credentialPresentation = credential
      .present(roomIdBytes, userId, genericServerPublicParams, secretParams)
      .serialize();
    const serializedPublicParams = secretParams.getPublicParams().serialize();

    const result = await RingRTC.createCallLink(
      sfuUrl,
      credentialPresentation,
      rootKey,
      adminKey,
      serializedPublicParams,
      CallLinkRestrictions.AdminApproval
    );

    if (!result.success) {
      const message = `Failed to create call link: ${result.errorStatusCode}`;
      log.error(`${logId}: ${message}`);
      throw new Error(message);
    }

    log.info(`${logId}: success`);
    const state = callLinkStateFromRingRTC(result.value);
    const maybeUpdatedRootKey = result.value.rootKey.toUnredactedString();

    const callLink: CallLinkType = {
      roomId: roomIdHex,
      rootKey: maybeUpdatedRootKey,
      adminKey: Bytes.toBase64(adminKeyBytes),
      storageNeedsSync: true,
      ...state,
    };

    drop(sendCallLinkUpdateSync(callLink));

    return callLink;
  }

  async deleteCallLink(callLink: CallLinkType): Promise<void> {
    strictAssert(
      this.sfuUrl,
      'createCallLink() missing SFU URL; not deleting call link'
    );

    const { sfuUrl } = this;
    const logId = `deleteCallLink(${callLink.roomId})`;
    log.info(logId);

    const callLinkRootKey = CallLinkRootKey.parse(callLink.rootKey);
    strictAssert(callLink.adminKey, 'Missing admin key');
    const callLinkAdminKey = toAdminKeyBytes(callLink.adminKey);
    const authCredentialPresentation =
      await getCallLinkAuthCredentialPresentation(callLinkRootKey);

    const result = await RingRTC.deleteCallLink(
      sfuUrl,
      authCredentialPresentation.serialize(),
      callLinkRootKey,
      callLinkAdminKey
    );

    if (!result.success) {
      if (result.errorStatusCode === 404) {
        log.info(`${logId}: Call link not found, already deleted`);
        return;
      }
      const message = `Failed to delete call link: ${result.errorStatusCode}`;
      log.error(`${logId}: ${message}`);
      throw new Error(message);
    }
  }

  async updateCallLinkName(
    callLink: CallLinkType,
    name: string
  ): Promise<CallLinkStateType> {
    strictAssert(
      this.sfuUrl,
      'updateCallLinkName() missing SFU URL; not update call link name'
    );
    const { sfuUrl } = this;
    const logId = `updateCallLinkName(${callLink.roomId})`;

    log.info(`${logId}: Updating call link name`);

    const callLinkRootKey = CallLinkRootKey.parse(callLink.rootKey);
    strictAssert(callLink.adminKey, 'Missing admin key');
    const callLinkAdminKey = toAdminKeyBytes(callLink.adminKey);
    const authCredentialPresentation =
      await getCallLinkAuthCredentialPresentation(callLinkRootKey);
    const result = await RingRTC.updateCallLinkName(
      sfuUrl,
      authCredentialPresentation.serialize(),
      callLinkRootKey,
      callLinkAdminKey,
      name
    );

    if (!result.success) {
      const message = `Failed to update call link name: ${result.errorStatusCode}`;
      log.error(`${logId}: ${message}`);
      throw new Error(message);
    }

    drop(sendCallLinkUpdateSync(callLink));

    log.info(`${logId}: success`);
    return callLinkStateFromRingRTC(result.value);
  }

  async updateCallLinkRestrictions(
    callLink: CallLinkType,
    restrictions: CallLinkRestrictions
  ): Promise<CallLinkStateType> {
    strictAssert(
      this.sfuUrl,
      'updateCallLinkRestrictions() missing SFU URL; not update call link restrictions'
    );
    const { sfuUrl } = this;
    const logId = `updateCallLinkRestrictions(${callLink.roomId})`;

    log.info(`${logId}: Updating call link restrictions`);

    const callLinkRootKey = CallLinkRootKey.parse(callLink.rootKey);
    strictAssert(callLink.adminKey, 'Missing admin key');
    const callLinkAdminKey = toAdminKeyBytes(callLink.adminKey);
    const authCredentialPresentation =
      await getCallLinkAuthCredentialPresentation(callLinkRootKey);

    const newRestrictions = callLinkRestrictionsToRingRTC(restrictions);
    strictAssert(
      newRestrictions !== CallLinkRestrictions.Unknown,
      'Invalid call link restrictions value'
    );

    const result = await RingRTC.updateCallLinkRestrictions(
      sfuUrl,
      authCredentialPresentation.serialize(),
      callLinkRootKey,
      callLinkAdminKey,
      newRestrictions
    );

    if (!result.success) {
      const message = `Failed to update call link restrictions: ${result.errorStatusCode}`;
      log.error(`${logId}: ${message}`);
      throw new Error(message);
    }

    drop(sendCallLinkUpdateSync(callLink));

    log.info(`${logId}: success`);
    return callLinkStateFromRingRTC(result.value);
  }

  async readCallLink(
    callLinkRootKey: CallLinkRootKey
  ): Promise<CallLinkStateType | null> {
    if (!this.sfuUrl) {
      throw new Error('readCallLink() missing SFU URL; not handling call link');
    }

    const roomId = getRoomIdFromRootKey(callLinkRootKey);
    const logId = `readCallLink(${roomId})`;
    log.info(logId);

    const authCredentialPresentation =
      await getCallLinkAuthCredentialPresentation(callLinkRootKey);

    const result = await RingRTC.readCallLink(
      this.sfuUrl,
      authCredentialPresentation.serialize(),
      callLinkRootKey
    );
    if (!result.success) {
      log.warn(`${logId}: failed with status ${result.errorStatusCode}`);
      if (result.errorStatusCode === 404) {
        return null;
      }
      throw new Error(`Failed to read call link: ${result.errorStatusCode}`);
    }

    log.info(`${logId}: success`);
    return callLinkStateFromRingRTC(result.value);
  }

  async startCallLinkLobby({
    callLinkRootKey,
    adminPasskey,
    hasLocalAudio,
    preferLocalVideo = true,
  }: Readonly<{
    callLinkRootKey: CallLinkRootKey;
    adminPasskey: Uint8Array<ArrayBuffer> | undefined;
    hasLocalAudio: boolean;
    preferLocalVideo?: boolean;
  }>): Promise<
    | undefined
    | {
        callMode: CallMode.Adhoc;
        connectionState: GroupCallConnectionState;
        hasLocalAudio: boolean;
        hasLocalVideo: boolean;
        joinState: GroupCallJoinState;
        peekInfo?: GroupCallPeekInfoType;
        remoteParticipants: Array<GroupCallParticipantInfoType>;
      }
  > {
    const roomId = getRoomIdFromRootKey(callLinkRootKey);
    const logId = `startCallLinkLobby(roomId=${roomId})`;
    log.info(`${logId}: starting`);

    const hasLocalVideo = preferLocalVideo && (await checkCameraPermission());

    const haveMediaPermissions = await this.#requestPermissions(hasLocalVideo);
    if (!haveMediaPermissions) {
      log.info(
        `${logId}: Permissions were denied, but allow joining group call`
      );
    }

    await ensureSystemPermissions({ hasLocalAudio, hasLocalVideo });
    await this.#startDeviceReselectionTimer();
    muteStateChange.setIsMuted(!hasLocalAudio);

    const authCredentialPresentation =
      await getCallLinkAuthCredentialPresentation(callLinkRootKey);
    const serverPublicParams = new ServerPublicParams(
      Bytes.fromBase64(window.getServerPublicParams())
    );
    const endorsementsPublicKey = serverPublicParams.getEndorsementPublicKey();

    const groupCall = this.connectCallLinkCall({
      roomId,
      authCredentialPresentation,
      callLinkRootKey,
      adminPasskey,
      endorsementsPublicKey,
    });

    log.info(`${logId}: setOutgoingAudioMuted(${!hasLocalAudio})`);
    groupCall.setOutgoingAudioMuted(!hasLocalAudio);
    log.info(`${logId}: setOutgoingVideoMuted(${!hasLocalVideo})`);
    groupCall.setOutgoingVideoMuted(!hasLocalVideo);

    drop(
      (async () => {
        try {
          await RingRTC.setMicrophoneWarmupEnabled(hasLocalAudio);
        } catch {
          // TODO: DESKTOP-10656: handle this error case
          log.error('failed to start audio warmup');
        }
      })()
    );
    if (hasLocalVideo) {
      drop(this.enableLocalCamera(CallMode.Group));
    }

    return {
      callMode: CallMode.Adhoc,
      ...this.#formatGroupCallForRedux(groupCall),
    };
  }

  async startOutgoingDirectCall(
    conversationId: string,
    {
      hasLocalAudio,
      hasLocalVideo,
    }: Readonly<{ hasLocalAudio: boolean; hasLocalVideo: boolean }>
  ): Promise<void> {
    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      log.error(
        `startOutgoingCall: Could not find conversation ${conversationId}, cannot start call`
      );
      this.stopCallingLobby();
      return;
    }

    const logId = getLogId({ source: 'startOutgoingDirectCall', conversation });
    log.info(logId);

    if (!this.#reduxInterface) {
      throw new Error(`${logId}: Redux actions not available`);
    }

    const remoteUserId = this.#getRemoteUserIdFromConversation(conversation);
    if (!remoteUserId || !this.#localDeviceId) {
      log.error(`${logId}: Missing identifier, new call not allowed.`);
      this.stopCallingLobby();
      return;
    }

    log.info(`${logId}: Getting call settings`);
    // Check state after awaiting to debounce call button.
    if (RingRTC.call && RingRTC.call.state !== CallState.Ended) {
      log.info(`${logId}: Call already in progress, new call not allowed.`);
      this.stopCallingLobby();
      return;
    }

    log.info(`${logId}: Starting in RingRTC`);
    const call = RingRTC.startOutgoingCall(
      remoteUserId,
      hasLocalVideo,
      this.#localDeviceId
    );

    // NB: It's important that we apply `hasLocalVideo` and `hasLocalAudio` synchronously
    // to avoid races
    muteStateChange.setIsMuted(!hasLocalAudio);

    // Set the camera disposition as we transition from the lobby to the outgoing call.
    this.#cameraEnabled = hasLocalVideo;

    // Set the initial state for outgoing media for the outgoing call.
    log.info(`${logId}: setOutgoingAudioMuted(${!hasLocalAudio})`);
    call.setOutgoingAudioMuted(!hasLocalAudio);
    log.info(`${logId}: setOutgoingVideoMuted(${!hasLocalVideo})`);
    call.setOutgoingVideoMuted(!hasLocalVideo);

    this.#attachToCall(conversation, call);

    this.#reduxInterface.callStateChange({
      conversationId: conversation.id,
      callState: CallState.Prering,
      acceptedTime: null,
    });

    // Send profile key to conversation recipient since call protos don't include it
    if (!conversation.get('profileSharing')) {
      log.info(`${logId}: Setting profileSharing=true`);
      conversation.set({ profileSharing: true });
      await DataWriter.updateConversation(conversation.attributes);
    }
    log.info(`${logId}: Sending profile key`);
    await conversationJobQueue.add({
      conversationId: conversation.id,
      type: 'ProfileKeyForCall',
    });

    await this.#startDeviceReselectionTimer();
  }

  #getDirectCall(conversationId: string): undefined | Call {
    const call = getOwn(this.#callsLookup, conversationId);
    return call instanceof Call ? call : undefined;
  }

  #getGroupCall(conversationId: string): undefined | GroupCall {
    const call = getOwn(this.#callsLookup, conversationId);
    return call instanceof GroupCall ? call : undefined;
  }

  public getActiveCallIds(): Set<string> {
    const callIds = new Set<string>();

    for (const call of Object.values(this.#callsLookup)) {
      if (call instanceof Call) {
        callIds.add(call.callId.toString());
      } else if (call instanceof GroupCall) {
        const callId = call.getCallId();
        if (callId != null) {
          callIds.add(callId.toString());
        }
      } else {
        throw missingCaseError(call);
      }
    }
    return callIds;
  }

  public isCallActive(conversationId: string): boolean {
    return (
      this.#getDirectCall(conversationId) != null ||
      this.#getGroupCall(conversationId) != null
    );
  }

  #getGroupCallMembers(conversationId: string) {
    return getMembershipList(conversationId).map(
      member =>
        new GroupMemberInfo(uuidToBytes(member.aci), member.uuidCiphertext)
    );
  }

  public setLocalPreviewContainer(options: SetLocalPreviewContainerType): void {
    // Reuse HTMLVideoElement between different containers so that the preview
    // of the last frame stays valid even if there are no new frames on the
    // underlying MediaStream.
    if (this.#localPreview == null) {
      this.#localPreview = document.createElement('video');
      this.#localPreview.autoplay = true;
    }
    this.#videoCapturer.setLocalPreview({
      localPreview: this.#localPreview,
      sizeCallback: options.sizeCallback,
    });

    this.#localPreviewContainer?.removeChild(this.#localPreview);
    this.#localPreviewContainer = options.container;
    this.#localPreviewContainer?.appendChild(this.#localPreview);
  }

  public async cleanupStaleRingingCalls(): Promise<void> {
    const calls = await DataWriter.getRecentStaleRingsAndMarkOlderMissed();

    const results = await Promise.all(
      calls.map(async call => {
        const peekInfo = await this.peekGroupCall(call.peerId);
        return { callId: call.callId, peekInfo };
      })
    );

    const staleCallIds = results
      .filter(result => {
        return result.peekInfo == null;
      })
      .map(result => {
        return result.callId;
      });

    await DataWriter.markCallHistoryMissed(staleCallIds);
  }

  public async peekGroupCall(
    conversationId: string
  ): Promise<PeekInfo | undefined> {
    // This can be undefined in two cases:
    //
    // 1. There is no group call instance. This is "stateless peeking", and is expected
    //    when we want to peek on a call that we've never connected to.
    // 2. There is a group call instance but RingRTC doesn't have the peek info yet. This
    //    should only happen for a brief period as you connect to the call. (You probably
    //    don't want to call this function while a group call is connected—you should
    //    instead be grabbing the peek info off of the instance—but we handle it here
    //    to avoid possible race conditions.)
    const statefulPeekInfo = this.#getGroupCall(conversationId)?.getPeekInfo();
    if (statefulPeekInfo) {
      return statefulPeekInfo;
    }

    if (!this.sfuUrl) {
      throw new Error('Missing SFU URL; not peeking group call');
    }

    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      throw new Error('Missing conversation; not peeking group call');
    }

    if (conversation.get('terminated')) {
      return undefined;
    }

    const publicParams = conversation.get('publicParams');
    const secretParams = conversation.get('secretParams');
    if (!publicParams || !secretParams) {
      throw new Error(
        'Conversation is missing required parameters. Cannot peek group call'
      );
    }

    const proof = await fetchMembershipProof({ publicParams, secretParams });
    if (!proof) {
      throw new Error('No membership proof. Cannot peek group call');
    }
    const membershipProof = Bytes.fromString(proof);

    return RingRTC.peekGroupCall(
      this.sfuUrl,
      membershipProof,
      this.#getGroupCallMembers(conversationId)
    );
  }

  public async peekCallLinkCall(
    roomId: string,
    rootKey: string | undefined
  ): Promise<PeekInfo> {
    log.info(`peekCallLinkCall: For roomId ${roomId}`);
    const statefulPeekInfo = this.#getGroupCall(roomId)?.getPeekInfo();
    if (statefulPeekInfo) {
      return statefulPeekInfo;
    }

    if (!rootKey) {
      throw new Error(
        'Missing call link root key, cannot do stateless peeking'
      );
    }

    if (!this.sfuUrl) {
      throw new Error('Missing SFU URL; not peeking call link call');
    }

    const callLinkRootKey = CallLinkRootKey.parse(rootKey);
    const authCredentialPresentation =
      await getCallLinkAuthCredentialPresentation(callLinkRootKey);

    const result = await RingRTC.peekCallLinkCall(
      this.sfuUrl,
      authCredentialPresentation.serialize(),
      callLinkRootKey
    );
    if (!result.success) {
      throw new Error(
        `Failed to peek call link, error ${result.errorStatusCode}, roomId ${roomId}.`
      );
    }

    return result.value;
  }

  /**
   * Connect to a conversation's group call and connect it to Redux.
   *
   * Should only be called with group call-compatible conversations.
   *
   * Idempotent.
   */
  connectGroupCall(
    conversationId: string,
    {
      groupId,
      publicParams,
      secretParams,
    }: {
      groupId: string;
      publicParams: string;
      secretParams: string;
    }
  ): GroupCall {
    const existing = this.#getGroupCall(conversationId);
    if (existing) {
      const isExistingCallNotConnected =
        existing.getLocalDeviceState().connectionState ===
        ConnectionState.NotConnected;
      if (isExistingCallNotConnected) {
        existing.connect();
      }
      return existing;
    }

    if (!this.sfuUrl) {
      throw new Error('Missing SFU URL; not connecting group call');
    }

    const logId = getLogId({ source: 'connectGroupCall', conversationId });
    log.info(logId);

    const groupIdBuffer = Bytes.fromBase64(groupId);

    let isRequestingMembershipProof = false;
    const config = this.#getRemoteAndOverrideConfigValues();

    const svcConfig: GroupCallSvcConfig | undefined =
      config.isGroupSvcEnabled === true
        ? {
            mode: config.groupSvcMode ?? SVC_DEFAULT_MODE,
            modeForScreenshare:
              config.groupSvcModeForScreenshare ??
              SVC_DEFAULT_MODE_FOR_SCREENSHARE,
            maxBitrateBps: config.groupMaxBitrate,
          }
        : undefined;

    const outerGroupCall = RingRTC.getGroupCall(
      groupIdBuffer,
      this.sfuUrl,
      new Uint8Array(),
      AUDIO_LEVEL_INTERVAL_MS,
      config.dredDuration,
      svcConfig,
      {
        ...this.#getGroupCallObserver(conversationId, CallMode.Group),
        async requestMembershipProof(groupCall) {
          if (isRequestingMembershipProof) {
            return;
          }
          isRequestingMembershipProof = true;
          try {
            const proof = await fetchMembershipProof({
              publicParams,
              secretParams,
            });
            if (proof) {
              groupCall.setMembershipProof(Bytes.fromString(proof));
            }
          } catch (err) {
            log.error(`${logId}: Failed to fetch membership proof`, err);
          } finally {
            isRequestingMembershipProof = false;
          }
        },
      }
    );

    if (!outerGroupCall) {
      // This should be very rare, likely due to RingRTC not being able to get a lock
      //   or memory or something like that.
      throw new Error(
        `${logId} Failed to get a group call instance; cannot start call`
      );
    }

    outerGroupCall.connect();

    this.#syncGroupCallToRedux(conversationId, outerGroupCall, CallMode.Group);

    return outerGroupCall;
  }

  connectCallLinkCall({
    roomId,
    authCredentialPresentation,
    callLinkRootKey,
    adminPasskey,
    endorsementsPublicKey,
  }: {
    roomId: string;
    authCredentialPresentation: CallLinkAuthCredentialPresentation;
    callLinkRootKey: CallLinkRootKey;
    adminPasskey: Uint8Array<ArrayBuffer> | undefined;
    endorsementsPublicKey: Uint8Array<ArrayBuffer>;
  }): GroupCall {
    const existing = this.#getGroupCall(roomId);
    if (existing) {
      const isExistingCallNotConnected =
        existing.getLocalDeviceState().connectionState ===
        ConnectionState.NotConnected;
      if (isExistingCallNotConnected) {
        existing.connect();
      }
      return existing;
    }

    const logId = `connectCallLinkCall(${roomId}`;
    log.info(logId);

    if (!this.sfuUrl) {
      throw new Error(
        `${logId}: Missing SFU URL; not connecting group call link call`
      );
    }
    const config = this.#getRemoteAndOverrideConfigValues();

    const svcConfig: GroupCallSvcConfig | undefined =
      config.isGroupSvcEnabled === true
        ? {
            mode: config.groupSvcMode ?? SVC_DEFAULT_MODE,
            modeForScreenshare:
              config.groupSvcModeForScreenshare ??
              SVC_DEFAULT_MODE_FOR_SCREENSHARE,
            maxBitrateBps: config.groupMaxBitrate,
          }
        : undefined;

    const outerGroupCall = RingRTC.getCallLinkCall(
      this.sfuUrl,
      endorsementsPublicKey,
      authCredentialPresentation.serialize(),
      callLinkRootKey,
      adminPasskey,
      new Uint8Array(),
      AUDIO_LEVEL_INTERVAL_MS,
      config.dredDuration,
      svcConfig,
      this.#getGroupCallObserver(roomId, CallMode.Adhoc)
    );

    if (!outerGroupCall) {
      // This should be very rare, likely due to RingRTC not being able to get a lock
      //   or memory or something like that.
      throw new Error(
        `${logId}: Failed to get a group call instance; cannot start call`
      );
    }

    outerGroupCall.connect();

    this.#syncGroupCallToRedux(roomId, outerGroupCall, CallMode.Adhoc);

    return outerGroupCall;
  }

  public async joinGroupCall(
    conversationId: string,
    hasLocalAudio: boolean,
    hasLocalVideo: boolean,
    shouldRing: boolean
  ): Promise<void> {
    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      log.error('joinGroupCall: Missing conversation; not joining group call');
      return;
    }

    const logId = getLogId({
      source: 'joinGroupCall',
      conversation,
    });
    log.info(logId);

    const { groupId, publicParams, secretParams } = conversation.attributes;
    if (!groupId || !publicParams || !secretParams) {
      log.error(
        `${logId}: Conversation is missing required parameters. Cannot join group call`
      );
      return;
    }

    const haveMediaPermissions = await this.#requestPermissions(hasLocalVideo);
    if (!haveMediaPermissions) {
      log.info(
        `${logId}: Permissions were denied, but allow joining group call`
      );
    }

    await ensureSystemPermissions({ hasLocalAudio, hasLocalVideo });
    await this.#startDeviceReselectionTimer();
    muteStateChange.setIsMuted(!hasLocalAudio);

    const groupCall = this.connectGroupCall(conversationId, {
      groupId,
      publicParams,
      secretParams,
    });

    // Set the camera disposition as we transition from the lobby to the group call.
    this.#cameraEnabled = hasLocalVideo;

    log.info(`${logId}: setOutgoingAudioMuted(${!hasLocalAudio})`);
    groupCall.setOutgoingAudioMuted(!hasLocalAudio);
    log.info(`${logId}: setOutgoingVideoMuted(${!hasLocalVideo})`);
    groupCall.setOutgoingVideoMuted(!hasLocalVideo);
    drop(this.enableCaptureAndSend(groupCall, undefined, logId));

    if (shouldRing) {
      groupCall.ringAll();
    }

    log.info(`${logId}: Joining in RingRTC`);
    groupCall.join();
  }

  #getGroupCallObserver(
    conversationId: string,
    callMode: CallMode.Group | CallMode.Adhoc
  ): GroupCallObserver {
    let updateMessageState = GroupCallUpdateMessageState.SentNothing;
    const updateCallHistoryOnLocalChanged =
      callMode === CallMode.Group
        ? this.updateCallHistoryForGroupCallOnLocalChanged.bind(this)
        : this.updateCallHistoryForAdhocCall.bind(this);
    const updateCallHistoryOnPeek =
      callMode === CallMode.Group
        ? this.updateCallHistoryForGroupCallOnPeek.bind(this)
        : this.updateCallHistoryForAdhocCall.bind(this);
    const logId =
      callMode === CallMode.Group
        ? `groupv2(${conversationId})`
        : `adhoc(${conversationId})`;

    return {
      onLocalDeviceStateChanged: groupCall => {
        const localDeviceState = groupCall.getLocalDeviceState();
        const peekInfo = groupCall.getPeekInfo() ?? null;
        const { eraId } = peekInfo ?? {};

        log.info(
          'GroupCall#onLocalDeviceStateChanged',
          formatLocalDeviceState(localDeviceState),
          peekInfo != null ? formatPeekInfo(peekInfo) : '(No PeekInfo)'
        );

        // For adhoc calls, conversationId will be a roomId
        drop(
          updateCallHistoryOnLocalChanged(
            conversationId,
            convertJoinState(localDeviceState.joinState),
            peekInfo
          )
        );

        if (localDeviceState.connectionState === ConnectionState.NotConnected) {
          // NOTE: This assumes that only one call is active at a time. For example, if
          //   there are two calls using the camera, this will disable both of them.
          //   That's fine for now, but this will break if that assumption changes.
          this.disableLocalVideo();

          delete this.#callsLookup[conversationId];
          this.#locallyMutedAcisByCall.delete(conversationId);
          this.#appliedLocalAudioMutesByCall.delete(conversationId);
          this.#localAudioVolumesByCall.delete(conversationId);
          this.#appliedLocalAudioVolumesByCall.delete(conversationId);

          if (
            updateMessageState === GroupCallUpdateMessageState.SentJoin &&
            eraId
          ) {
            updateMessageState = GroupCallUpdateMessageState.SentLeft;
            if (callMode === CallMode.Group) {
              drop(this.#sendGroupCallUpdateMessage(conversationId, eraId));
            }
          }
        } else {
          this.#callsLookup[conversationId] = groupCall;

          // NOTE: This assumes only one active call at a time. See comment above.
          if (localDeviceState.sharingScreen) {
            // Controlled by `#startPresenting`/`#stopPresenting`
          } else if (localDeviceState.videoMuted) {
            this.disableLocalVideo();
          } else {
            drop(this.enableCaptureAndSend(groupCall, undefined, logId));
          }

          // Call enters the Joined state, once per call.
          // This can also happen in onPeekChanged.
          if (
            updateMessageState === GroupCallUpdateMessageState.SentNothing &&
            localDeviceState.joinState === JoinState.Joined &&
            eraId
          ) {
            updateMessageState = GroupCallUpdateMessageState.SentJoin;
            drop(
              this.#onGroupCallJoined({
                peerId: conversationId,
                eraId,
                callMode,
                peekInfo,
              })
            );
          }
        }

        this.#syncGroupCallToRedux(conversationId, groupCall, callMode);
      },
      onRemoteDeviceStatesChanged: groupCall => {
        const localDeviceState = groupCall.getLocalDeviceState();
        const peekInfo = groupCall.getPeekInfo();

        log.info(
          'GroupCall#onRemoteDeviceStatesChanged',
          formatLocalDeviceState(localDeviceState),
          peekInfo ? formatPeekInfo(peekInfo) : '(No PeekInfo)'
        );

        this.#syncGroupCallToRedux(conversationId, groupCall, callMode);
        if (callMode === CallMode.Adhoc) {
          drop(
            this.#sendProfileKeysForAdhocCall({
              roomId: conversationId,
              peekInfo,
            })
          );
        }
      },
      onAudioLevels: groupCall => {
        const remoteDeviceStates = groupCall.getRemoteDeviceStates();
        if (!remoteDeviceStates) {
          return;
        }
        const localAudioLevel = groupCall.getLocalDeviceState().audioLevel;

        this.#reduxInterface?.groupCallAudioLevelsChange({
          callMode,
          conversationId,
          localAudioLevel,
          remoteDeviceStates,
        });
      },
      onLowBandwidthForVideo: (_groupCall, _recovered) => {
        // TODO: Implement handling of "low outgoing bandwidth for video" notification.
      },

      /**
       * @param reactions A list of reactions received by the client ordered
       * from oldest to newest.
       */
      onReactions: (_groupCall, reactions) => {
        this.#reduxInterface?.receiveGroupCallReactions({
          callMode,
          conversationId,
          reactions,
        });
      },
      onRaisedHands: (_groupCall, raisedHands) => {
        this.#reduxInterface?.groupCallRaisedHandsChange({
          callMode,
          conversationId,
          raisedHands,
        });
      },
      onPeekChanged: groupCall => {
        const localDeviceState = groupCall.getLocalDeviceState();
        const peekInfo = groupCall.getPeekInfo() ?? null;
        const { eraId } = peekInfo ?? {};

        log.info(
          'GroupCall#onPeekChanged',
          formatLocalDeviceState(localDeviceState),
          peekInfo ? formatPeekInfo(peekInfo) : '(No PeekInfo)'
        );

        // Call enters the Joined state, once per call.
        // This can also happen in onLocalDeviceStateChanged.
        if (
          updateMessageState === GroupCallUpdateMessageState.SentNothing &&
          localDeviceState.connectionState !== ConnectionState.NotConnected &&
          localDeviceState.joinState === JoinState.Joined &&
          eraId
        ) {
          updateMessageState = GroupCallUpdateMessageState.SentJoin;
          drop(
            this.#onGroupCallJoined({
              peerId: conversationId,
              eraId,
              callMode,
              peekInfo,
            })
          );
        }

        // For adhoc calls, conversationId will be a roomId
        drop(
          updateCallHistoryOnPeek(
            conversationId,
            convertJoinState(localDeviceState.joinState),
            peekInfo
          )
        );

        this.#syncGroupCallToRedux(conversationId, groupCall, callMode);
      },
      async requestMembershipProof(_groupCall) {
        log.error('GroupCall#requestMembershipProof not implemented.');
      },
      requestGroupMembers: groupCall => {
        groupCall.setGroupMembers(this.#getGroupCallMembers(conversationId));
      },
      onEnded: (groupCall, endedReason, summary) => {
        const localDeviceState = groupCall.getLocalDeviceState();
        const peekInfo = groupCall.getPeekInfo();

        log.info(
          'GroupCall#onEnded',
          endedReason,
          formatLocalDeviceState(localDeviceState),
          peekInfo ? formatPeekInfo(peekInfo) : '(No PeekInfo)'
        );

        if (summary != null) {
          const callType =
            callMode === CallMode.Adhoc
              ? CallQualitySurvey.CallType.CALL_LINK
              : CallQualitySurvey.CallType.GROUP;
          maybeShowCallQualitySurvey(summary, callType);
        }

        this.#reduxInterface?.groupCallEnded({
          conversationId,
          endedReason,
        });
      },
      onSpeechEvent: (_groupCall: GroupCall, event: SpeechEvent) => {
        log.info('GroupCall#onSpeechEvent', event);
        if (event === SpeechEvent.LowerHandSuggestion) {
          this.#reduxInterface?.setSuggestLowerHand(true);
        } else if (event === SpeechEvent.StoppedSpeaking) {
          this.#reduxInterface?.setSuggestLowerHand(false);
        } else {
          log.error(
            'GroupCall#onSpeechEvent, unknown speechEvent',
            SpeechEvent,
            Errors.toLogFormat(missingCaseError(event))
          );
        }
      },
      onRemoteMute: (_groupCall: GroupCall, demuxId: number) => {
        log.info('GroupCall#onRemoteMute');
        this.#reduxInterface?.setMutedBy({ mutedBy: demuxId });
      },
      onObservedRemoteMute: (
        _groupCall: GroupCall,
        sourceDemuxId: number,
        targetDemuxId: number
      ) => {
        log.info('GroupCall#onObservedRemoteMute');
        this.#reduxInterface?.onObservedRemoteMute({
          source: sourceDemuxId,
          target: targetDemuxId,
        });
      },
    };
  }

  async #onGroupCallJoined({
    callMode,
    peerId,
    eraId,
    peekInfo,
  }: {
    callMode: CallMode.Group | CallMode.Adhoc;
    peerId: string;
    eraId: string;
    peekInfo: PeekInfo | null;
  }): Promise<void> {
    if (callMode === CallMode.Group) {
      drop(this.#sendGroupCallUpdateMessage(peerId, eraId));
    } else if (callMode === CallMode.Adhoc) {
      this.#reduxInterface?.joinedAdhocCall(peerId);
      drop(this.#sendProfileKeysForAdhocCall({ roomId: peerId, peekInfo }));
    }

    // If it's just us, warm up
    const call = this.#getGroupCall(peerId);
    if (call?.getRemoteDeviceStates()?.length === 0) {
      drop(
        (async () => {
          try {
            await RingRTC.setMicrophoneWarmupEnabled(
              !call?.getLocalDeviceState()?.audioMuted
            );
          } catch {
            // TODO: DESKTOP-10656: handle this error case
            log.error('failed to start audio warmup');
          }
        })()
      );
    }
  }

  async #sendProfileKeysForAdhocCall({
    roomId,
    peekInfo,
  }: {
    roomId: string;
    peekInfo: PeekInfo | null | undefined;
  }): Promise<void> {
    if (!peekInfo) {
      return;
    }

    const ourAci = itemStorage.user.getCheckedAci();
    const reason = `sendProfileKeysForAdhocCall(${roomId})`;
    peekInfo.devices.forEach(async device => {
      let aci: AciString | null = null;

      if (device.userId) {
        const userIdBytes: Uint8Array<ArrayBuffer> = device.userId;
        aci = this.#formatUserId(userIdBytes);
      }
      if (
        !aci ||
        aci === ourAci ||
        this.#sendProfileKeysForAdhocCallCache.has(aci)
      ) {
        return;
      }

      const logId = `sendProfileKeysForAdhocCall aci=${aci}`;
      log.info(logId);

      const conversation = window.ConversationController.lookupOrCreate({
        serviceId: aci,
        reason,
      });
      if (!conversation) {
        log.warn(`${logId}: Could not lookup or create conversation for aci`);
        return;
      }

      if (conversation.isBlocked()) {
        log.info(`${logId}: Skipping blocked aci`);
        return;
      }

      log.info(`${logId}: Sending profile key`);
      drop(
        conversationJobQueue.add({
          type: conversationQueueJobEnum.enum.ProfileKeyForCall,
          conversationId: conversation.id,
          isOneTimeSend: true,
        })
      );
      this.#sendProfileKeysForAdhocCallCache.add(aci);
    });
  }

  public async joinCallLinkCall({
    roomId,
    rootKey,
    adminKey,
    hasLocalAudio,
    hasLocalVideo,
  }: {
    roomId: string;
    rootKey: string;
    adminKey: string | undefined;
    hasLocalAudio: boolean;
    hasLocalVideo: boolean;
  }): Promise<void> {
    const logId = `joinCallLinkCall(${roomId})`;
    log.info(logId);

    const haveMediaPermissions = await this.#requestPermissions(hasLocalVideo);
    if (!haveMediaPermissions) {
      log.info(
        `${logId}: Permissions were denied, but allow joining call link call`
      );
    }

    await ensureSystemPermissions({ hasLocalAudio, hasLocalVideo });
    await this.#startDeviceReselectionTimer();
    muteStateChange.setIsMuted(!hasLocalAudio);

    const callLinkRootKey = CallLinkRootKey.parse(rootKey);
    const authCredentialPresentation =
      await getCallLinkAuthCredentialPresentation(callLinkRootKey);
    const adminPasskey = adminKey ? toAdminKeyBytes(adminKey) : undefined;
    const serverPublicParams = new ServerPublicParams(
      Bytes.fromBase64(window.getServerPublicParams())
    );
    const endorsementsPublicKey = serverPublicParams.getEndorsementPublicKey();

    // RingRTC reuses the same type GroupCall between Adhoc and Group calls.
    const groupCall = this.connectCallLinkCall({
      roomId,
      authCredentialPresentation,
      callLinkRootKey,
      adminPasskey,
      endorsementsPublicKey,
    });

    // Set the camera disposition as we transition from the lobby to the call link call.
    this.#cameraEnabled = hasLocalVideo;

    log.info(`${logId}: setOutgoingAudioMuted(${!hasLocalAudio})`);
    groupCall.setOutgoingAudioMuted(!hasLocalAudio);
    log.info(`${logId}: setOutgoingVideoMuted(${!hasLocalVideo})`);
    groupCall.setOutgoingVideoMuted(!hasLocalVideo);
    drop(this.enableCaptureAndSend(groupCall));

    log.info(`${logId}: Joining in RingRTC`);
    groupCall.join();
  }

  #getCallIdForConversation(conversationId: string): undefined | CallId {
    return this.#getDirectCall(conversationId)?.callId;
  }

  public setGroupCallVideoRequest(
    conversationId: string,
    resolutions: Array<VideoRequest>,
    speakerHeight: number
  ): void {
    this.#getGroupCall(conversationId)?.requestVideo(
      resolutions,
      speakerHeight
    );
  }

  public groupMembersChanged(conversationId: string): void {
    // This will be called for any conversation change, so it's likely that there won't
    //   be a group call available; that's fine.
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      return;
    }

    groupCall.setGroupMembers(this.#getGroupCallMembers(conversationId));
  }

  public approveUser(conversationId: string, aci: AciString): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }

    groupCall.approveUser(uuidToBytes(aci));
  }

  public denyUser(conversationId: string, aci: AciString): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }

    groupCall.denyUser(uuidToBytes(aci));
  }

  public removeClient(conversationId: string, demuxId: number): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }

    groupCall.removeClient(demuxId);
  }

  public blockClient(conversationId: string, demuxId: number): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }

    groupCall.blockClient(demuxId);
  }

  public sendRemoteMute(conversationId: string, demuxId: number): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }

    groupCall.sendRemoteMuteRequest(demuxId);
  }

  public isLocalAudioMuteSupported(): boolean {
    return supportsIncomingAudioMute(GroupCall.prototype);
  }

  // Mutes or unmutes every device of one participant on this device only.
  // Nothing is sent to the participant or to the calling server.
  public setParticipantAudioMutedLocally(
    conversationId: string,
    aci: AciString,
    muted: boolean
  ): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }

    let mutedAcis = this.#locallyMutedAcisByCall.get(conversationId);
    if (!mutedAcis) {
      mutedAcis = new Set();
      this.#locallyMutedAcisByCall.set(conversationId, mutedAcis);
    }
    if (muted) {
      mutedAcis.add(aci);
    } else {
      mutedAcis.delete(aci);
    }

    this.#applyLocalAudioMutes(conversationId, groupCall);
  }

  // Brings RingRTC's locally muted demux IDs in line with the muted ACIs.
  // Runs on every group call state change, so a muted participant who
  // rejoins (with a new demux ID) is muted again.
  #applyLocalAudioMutes(conversationId: string, groupCall: GroupCall): void {
    const mutedAcis = this.#locallyMutedAcisByCall.get(conversationId);
    const appliedDemuxIds =
      this.#appliedLocalAudioMutesByCall.get(conversationId) ??
      new Set<number>();
    if (!mutedAcis?.size && !appliedDemuxIds.size) {
      return;
    }

    if (!supportsIncomingAudioMute(groupCall)) {
      log.warn(
        'applyLocalAudioMutes: this RingRTC build cannot mute participants locally'
      );
      return;
    }

    const demuxIdsToMute = new Set<number>();
    for (const remoteDeviceState of groupCall.getRemoteDeviceStates() ?? []) {
      const userIdBytes: Uint8Array<ArrayBuffer> = remoteDeviceState.userId;
      const aci = bytesToUuid(userIdBytes);
      if (aci && isAciString(aci) && mutedAcis?.has(aci)) {
        demuxIdsToMute.add(remoteDeviceState.demuxId);
      }
    }

    for (const demuxId of demuxIdsToMute) {
      if (!appliedDemuxIds.has(demuxId)) {
        groupCall.setIncomingAudioMuted(demuxId, true);
      }
    }
    for (const demuxId of appliedDemuxIds) {
      if (!demuxIdsToMute.has(demuxId)) {
        groupCall.setIncomingAudioMuted(demuxId, false);
      }
    }

    this.#appliedLocalAudioMutesByCall.set(conversationId, demuxIdsToMute);
  }

  public isLocalAudioVolumeSupported(): boolean {
    return supportsIncomingAudioVolume(GroupCall.prototype);
  }

  // Changes the volume of every device of one participant on this device only.
  // Nothing is sent to the participant or to the calling server.
  public setParticipantAudioVolumeLocally(
    conversationId: string,
    aci: AciString,
    volume: number
  ): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }

    let volumes = this.#localAudioVolumesByCall.get(conversationId);
    if (!volumes) {
      volumes = new Map();
      this.#localAudioVolumesByCall.set(conversationId, volumes);
    }
    if (volume === 1) {
      volumes.delete(aci);
    } else {
      volumes.set(aci, volume);
    }

    this.#applyLocalAudioVolumes(conversationId, groupCall);
  }

  // Brings RingRTC's volumes by demux ID in line with the volumes by ACI, like
  // #applyLocalAudioMutes.
  #applyLocalAudioVolumes(conversationId: string, groupCall: GroupCall): void {
    const volumes = this.#localAudioVolumesByCall.get(conversationId);
    const appliedVolumes =
      this.#appliedLocalAudioVolumesByCall.get(conversationId) ??
      new Map<number, number>();
    if (!volumes?.size && !appliedVolumes.size) {
      return;
    }

    if (!supportsIncomingAudioVolume(groupCall)) {
      log.warn(
        'applyLocalAudioVolumes: this RingRTC build cannot change volumes locally'
      );
      return;
    }

    const volumesToApply = new Map<number, number>();
    for (const remoteDeviceState of groupCall.getRemoteDeviceStates() ?? []) {
      const userIdBytes: Uint8Array<ArrayBuffer> = remoteDeviceState.userId;
      const aci = bytesToUuid(userIdBytes);
      const volume = aci && isAciString(aci) ? volumes?.get(aci) : undefined;
      if (volume !== undefined) {
        volumesToApply.set(remoteDeviceState.demuxId, volume);
      }
    }

    for (const [demuxId, volume] of volumesToApply) {
      if (appliedVolumes.get(demuxId) !== volume) {
        groupCall.setIncomingAudioVolume(demuxId, volume);
      }
    }
    for (const demuxId of appliedVolumes.keys()) {
      if (!volumesToApply.has(demuxId)) {
        groupCall.setIncomingAudioVolume(demuxId, 1);
      }
    }

    this.#appliedLocalAudioVolumesByCall.set(conversationId, volumesToApply);
  }

  // See the comment in types/Calling.ts to explain why we have to do this conversion.
  #convertRingRtcConnectionState(
    connectionState: ConnectionState
  ): GroupCallConnectionState {
    switch (connectionState) {
      case ConnectionState.NotConnected:
        return GroupCallConnectionState.NotConnected;
      case ConnectionState.Connecting:
        return GroupCallConnectionState.Connecting;
      case ConnectionState.Connected:
        return GroupCallConnectionState.Connected;
      case ConnectionState.Reconnecting:
        return GroupCallConnectionState.Reconnecting;
      default:
        throw missingCaseError(connectionState);
    }
  }

  #convertRingRtcCallRejectReason(
    rejectReason: CallRejectReason
  ): CallEndedReason {
    switch (rejectReason) {
      case CallRejectReason.GlareHandlingFailure:
        return CallEndedReason.GlareFailure;
      case CallRejectReason.ReceivedOfferExpired:
        return CallEndedReason.ReceivedOfferExpired;
      case CallRejectReason.ReceivedOfferWithGlare:
        return CallEndedReason.ReceivedOfferWithGlare;
      case CallRejectReason.ReceivedOfferWhileActive:
        return CallEndedReason.ReceivedOfferWhileActive;
      default:
        throw missingCaseError(rejectReason);
    }
  }

  #convertRingRtcDirectCallEndReason(
    callEndReason: CallEndReason
  ): CallEndedReason {
    switch (callEndReason) {
      case CallEndReason.LocalHangup:
        return CallEndedReason.LocalHangup;
      case CallEndReason.RemoteHangup:
        return CallEndedReason.RemoteHangup;
      case CallEndReason.RemoteHangupNeedPermission:
        return CallEndedReason.RemoteHangupNeedPermission;
      case CallEndReason.RemoteHangupAccepted:
        return CallEndedReason.AcceptedOnAnotherDevice;
      case CallEndReason.RemoteHangupDeclined:
        return CallEndedReason.DeclinedOnAnotherDevice;
      case CallEndReason.RemoteHangupBusy:
        return CallEndedReason.BusyOnAnotherDevice;
      case CallEndReason.RemoteBusy:
        return CallEndedReason.Busy;
      case CallEndReason.RemoteGlare:
        return CallEndedReason.Glare;
      case CallEndReason.RemoteReCall:
        return CallEndedReason.ReCall;
      case CallEndReason.Timeout:
        return CallEndedReason.Timeout;
      case CallEndReason.InternalFailure:
        return CallEndedReason.InternalFailure;
      case CallEndReason.SignalingFailure:
        return CallEndedReason.SignalingFailure;
      case CallEndReason.ConnectionFailure:
        return CallEndedReason.ConnectionFailure;
      // The rest of the values are unexpected in this context.
      case CallEndReason.AppDroppedCall:
      case CallEndReason.DeviceExplicitlyDisconnected:
      case CallEndReason.ServerExplicitlyDisconnected:
      case CallEndReason.DeniedRequestToJoinCall:
      case CallEndReason.RemovedFromCall:
      case CallEndReason.CallManagerIsBusy:
      case CallEndReason.SfuClientFailedToJoin:
      case CallEndReason.FailedToCreatePeerConnectionFactory:
      case CallEndReason.FailedToNegotiatedSrtpKeys:
      case CallEndReason.FailedToCreatePeerConnection:
      case CallEndReason.FailedToStartPeerConnection:
      case CallEndReason.FailedToUpdatePeerConnection:
      case CallEndReason.FailedToSetMaxSendBitrate:
      case CallEndReason.IceFailedWhileConnecting:
      case CallEndReason.IceFailedAfterConnected:
      case CallEndReason.ServerChangedDemuxId:
      case CallEndReason.HasMaxDevices:
        return CallEndedReason.UnexpectedReason;
      default:
        throw missingCaseError(callEndReason);
    }
  }

  // See the comment in types/Calling.ts to explain why we have to do this conversion.
  #convertRingRtcJoinState(joinState: JoinState): GroupCallJoinState {
    switch (joinState) {
      case JoinState.NotJoined:
        return GroupCallJoinState.NotJoined;
      case JoinState.Joining:
        return GroupCallJoinState.Joining;
      case JoinState.Pending:
        return GroupCallJoinState.Pending;
      case JoinState.Joined:
        return GroupCallJoinState.Joined;
      default:
        throw missingCaseError(joinState);
    }
  }

  #formatUserId(userId: Uint8Array<ArrayBuffer>): AciString | null {
    const uuid = bytesToUuid(userId);
    if (uuid && isAciString(uuid)) {
      return uuid;
    }

    log.error(
      'formatUserId: could not convert participant UUID Uint8Array to string'
    );
    return null;
  }

  public formatGroupCallPeekInfoForRedux(
    peekInfo: PeekInfo
  ): GroupCallPeekInfoType {
    let creatorAci: string | undefined;

    if (peekInfo.creator) {
      const creatorBytes: Uint8Array<ArrayBuffer> = peekInfo.creator;
      creatorAci = bytesToUuid(creatorBytes);
    }

    return {
      acis: peekInfo.devices.map(peekDeviceInfo => {
        if (peekDeviceInfo.userId) {
          const userIdBytes: Uint8Array<ArrayBuffer> = peekDeviceInfo.userId;
          const uuid = this.#formatUserId(userIdBytes);
          if (uuid) {
            return uuid;
          }
        } else {
          log.error(
            'formatGroupCallPeekInfoForRedux: device had no user ID; using fallback UUID'
          );
        }
        return normalizeAci(
          '00000000-0000-4000-8000-000000000000',
          'formatGrouPCallPeekInfoForRedux'
        );
      }),
      pendingAcis: compact(
        peekInfo.pendingUsers.map(userId => {
          const userIdBytes: Uint8Array<ArrayBuffer> = userId;
          return this.#formatUserId(userIdBytes);
        })
      ),
      creatorAci:
        creatorAci !== undefined
          ? normalizeAci(
              creatorAci,
              'formatGroupCallPeekInfoForRedux.creatorAci'
            )
          : undefined,
      eraId: peekInfo.eraId,
      maxDevices: peekInfo.maxDevices ?? Infinity,
      deviceCount: peekInfo.deviceCount,
    };
  }

  #formatGroupCallForRedux(groupCall: GroupCall) {
    const localDeviceState = groupCall.getLocalDeviceState();
    const peekInfo = groupCall.getPeekInfo();

    // RingRTC doesn't ensure that the demux ID is unique. This can happen if someone
    //   leaves the call and quickly rejoins; RingRTC will tell us that there are two
    //   participants with the same demux ID in the call. This should be rare.
    const remoteDeviceStates = uniqBy(
      groupCall.getRemoteDeviceStates() || [],
      remoteDeviceState => remoteDeviceState.demuxId
    );

    // It should be impossible to be disconnected and Joining or Joined. Just in case, we
    //   try to handle that case.
    const joinState: GroupCallJoinState =
      localDeviceState.connectionState === ConnectionState.NotConnected
        ? GroupCallJoinState.NotJoined
        : this.#convertRingRtcJoinState(localDeviceState.joinState);

    return {
      connectionState: this.#convertRingRtcConnectionState(
        localDeviceState.connectionState
      ),
      joinState,
      hasLocalAudio: !localDeviceState.audioMuted,
      hasLocalVideo: !localDeviceState.videoMuted,
      localDemuxId: localDeviceState.demuxId,
      peekInfo: peekInfo
        ? this.formatGroupCallPeekInfoForRedux(peekInfo)
        : undefined,
      remoteParticipants: remoteDeviceStates.map(remoteDeviceState => {
        const userIdBytes: Uint8Array<ArrayBuffer> = remoteDeviceState.userId;
        let aci = bytesToUuid(userIdBytes);
        if (!aci) {
          log.error(
            'formatGroupCallForRedux: could not convert remote participant UUID Uint8Array to string; using fallback UUID'
          );
          aci = '00000000-0000-4000-8000-000000000000';
        }
        assertDev(isAciString(aci), 'remote participant aci must be a aci');

        return {
          aci,
          addedTime: normalizeGroupCallTimestamp(remoteDeviceState.addedTime),
          demuxId: remoteDeviceState.demuxId,
          hasRemoteAudio: !remoteDeviceState.audioMuted,
          hasRemoteVideo: !remoteDeviceState.videoMuted,
          mediaKeysReceived: remoteDeviceState.mediaKeysReceived,
          presenting: Boolean(remoteDeviceState.presenting),
          sharingScreen: Boolean(remoteDeviceState.sharingScreen),
          speakerTime: normalizeGroupCallTimestamp(
            remoteDeviceState.speakerTime
          ),
          // If RingRTC doesn't send us an aspect ratio, we make a guess.
          videoAspectRatio:
            remoteDeviceState.videoAspectRatio ||
            (remoteDeviceState.videoMuted ? 1 : 4 / 3),
        };
      }),
    };
  }

  public getGroupCallVideoFrameSource(
    conversationId: string,
    demuxId: number
  ): VideoFrameSource {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }
    return groupCall.getVideoSource(demuxId);
  }

  public resendGroupCallMediaKeys(conversationId: string): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }
    groupCall.resendMediaKeys();
  }

  public sendGroupCallRaiseHand(conversationId: string, raise: boolean): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }
    groupCall.raiseHand(raise);
  }

  public sendGroupCallReaction(conversationId: string, value: string): void {
    const groupCall = this.#getGroupCall(conversationId);
    if (!groupCall) {
      throw new Error('Could not find matching call');
    }
    groupCall.react(value);
  }

  #syncGroupCallToRedux(
    conversationId: string,
    groupCall: GroupCall,
    callMode: CallMode.Group | CallMode.Adhoc
  ): void {
    this.#applyLocalAudioMutes(conversationId, groupCall);
    this.#applyLocalAudioVolumes(conversationId, groupCall);
    this.#reduxInterface?.groupCallStateChange({
      conversationId,
      callMode,
      ...this.#formatGroupCallForRedux(groupCall),
    });
  }

  // Used specifically to send updates about in-progress group calls, nothing else
  async #sendGroupCallUpdateMessage(
    conversationId: string,
    eraId: string
  ): Promise<boolean> {
    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      log.error('sendGroupCallUpdateMessage: Conversation not found!');
      return false;
    }

    const logId = getLogId({
      source: 'sendGroupCallUpdateMessage',
      conversation,
    });

    const groupV2 = conversation.getGroupV2Info();
    if (!groupV2) {
      log.error(`${logId}: Conversation lacks groupV2 info!`);
      return false;
    }

    try {
      await conversationJobQueue.add({
        type: 'GroupCallUpdate',
        conversationId: conversation.id,
        eraId,
        urgent: true,
      });
      return true;
    } catch (err) {
      log.error(
        `${logId}: Failed to queue call update:`,
        Errors.toLogFormat(err)
      );
      return false;
    }
  }

  async acceptDirectCall(
    conversationId: string,
    asVideoCall: boolean
  ): Promise<void> {
    const logId = getLogId({
      source: 'CallingClass.acceptDirectCall',
      conversationId,
    });
    log.info(logId);

    const call = getOwn(this.#callsLookup, conversationId);
    if (!call || !(call instanceof Call)) {
      log.warn(`${logId}: Trying to accept a non-existent call`);
      return;
    }

    const callId = this.#getCallIdForConversation(conversationId);
    if (!callId) {
      log.warn(`${logId}: Trying to accept a non-existent call`);
      return;
    }

    const haveMediaPermissions = await this.#requestPermissions(asVideoCall);
    if (haveMediaPermissions) {
      await ensureSystemPermissions({
        hasLocalAudio: true,
        hasLocalVideo: asVideoCall,
      });
      await this.#startDeviceReselectionTimer();
      muteStateChange.setIsMuted(false);

      if (asVideoCall) {
        // Warm up the camera as soon as possible.
        drop(this.enableLocalCamera(CallMode.Direct));
      }

      // Set the starting camera disposition based on the type of call.
      this.#cameraEnabled = asVideoCall;

      // Set the initial state for outgoing media for the incoming call.
      log.info(`${logId}: setOutgoingAudioMuted(false)`);
      call.setOutgoingAudioMuted(false);
      log.info(`${logId}: setOutgoingVideoMuted(${!asVideoCall})`);
      call.setOutgoingVideoMuted(!asVideoCall);

      RingRTC.accept(callId);
    } else {
      log.info(
        `${logId}: Permissions were denied, call not allowed, hanging up.`
      );
      RingRTC.hangup(callId);
    }
  }

  declineDirectCall(conversationId: string): void {
    const logId = getLogId({
      source: 'CallingClass.declineDirectCall',
      conversationId,
    });
    log.info(logId);

    const callId = this.#getCallIdForConversation(conversationId);
    if (!callId) {
      log.warn(`${logId}: Trying to decline a non-existent call`);
      return;
    }

    RingRTC.decline(callId);
  }

  declineGroupCall(conversationId: string, ringId: bigint): void {
    const logId = getLogId({
      source: 'CallingClass.declineGroupCall',
      conversationId,
    });
    log.info(logId);

    const groupId =
      window.ConversationController.get(conversationId)?.get('groupId');
    if (!groupId) {
      log.error(
        'declineGroupCall: could not find the group ID for that conversation'
      );
      return;
    }
    const groupIdBuffer = Bytes.fromBase64(groupId);

    RingRTC.cancelGroupRing(
      groupIdBuffer,
      ringId,
      RingCancelReason.DeclinedByUser
    );
  }

  hangup({
    conversationId,
    excludeRinging,
    reason,
  }: {
    conversationId: string;
    excludeRinging?: boolean;
    reason: string;
  }): void {
    const logId = getLogId({
      source: 'CallingClass.hangup',
      conversationId,
      additional: reason,
    });
    log.info(logId);

    const specificCall = getOwn(this.#callsLookup, conversationId);
    if (!specificCall) {
      log.error(`${logId}: Trying to hang up a non-existent call`);
    }

    window.IPC.screenShareStatusChange(ScreenShareStatus.Disconnected);

    const entries = Object.entries(this.#callsLookup);
    log.info(`${logId}: ${entries.length} call(s) to hang up...`);

    entries.forEach(([callConversationId, call]) => {
      log.info(`${logId}: Hanging up conversation ${callConversationId}`);
      if (call instanceof Call) {
        // Stop media immediately upon hangup.
        this.disableLocalVideo();
        this.videoRenderer.disable();

        log.info(`${logId}: setOutgoingAudioMuted(true)`);
        call.setOutgoingAudioMuted(true);
        log.info(`${logId}: setOutgoingVideoMuted(true)`);
        call.setOutgoingVideoMuted(true);
        drop(
          (async () => {
            try {
              await RingRTC.setMicrophoneWarmupEnabled(false);
            } catch {
              // TODO: DESKTOP-10656: handle this error case
              // RingRTC doesn't yet surface failures stopping a stream, but it
              // might in future if that is useful
              // (As of Oct 2026, we would only expect failures here in cases where,
              //  for example, we had not actually started recording.)
              log.error('failed to stop audio warmup');
            }
          })()
        );

        if (
          excludeRinging &&
          call.state === CallState.Ringing &&
          call.isIncoming
        ) {
          log.info(`${logId}: Refusing to hang up call that is still ringing`);
        } else {
          RingRTC.hangup(call.callId);
        }
      } else if (call instanceof GroupCall) {
        // This ensures that we turn off our devices.
        log.info(`${logId}: setOutgoingAudioMuted(true)`);
        call.setOutgoingAudioMuted(true);
        log.info(`${logId}: setOutgoingVideoMuted(true)`);
        call.setOutgoingVideoMuted(true);
        drop(
          (async () => {
            try {
              await RingRTC.setMicrophoneWarmupEnabled(false);
            } catch {
              // TODO: DESKTOP-10656: handle this error case
              // RingRTC doesn't yet surface failures stopping a stream, but it
              // might in future if that is useful
              // (As of Oct 2026, we would only expect failures here in cases where,
              //  for example, we had not actually started recording.)
              log.error('failed to stop audio warmup');
            }
          })()
        );
        call.disconnect();
      } else {
        throw missingCaseError(call);
      }
    });

    log.info(`${logId}: Done.`);
  }

  hangupAllCalls({
    excludeRinging,
    reason,
  }: {
    excludeRinging: boolean;
    reason: string;
  }): void {
    const conversationIds = Object.keys(this.#callsLookup);
    for (const conversationId of conversationIds) {
      this.hangup({ conversationId, excludeRinging, reason });
    }
  }

  logBookmark(): void {
    RingRTC.logBookmarkMessage();
  }

  setOutgoingAudio(conversationId: string, enabled: boolean): void {
    const call = getOwn(this.#callsLookup, conversationId);
    if (!call) {
      log.warn('Trying to set outgoing audio for a non-existent call');
      return;
    }

    const logId = getLogId({
      source: 'CallingClass.setOutgoingAudio',
      conversationId,
    });
    log.info(`${logId}: set to ${enabled}`);

    log.info(`${logId}: setOutgoingAudioMuted(${!enabled})`);
    if (call instanceof Call) {
      call.setOutgoingAudioMuted(!enabled);
    } else if (call instanceof GroupCall) {
      call.setOutgoingAudioMuted(!enabled);
    } else {
      throw missingCaseError(call);
    }

    muteStateChange.setIsMuted(!enabled);
    log.info(`${logId}: set to ${enabled} done`);
  }

  setOutgoingAudioRemoteMuted(conversationId: string, source: number): void {
    const logId = getLogId({
      source: 'CallingClass.setOutgoingAudioRemoteMuted',
      conversationId,
    });
    const call = getOwn(this.#callsLookup, conversationId);
    if (!call) {
      log.warn(
        `${logId}: Trying to remote mute outgoing audio for a non-existent call`
      );
      return;
    }

    if (call instanceof GroupCall) {
      log.info(`${logId}: setOutgoingAudioMutedRemotely(${source})`);
      call.setOutgoingAudioMutedRemotely(source);
    } else {
      log.warn(`${logId}: Trying to remote mute outgoing audio on a 1:1 call`);
    }

    // Import: calling `setIsMuted` causes the subscriber in `initialize()` to
    // fire so make sure it is called *after* `setOutgoingAudioMutedRemotely`,
    // otherwise `setOutgoingAudioMuted` will be called first and we will lose
    // the `source` of the remote mute.
    muteStateChange.setIsMuted(true);
  }

  async setOutgoingVideo(
    conversationId: string,
    enabled: boolean,
    signal: AbortSignal
  ): Promise<void> {
    const call = getOwn(this.#callsLookup, conversationId);
    if (!call) {
      log.warn('Trying to set outgoing video for a non-existent call');
      return;
    }

    if (enabled) {
      // Make sure we have access to camera
      // oxlint-disable-next-line typescript/await-thenable
      await window.reduxActions.globalModals.ensureSystemMediaPermissions(
        'camera',
        'call'
      );
      if (signal.aborted) {
        return;
      }
    }

    this.#cameraEnabled = enabled;

    if (call instanceof Call) {
      if (enabled) {
        // Start sending video from the camera.
        await this.enableCaptureAndSend(call);
        if (signal.aborted) {
          return;
        }
      } else {
        // Stop the camera.
        this.disableLocalVideo();
      }
      call.setOutgoingVideoMuted(!enabled);
    } else if (call instanceof GroupCall) {
      call.setOutgoingVideoMuted(!enabled);
    } else {
      throw missingCaseError(call);
    }
  }

  async #startPresenting(
    call: Call | GroupCall,
    mediaStream: MediaStream
  ): Promise<void> {
    if (call instanceof Call) {
      call.setOutgoingVideoIsScreenShare(true);
    } else if (call instanceof GroupCall) {
      call.setOutgoingVideoIsScreenShare(true);
      call.setPresenting(true);
    } else {
      throw missingCaseError(call);
    }

    // Start screen sharing stream
    await this.enableCaptureAndSend(call, {
      maxFramerate: REQUESTED_SCREEN_SHARE_FRAMERATE,
      maxHeight: REQUESTED_SCREEN_SHARE_HEIGHT,
      maxWidth: REQUESTED_SCREEN_SHARE_WIDTH,
      mediaStream,
      onEnded: () => {
        this.#reduxInterface?.cancelPresenting();
      },
    });

    // Enable the video transmission once the stream is running
    if (call instanceof Call) {
      call.setOutgoingVideoMuted(false);
    } else if (call instanceof GroupCall) {
      call.setOutgoingVideoMuted(false);
    } else {
      throw missingCaseError(call);
    }
  }

  async #stopPresenting(call: Call | GroupCall): Promise<void> {
    if (call instanceof Call) {
      // Disable video transmission first
      call.setOutgoingVideoMuted(!this.#cameraEnabled);

      // Stop screenshare
      call.setOutgoingVideoIsScreenShare(false);

      if (this.#cameraEnabled) {
        // Start sending video from the camera since it was enabled
        // prior to screensharing
        await this.enableCaptureAndSend(call);
      }
    } else if (call instanceof GroupCall) {
      // Ditto
      call.setOutgoingVideoMuted(!this.#cameraEnabled);

      call.setOutgoingVideoIsScreenShare(false);
      call.setPresenting(false);
    } else {
      throw missingCaseError(call);
    }
  }

  async setPresenting({
    conversationId,
    mediaStream,
    source,
    callLinkRootKey,
  }: SetPresentingOptionsType): Promise<void> {
    const call = getOwn(this.#callsLookup, conversationId);
    if (!call) {
      log.warn('Trying to set presenting for a non-existent call');
      return;
    }

    this.disableLocalVideo();

    const isPresenting = mediaStream != null;
    if (isPresenting) {
      await this.#startPresenting(call, mediaStream);
    } else {
      await this.#stopPresenting(call);
    }

    if (isPresenting) {
      window.IPC.showScreenShare(source?.name);

      let url: string;
      let absolutePath: string | undefined;

      if (
        call instanceof GroupCall &&
        call.getKind() === GroupCallKind.CallLink
      ) {
        strictAssert(callLinkRootKey, 'If call is adhoc, we need rootKey');
        const color = getColorForCallLink(callLinkRootKey);
        const saveToDisk = shouldSaveNotificationAvatarToDisk();
        const result = await createIdenticon(
          color,
          { type: 'call-link' },
          { saveToDisk }
        );
        url = result.url;
        absolutePath = result.path
          ? getAbsoluteTempPath(result.path)
          : undefined;
      } else {
        const conversation = window.ConversationController.get(conversationId);
        strictAssert(conversation, 'setPresenting: conversation not found');

        const result = await conversation.getAvatarOrIdenticon();
        url = result.url;
        absolutePath = result.absolutePath;
      }

      notificationService.rawNotify({
        conversationId,
        iconAbsolutePath: absolutePath ?? null,
        iconUrl: url,
        body: i18n('icu:calling__presenting--notification-body'),
        type: NotificationType.IsPresenting,
        silent: true,
        title: i18n('icu:calling__presenting--notification-title'),
      });
    } else {
      window.IPC.screenShareStatusChange(ScreenShareStatus.Disconnected);
    }
  }

  async notifyScreenShareStatus(
    options: NotifyScreenShareStatusOptionsType
  ): Promise<void> {
    let newStatus: ScreenShareStatus;
    if (options.callMode === CallMode.Direct) {
      switch (options.callState) {
        case CallState.Prering:
        case CallState.Ringing:
        case CallState.Accepted:
          newStatus = ScreenShareStatus.Connected;
          break;
        case CallState.Reconnecting:
          newStatus = ScreenShareStatus.Reconnecting;
          break;
        case CallState.Ended:
          newStatus = ScreenShareStatus.Disconnected;
          break;
        default:
          throw missingCaseError(options.callState);
      }
    } else {
      switch (options.connectionState) {
        case GroupCallConnectionState.NotConnected:
          newStatus = ScreenShareStatus.Disconnected;
          break;
        case GroupCallConnectionState.Connecting:
        case GroupCallConnectionState.Connected:
          newStatus = ScreenShareStatus.Connected;
          break;
        case GroupCallConnectionState.Reconnecting:
          newStatus = ScreenShareStatus.Reconnecting;
          break;
        default:
          throw missingCaseError(options.connectionState);
      }
    }

    const { conversationId, isPresenting } = options;

    if (
      options.callMode !== CallMode.Adhoc &&
      isPresenting &&
      conversationId &&
      newStatus === ScreenShareStatus.Reconnecting
    ) {
      const conversation = window.ConversationController.get(conversationId);
      strictAssert(
        conversation,
        'showPresentingReconnectingNotification: conversation not found'
      );

      const { url, absolutePath } = await conversation.getAvatarOrIdenticon();

      notificationService.rawNotify({
        conversationId,
        iconAbsolutePath: absolutePath ?? null,
        iconUrl: url,
        body: i18n('icu:calling__presenting--reconnecting--notification-body'),
        type: NotificationType.IsPresenting,
        silent: true,
        title: i18n(
          'icu:calling__presenting--reconnecting--notification-title'
        ),
      });
    }
    window.IPC.screenShareStatusChange(newStatus);
  }

  async #startDeviceReselectionTimer(): Promise<void> {
    // Poll once
    await this.#pollForMediaDevices();
    // Start the timer
    if (!this.#deviceReselectionTimer) {
      this.#deviceReselectionTimer = setInterval(async () => {
        await this.#pollForMediaDevices();
      }, 3000);
    }
  }

  #stopDeviceReselectionTimer() {
    clearTimeoutIfNecessary(this.#deviceReselectionTimer);
    this.#deviceReselectionTimer = undefined;
  }

  #defaultsEqual(
    a: WindowsDefaultAudioDevices | NonWindowsDefaultAudioDevice,
    b: WindowsDefaultAudioDevices | NonWindowsDefaultAudioDevice
  ): boolean {
    if (a.isWindows) {
      if (!b.isWindows) {
        return false;
      }
      const aComms = a.communicationsDevice;
      const bComms = b.communicationsDevice;
      if (aComms?.uniqueId !== bComms?.uniqueId) {
        return false;
      }

      const aConsole = a.consoleDevice;
      const bConsole = b.consoleDevice;
      if (aConsole?.uniqueId !== bConsole?.uniqueId) {
        return false;
      }
    }

    if (!a.isWindows) {
      if (b.isWindows) {
        return false;
      }
      const aDefault = a.device;
      const bDefault = b.device;
      if (aDefault?.uniqueId !== bDefault?.uniqueId) {
        return false;
      }
    }

    return true;
  }

  #prefsEqual(a: AudioDevicePref, b: AudioDevicePref): boolean {
    if (a.type === 'specificDevice') {
      if (b.type !== 'specificDevice') {
        return false;
      }
      // consider the name a cosmetic feature; user may change it.
      return a.device.uniqueId === b.device.uniqueId;
    }
    // Both are defaults
    return a.type === b.type;
  }

  #mediaDeviceSettingsEqual(
    a?: MediaDeviceSettings,
    b?: MediaDeviceSettings
  ): boolean {
    if (!a && !b) {
      return true;
    }
    if (!a || !b) {
      return false;
    }
    if (
      a.availableCameras.length !== b.availableCameras.length ||
      a.availableMicrophones.devices.length !==
        b.availableMicrophones.devices.length ||
      a.availableSpeakers.devices.length !== b.availableSpeakers.devices.length
    ) {
      return false;
    }
    for (let i = 0; i < a.availableCameras.length; i += 1) {
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const aCamera = a.availableCameras[i]!;
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const bCamera = b.availableCameras[i]!;
      if (
        aCamera.deviceId !== bCamera.deviceId ||
        aCamera.groupId !== bCamera.groupId ||
        aCamera.label !== bCamera.label
      ) {
        return false;
      }
    }
    for (let i = 0; i < a.availableMicrophones.devices.length; i += 1) {
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const aMicrophone = a.availableMicrophones.devices[i]!;
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const bMicrophone = b.availableMicrophones.devices[i]!;
      if (
        aMicrophone.name !== bMicrophone.name ||
        aMicrophone.uniqueId !== bMicrophone.uniqueId
      ) {
        return false;
      }
    }
    for (let i = 0; i < a.availableSpeakers.devices.length; i += 1) {
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const aSpeaker = a.availableSpeakers.devices[i]!;
      // oxlint-disable-next-line typescript/no-non-null-assertion
      const bSpeaker = b.availableSpeakers.devices[i]!;
      if (
        aSpeaker.name !== bSpeaker.name ||
        aSpeaker.uniqueId !== bSpeaker.uniqueId
      ) {
        return false;
      }
    }

    if (
      !this.#defaultsEqual(
        a.availableMicrophones.defaults,
        b.availableMicrophones.defaults
      )
    ) {
      return false;
    }

    if (
      !this.#defaultsEqual(
        a.availableSpeakers.defaults,
        b.availableSpeakers.defaults
      )
    ) {
      return false;
    }

    if (
      (a.selectedCamera && !b.selectedCamera) ||
      (!a.selectedCamera && b.selectedCamera) ||
      (a.selectedMicrophone && !b.selectedMicrophone) ||
      (!a.selectedMicrophone && b.selectedMicrophone) ||
      (a.selectedSpeaker && !b.selectedSpeaker) ||
      (!a.selectedSpeaker && b.selectedSpeaker)
    ) {
      return false;
    }
    if (
      a.selectedCamera &&
      b.selectedCamera &&
      a.selectedCamera !== b.selectedCamera
    ) {
      return false;
    }
    if (!this.#prefsEqual(a.selectedMicrophone, b.selectedMicrophone)) {
      return false;
    }
    if (!this.#prefsEqual(a.selectedSpeaker, b.selectedSpeaker)) {
      return false;
    }
    return true;
  }

  async #maybeUpdateDevices(newSettings: MediaDeviceSettings): Promise<void> {
    if (
      !this.#mediaDeviceSettingsEqual(this.#mediaDeviceSettings, newSettings)
    ) {
      log.info(
        'MediaDevice: available devices changed (from->to)',
        cleanForLogging(this.#mediaDeviceSettings),
        cleanForLogging(newSettings)
      );

      this.#mediaDeviceSettings = newSettings;
      this.#reduxInterface?.refreshIODevices(newSettings);
      await this.#selectPreferredDevices(newSettings);
    }
  }

  async #pollForMediaDevices(): Promise<void> {
    const newSettings = await this.getMediaDeviceSettings();
    return this.#maybeUpdateDevices(newSettings);
  }

  async #getAvailableIODevicesWithPrefetchedDevices(
    prefetchedMicrophones: AudioDeviceList | undefined,
    prefetchedSpeakers: AudioDeviceList | undefined
  ): Promise<AvailableIODevicesType> {
    const availableCameras = await this.#videoCapturer.enumerateDevices();
    let availableMicrophones =
      prefetchedMicrophones || RingRTC.getAudioInputs();
    let availableSpeakers = prefetchedSpeakers || RingRTC.getAudioOutputs();

    if (availableMicrophones === undefined) {
      availableMicrophones = getEmptyAudioDeviceList(OS.isWindows());
      log.error('Failed to get microphones from RingRTC');
    }

    if (availableSpeakers === undefined) {
      availableSpeakers = getEmptyAudioDeviceList(OS.isWindows());
      log.error('Failed to get speakers from RingRTC');
    }

    return {
      availableCameras,
      availableMicrophones,
      availableSpeakers,
    };
  }

  async getAvailableIODevices(): Promise<AvailableIODevicesType> {
    return this.#getAvailableIODevicesWithPrefetchedDevices(
      undefined,
      undefined
    );
  }

  async #getMediaDeviceSettingsWithPrefetchedDevices(
    prefetchedMicrophones: AudioDeviceList | undefined,
    prefetchedSpeakers: AudioDeviceList | undefined
  ): Promise<MediaDeviceSettings> {
    const { availableCameras, availableMicrophones, availableSpeakers } =
      await this.#getAvailableIODevicesWithPrefetchedDevices(
        prefetchedMicrophones,
        prefetchedSpeakers
      );

    // don't put these through findBestMatchingAudioDevice; we want to keep this
    // as the AudioDevicePref until we actually need to pass it to RingRTC, so
    // that we can (for example) display in the UI that the user has selected the
    // default device, rather than showing that they selected the specific
    // device that happens to be default now.
    const selectedMicrophone = getPreferredAudioInputDevice();
    const selectedSpeaker = getPreferredAudioOutputDevice();

    const preferredCamera = getPreferredVideoInputDevice();
    const selectedCamera = findBestMatchingCameraId({
      available: availableCameras,
      preferred: preferredCamera,
    });

    return {
      availableMicrophones,
      availableSpeakers,
      selectedMicrophone,
      selectedSpeaker,
      availableCameras,
      selectedCamera,
    };
  }

  async getMediaDeviceSettings(): Promise<MediaDeviceSettings> {
    return this.#getMediaDeviceSettingsWithPrefetchedDevices(
      undefined,
      undefined
    );
  }

  #setAudioInput(device: AudioDevice | null) {
    if (device == null) {
      log.error(
        'MediaDevice: findBestMatchingAudioDevice found no microphones'
      );
      this.#appliedMicrophoneId = undefined;
      return;
    }
    this.#appliedMicrophoneId = device.uniqueId;

    log.info(
      'MediaDevice: setPreferredMicrophone',
      truncateForLogging(device.name),
      truncateForLogging(device.uniqueId)
    );

    drop(
      (async () => {
        try {
          await RingRTC.setAudioInputById(device.uniqueId);
        } catch {
          if (this.#appliedMicrophoneId === device.uniqueId) {
            this.#appliedMicrophoneId = undefined;
          }
          // TODO: DESKTOP-10656: handle this error case
          log.error('MediaDevice: failed to set audio input');
        }
      })()
    );
  }

  #setAudioOutput(device: AudioDevice | null) {
    if (device == null) {
      log.error('MediaDevice: findBestMatchingAudioDevice found no speakers');
      this.#appliedSpeakerId = undefined;
      return;
    }
    this.#appliedSpeakerId = device.uniqueId;

    log.info(
      'MediaDevice: setSelectedSpeaker',
      truncateForLogging(device.name),
      truncateForLogging(device.uniqueId)
    );

    drop(
      (async () => {
        try {
          await RingRTC.setAudioOutputById(device.uniqueId);
        } catch {
          if (this.#appliedSpeakerId === device.uniqueId) {
            this.#appliedSpeakerId = undefined;
          }
          // TODO: DESKTOP-10656: handle this error case
          log.error('MediaDevice: failed to set audio output');
        }
      })()
    );
  }

  setPreferredMicrophone(pref: AudioDevicePref): void {
    if (this.#mediaDeviceSettings === undefined) {
      log.error(
        'MediaDevice: setPreferredMicrophone with missing #mediaDeviceSettings'
      );
      return;
    }
    drop(setPreferredAudioInputDevice(pref));
    this.#setAudioInput(
      findBestMatchingAudioDevice({
        available: this.#mediaDeviceSettings.availableMicrophones,
        preferred: pref,
      })
    );
  }

  setSelectedSpeaker(pref: AudioDevicePref): void {
    if (this.#mediaDeviceSettings === undefined) {
      log.error(
        'MediaDevice: setSelectedSpeaker with missing #mediaDeviceSettings'
      );
      return;
    }
    drop(setPreferredAudioOutputDevice(pref));
    this.#setAudioOutput(
      findBestMatchingAudioDevice({
        available: this.#mediaDeviceSettings.availableSpeakers,
        preferred: pref,
      })
    );
  }

  async enableLocalCamera(mode: CallMode): Promise<void> {
    // oxlint-disable-next-line typescript/await-thenable
    await window.reduxActions.globalModals.ensureSystemMediaPermissions(
      'camera',
      'call'
    );

    await this.#videoCapturer.enableCapture(
      mode === CallMode.Direct ? DIRECT_CALL_OPTIONS : GROUP_CALL_OPTIONS
    );
  }

  async enableCaptureAndSend(
    call: GroupCall | Call,
    options = call instanceof GroupCall
      ? GROUP_CALL_OPTIONS
      : DIRECT_CALL_OPTIONS,
    logId = 'enableCaptureAndSend'
  ): Promise<void> {
    try {
      await this.#videoCapturer.enableCaptureAndSend(call, options);
    } catch (err) {
      log.error(
        `${
          logId ?? 'enableCaptureAndSend'
        }: Failed to enable camera and start sending:`,
        Errors.toLogFormat(err)
      );
    }
  }

  disableLocalVideo(): void {
    this.#videoCapturer.disable();
  }

  async setSelectedCamera(device: string): Promise<void> {
    drop(setPreferredVideoInputDevice(device));
    await this.#setCamera(device);
  }

  async #setCamera(deviceId: string): Promise<void> {
    log.info('MediaDevice: selecting camera', deviceId);
    this.#appliedCameraId = deviceId;
    try {
      await this.#videoCapturer.setPreferredDevice(deviceId);
    } catch (error) {
      if (this.#appliedCameraId === deviceId) {
        this.#appliedCameraId = undefined;
      }
      log.error('MediaDevice: failed to set camera', Errors.toLogFormat(error));
    }
  }

  async handleCallingMessage(
    envelope: ProcessedEnvelope,
    callingMessage: Proto.CallMessage
  ): Promise<void> {
    const logId = `CallingClass.handleCallingMessage(${envelope.timestamp})`;
    log.info(logId);

    const enableIncomingCalls = getIncomingCallNotification();
    if (callingMessage.offer && !enableIncomingCalls) {
      // Drop offers silently if incoming call notifications are disabled.
      log.info(`${logId}: Incoming calls are disabled, ignoring call offer.`);
      return;
    }

    const remoteUserId = envelope.sourceServiceId;
    const remoteDeviceId = this.#parseDeviceId(envelope.sourceDevice);
    if (!remoteUserId || !remoteDeviceId || !this.#localDeviceId) {
      log.error(`${logId}: Missing identifier, ignoring call message.`);
      return;
    }

    const senderIdentityRecord =
      await signalProtocolStore.getOrMigrateIdentityRecord(remoteUserId);
    if (!senderIdentityRecord) {
      log.error(
        `${logId}: Missing sender identity record; ignoring call message.`
      );
      return;
    }
    const senderIdentityKey = senderIdentityRecord.publicKey.subarray(1); // Ignore the type header, it is not used.

    const ourAci = itemStorage.user.getCheckedAci();

    const receiverIdentityRecord =
      signalProtocolStore.getIdentityRecord(ourAci);
    if (!receiverIdentityRecord) {
      log.error(
        `${logId}: Missing receiver identity record; ignoring call message.`
      );
      return;
    }
    const receiverIdentityKey = receiverIdentityRecord.publicKey.subarray(1); // Ignore the type header, it is not used.

    const conversation = window.ConversationController.get(remoteUserId);
    if (!conversation) {
      log.error(`${logId}: Missing conversation; ignoring call message.`);
      return;
    }

    if (
      callingMessage.offer &&
      !conversation.getAccepted({ ignoreEmptyConvo: true })
    ) {
      if (isPniString(envelope.destinationServiceId)) {
        log.info(
          `${logId}: Conversation was not approved by user; ` +
            'ignoring call message on PNI.'
        );
        return;
      }

      log.info(
        `${logId}: Conversation was not approved by user; ` +
          'rejecting call message.'
      );

      const { id: callId } = callingMessage.offer;
      assertDev(callId != null, 'Call ID missing from offer');

      const hangup = new HangupMessage(
        callId,
        HangupType.NeedPermission,
        remoteDeviceId
      );

      const message = new CallingMessage();
      message.hangup = hangup;

      await this.#handleOutgoingSignaling(remoteUserId, message);

      const wasVideoCall =
        callingMessage.offer.type ===
        Proto.CallMessage.Offer.Type.OFFER_VIDEO_CALL;

      const peerId = getPeerIdFromConversation(conversation.attributes);
      const eventTimestamp = envelope.timestamp;
      const callDetails = getCallDetailsFromEndedDirectCall({
        callId,
        peerId,
        ringerId: remoteUserId, // Incoming call
        wasVideoCall,
        eventTimestamp,
      });
      const localCallEvent = LocalCallEvent.Missed;
      const callEvent = getCallEventDetails({
        callDetails,
        event: localCallEvent,
        eventSource: 'CallingClass.handleCallingMessage',
        eventTimestamp,
      });
      const {
        receivedAtCounter,
        receivedAtDate: receivedAtMS,
        serverGuid,
      } = envelope;
      await updateCallHistoryFromLocalEvent({
        callEvent,
        receivedAtCounter,
        receivedAtMS,
        serverGuid,
      });

      return;
    }

    const sourceServiceId = envelope.sourceServiceId
      ? uuidToBytes(envelope.sourceServiceId)
      : undefined;

    const messageAgeSec = envelope.messageAgeSec ? envelope.messageAgeSec : 0;

    log.info(`${logId}: Handling in RingRTC`);

    RingRTC.handleCallingMessage(protoToCallingMessage(callingMessage), {
      remoteUserId,
      remoteUuid: sourceServiceId,
      remoteDeviceId,
      localDeviceId: this.#localDeviceId,
      ageSec: messageAgeSec,
      receivedAtCounter: envelope.receivedAtCounter,
      receivedAtDate: envelope.receivedAtDate,
      senderIdentityKey,
      receiverIdentityKey,
    });
  }

  async #selectPreferredDevices(settings: MediaDeviceSettings): Promise<void> {
    if (settings.selectedMicrophone) {
      const microphone = findBestMatchingAudioDevice({
        available: settings.availableMicrophones,
        preferred: settings.selectedMicrophone,
      });
      if (microphone?.uniqueId !== this.#appliedMicrophoneId) {
        this.#setAudioInput(microphone);
      }
    }

    if (settings.selectedSpeaker) {
      const speaker = findBestMatchingAudioDevice({
        available: settings.availableSpeakers,
        preferred: settings.selectedSpeaker,
      });
      if (speaker?.uniqueId !== this.#appliedSpeakerId) {
        this.#setAudioOutput(speaker);
      }
    }

    const { selectedCamera } = settings;
    if (!selectedCamera) {
      this.#appliedCameraId = undefined;
    } else if (selectedCamera !== this.#appliedCameraId) {
      await this.#setCamera(selectedCamera);
    }
  }

  async #requestPermissions(isVideoCall: boolean): Promise<boolean> {
    const microphonePermission = await requestMicrophonePermissions(true);
    if (microphonePermission) {
      if (isVideoCall) {
        return requestCameraPermissions({ forCalling: true });
      }

      return true;
    }

    return false;
  }

  async #handleSendCallMessage(
    recipient: Uint8Array<ArrayBuffer>,
    data: Uint8Array<ArrayBuffer>,
    urgency: CallMessageUrgency
  ): Promise<boolean> {
    const userId = bytesToUuid(recipient);
    if (!userId) {
      log.error('handleSendCallMessage(): bad recipient UUID');
      return false;
    }
    const message = new CallingMessage();
    message.opaque = new OpaqueMessage();
    message.opaque.data = data;
    return this.#handleOutgoingSignaling(userId, message, urgency);
  }

  // Used to send a variety of group call messages, including the initial call message
  async #handleSendCallMessageToGroup(
    groupIdBytes: Uint8Array<ArrayBuffer>,
    data: Uint8Array<ArrayBuffer>,
    urgency: CallMessageUrgency,
    overrideRecipients: Array<Uint8Array<ArrayBuffer>> = []
  ): Promise<boolean> {
    const groupId = Bytes.toBase64(groupIdBytes);
    const conversation = window.ConversationController.get(groupId);
    if (!conversation) {
      log.error('handleSendCallMessageToGroup(): could not find conversation');
      return false;
    }

    // If this message isn't droppable, we'll wake up recipient devices. The important one
    //   is the first message to start the call.
    const urgent = urgency === CallMessageUrgency.HandleImmediately;

    try {
      let recipients: Array<ServiceIdString> = [];
      let isPartialSend = false;
      if (overrideRecipients.length > 0) {
        // Send only to the overriding recipients.
        overrideRecipients.forEach(recipient => {
          const serviceId = bytesToUuid(recipient);
          if (!serviceId) {
            log.error(
              'handleSendCallMessageToGroup(): missing recipient serviceId'
            );
          } else {
            assertDev(
              isServiceIdString(serviceId),
              'remoteServiceId is not a serviceId'
            );
            recipients.push(serviceId);
          }
        });
        isPartialSend = true;
      } else {
        // Send to all members in the group.
        recipients = conversation.getRecipients();
      }

      const callingMessage = new CallingMessage();
      callingMessage.opaque = new OpaqueMessage();
      callingMessage.opaque.data = data;

      const proto = callingMessageToProto(callingMessage, urgency);
      const protoBytes = Proto.CallMessage.encode(proto);
      const protoBase64 = Bytes.toBase64(protoBytes);

      await conversationJobQueue.add({
        type: 'CallingMessage',
        conversationId: conversation.id,
        protoBase64,
        urgent,
        isPartialSend,
        recipients,
        groupId,
      });

      log.info('handleSendCallMessageToGroup() completed successfully');
      return true;
    } catch (err) {
      const errorString = Errors.toLogFormat(err);
      log.error(
        `handleSendCallMessageToGroup() failed to queue job: ${errorString}`
      );
      return false;
    }
  }

  async #handleGroupCallRingUpdate(
    groupIdBytes: Uint8Array<ArrayBuffer>,
    ringId: bigint,
    ringerBytes: Uint8Array<ArrayBuffer>,
    update: RingUpdate
  ): Promise<void> {
    log.info(`handleGroupCallRingUpdate(): got ring update ${update}`);

    const groupId = Bytes.toBase64(groupIdBytes);

    const ringerUuid = bytesToUuid(ringerBytes);
    if (!ringerUuid) {
      log.error('handleGroupCallRingUpdate(): ringerUuid was invalid');
      return;
    }
    const ringerAci = normalizeAci(ringerUuid, 'handleGroupCallRingUpdate');

    const conversation = window.ConversationController.get(groupId);
    if (!conversation) {
      log.error('handleGroupCallRingUpdate(): could not find conversation');
      return;
    }

    if (update === RingUpdate.Requested) {
      this.#reduxInterface?.peekNotConnectedGroupCall({
        callMode: CallMode.Group,
        conversationId: conversation.id,
        callIdAwaitingPeek: getCallIdFromRing(ringId),
      });
    }

    const logId = getLogId({
      source: 'CallingClass.handleGroupCallRingUpdate',
      conversation,
    });
    log.info(logId);

    if (conversation.isBlocked()) {
      log.warn(`${logId}: is blocked`);
      return;
    }

    if (!conversation.getAccepted({ ignoreEmptyConvo: true })) {
      log.warn(`${logId}: conversation has not been accepted`);
      return;
    }

    const ourAci = itemStorage.user.getCheckedAci();

    if (conversation.get('left') || !conversation.hasMember(ourAci)) {
      log.warn(`${logId}: we left the group`);
      return;
    }

    if (!conversation.hasMember(ringerAci)) {
      log.warn(`${logId}: they left the group`);
      return;
    }

    if (conversation.get('terminated')) {
      log.warn(`${logId}: update to terminated group`);
      return;
    }

    if (
      conversation.get('announcementsOnly') &&
      !conversation.isAdmin(ringerAci)
    ) {
      log.warn(`${logId}: non-admin update to announcement-only group`);
      return;
    }

    const conversationId = conversation.id;

    let shouldRing = false;

    if (update === RingUpdate.Requested) {
      if (await wasGroupCallRingPreviouslyCanceled(ringId)) {
        RingRTC.cancelGroupRing(groupIdBytes, ringId, null);
      } else if (this.#areAnyCallsActiveOrRinging()) {
        RingRTC.cancelGroupRing(groupIdBytes, ringId, RingCancelReason.Busy);
      } else if (
        conversation.isMuted() &&
        !getNotifyWhileMutedForConversation(conversation.attributes).calls
      ) {
        log.info(
          `${logId}: not notifying for calls while muted. Ignoring ring request`
        );
      } else if (getIncomingCallNotification()) {
        shouldRing = true;
      } else {
        log.info(
          'Incoming calls are disabled. Ignoring group call ring request'
        );
      }
    } else {
      await processGroupCallRingCancellation(ringId);
    }

    if (shouldRing) {
      log.info('handleGroupCallRingUpdate: ringing');
      this.#reduxInterface?.receiveIncomingGroupCall({
        conversationId,
        ringId,
        ringerAci,
      });
    } else {
      log.info('handleGroupCallRingUpdate: canceling the existing ring');
      this.#reduxInterface?.cancelIncomingGroupCallRing({
        conversationId,
        ringId,
      });
    }

    const localEventFromRing = getLocalCallEventFromRingUpdate(update);
    if (localEventFromRing != null) {
      const callId = getCallIdFromRing(ringId);
      const eventTimestamp = Date.now();
      const callDetails = getCallDetailsFromGroupCallMeta({
        peerId: groupId,
        groupCallMeta: {
          callId,
          ringerId: ringerAci,
        },
        eventTimestamp,
      });
      let localEventForCall;
      if (localEventFromRing === LocalCallEvent.Missed) {
        localEventForCall = LocalCallEvent.Missed;
      } else {
        localEventForCall = shouldRing
          ? LocalCallEvent.Ringing
          : LocalCallEvent.Started;
      }
      const callEvent = getCallEventDetails({
        callDetails,
        event: localEventForCall,
        eventSource: 'CallingClass.handleGroupCallRingUpdate',
        eventTimestamp,
      });
      await updateCallHistoryFromLocalEvent({
        callEvent,
      });
    }
  }

  // Used for all 1:1 call messages, including the initial message to start the call
  async #handleOutgoingSignaling(
    remoteUserId: UserId,
    message: CallingMessage,
    urgency?: CallMessageUrgency
  ): Promise<boolean> {
    assertDev(
      isServiceIdString(remoteUserId),
      'remoteUserId is not a service id'
    );
    const conversation = window.ConversationController.getOrCreate(
      remoteUserId,
      'private'
    );

    // We want 1:1 call initiate messages to wake up recipient devices, but not others
    const urgent =
      urgency === CallMessageUrgency.HandleImmediately ||
      Boolean(message.offer);

    try {
      const proto = callingMessageToProto(message, urgency);
      const protoBytes = Proto.CallMessage.encode(proto);
      const protoBase64 = Bytes.toBase64(protoBytes);

      const job = await conversationJobQueue.add({
        type: 'CallingMessage',
        conversationId: conversation.id,
        protoBase64,
        urgent,
      });

      const failAfterTimeout = async () => {
        await sleep(OUTGOING_SIGNALING_WAIT);
        throw new Error('Ran out of time');
      };
      await Promise.race([job.completion, failAfterTimeout()]);

      return true;
    } catch (err) {
      const errorString = Errors.toLogFormat(err);
      log.error(
        `handleOutgoingSignaling() failed to queue job or send: ${errorString}`
      );
      return false;
    }
  }

  // If we return null here, we hang up the call.
  async #handleIncomingCall(call: Call): Promise<boolean> {
    if (!this.#reduxInterface || !this.#localDeviceId) {
      log.error(
        'handleIncomingCall: Missing required objects, ignoring incoming call.'
      );
      return false;
    }

    const conversation = window.ConversationController.get(call.remoteUserId);
    if (!conversation) {
      log.error(
        'handleIncomingCall: Missing conversation, ignoring incoming call.'
      );
      return false;
    }

    const logId = getLogId({
      source: 'CallingClass.handleIncomingCall',
      conversation,
    });
    log.info(logId);

    if (conversation.isBlocked()) {
      log.warn(`${logId}: ${conversation.idForLogging()} is blocked`);
      return false;
    }

    if (
      conversation.isMuted() &&
      !getNotifyWhileMutedForConversation(conversation.attributes).calls
    ) {
      log.info(`${logId}: not notifying for calls while muted, ignoring`);

      const eventTimestamp = Date.now();
      const callEvent = getCallEventDetails({
        callDetails: getCallDetailsFromDirectCall({
          peerId: getPeerIdFromConversation(conversation.attributes),
          call,
          eventTimestamp,
        }),
        event: LocalCallEvent.Missed,
        eventSource: 'CallingClass.handleIncomingCall',
        eventTimestamp,
      });
      await updateCallHistoryFromLocalEvent({
        callEvent,
      });

      return false;
    }

    try {
      // The peer must be 'trusted' before accepting a call from them.
      // This is mostly the safety number check, unverified meaning that they were
      // verified before but now they are not.
      const verifiedEnum = await conversation.safeGetVerified();
      if (verifiedEnum === signalProtocolStore.VerifiedStatus.UNVERIFIED) {
        log.info(`${logId}: Peer is not trusted, ignoring incoming call`);

        const localCallEvent = LocalCallEvent.Missed;
        const peerId = getPeerIdFromConversation(conversation.attributes);
        const eventTimestamp = Date.now();
        const callDetails = getCallDetailsFromDirectCall({
          peerId,
          call,
          eventTimestamp,
        });
        const callEvent = getCallEventDetails({
          callDetails,
          event: localCallEvent,
          eventSource: 'CallingClass.handleIncomingCall',
          eventTimestamp,
        });
        await updateCallHistoryFromLocalEvent({
          callEvent,
        });

        return false;
      }

      if (call.endedReason) {
        log.warn(
          `${logId}: Returning early, call ended with reason ${call.endedReason}`
        );
        this.#reduxInterface?.declineCall({ conversationId: conversation.id });
        return false;
      }

      this.#attachToCall(conversation, call);

      this.#reduxInterface.receiveIncomingDirectCall({
        conversationId: conversation.id,
        isVideoCall: call.isVideoCall,
      });

      log.warn(`${logId}: Returning true`);
      return true;
    } catch (err) {
      log.error(`${logId}: Ignoring incoming call: ${Errors.toLogFormat(err)}`);
      return false;
    }
  }

  async #handleRejectedIncomingCallRequest(
    callId: CallId,
    remoteUserId: UserId,
    callRejectReason: CallRejectReason,
    ageInSeconds: number,
    wasVideoCall: boolean,
    receivedAtCounter: number | undefined,
    receivedAtMS?: number
  ) {
    const conversation = window.ConversationController.get(remoteUserId);
    if (!conversation) {
      log.warn('handleRejectedIncomingCallRequest: Conversation not found');
      return;
    }

    const logId = getLogId({
      source: 'handleAutoEndedIncomingCallRequest',
      conversation,
    });
    log.info(logId);

    // Attempt to translate the rejection reason to its CallEndedReason
    // counterpart.
    const callEndedReason =
      this.#convertRingRtcCallRejectReason(callRejectReason);

    const peerId = getPeerIdFromConversation(conversation.attributes);

    // This is extra defensive, just in case RingRTC passes us a bad value. (It probably
    //   won't.)
    const ageInMilliseconds =
      isNormalNumber(ageInSeconds) && ageInSeconds >= 0
        ? ageInSeconds * durations.SECOND
        : 0;
    const eventTimestamp = Date.now() - ageInMilliseconds;

    const callDetails = getCallDetailsFromEndedDirectCall({
      callId,
      peerId,
      ringerId: remoteUserId,
      wasVideoCall,
      eventTimestamp,
    });

    // We classify all of the call rejection events as 'Missed'.
    const callEvent = getCallEventDetails({
      callDetails,
      event: LocalCallEvent.Missed,
      eventSource: 'CallingClass.handleRejectedIncomingCallRequest',
      eventTimestamp,
    });

    if (callRejectReason === CallRejectReason.ReceivedOfferWhileActive) {
      // This is a special case where we won't update our local call, because we have
      // an ongoing active call. The ended call would stomp on the active call.
      log.info(
        `${logId}: Got offer while active for conversation ${conversation?.idForLogging()}`
      );
    } else {
      if (!this.#reduxInterface) {
        log.error(`${logId}: Unable to update redux for call`);
      }

      this.#reduxInterface?.callStateChange({
        acceptedTime: null,
        callEndedReason,
        callState: CallState.Ended,
        conversationId: conversation.id,
      });
    }

    await updateCallHistoryFromLocalEvent({
      callEvent,
      receivedAtCounter,
      receivedAtMS,
    });
  }

  #attachToCall(conversation: ConversationModel, call: Call): void {
    const conversationId = conversation.id;
    this.#callsLookup[conversationId] = call;

    const reduxInterface = this.#reduxInterface;
    if (!reduxInterface) {
      return;
    }

    const logId = getLogId({
      source: 'CallingClass.attachToCall',
      conversation,
    });
    log.info(logId);

    let acceptedTime: number | null = null;

    // oxlint-disable-next-line no-param-reassign
    call.handleStateChanged = async () => {
      if (call.state === CallState.Accepted) {
        acceptedTime ??= Date.now();

        // Start rendering received video frames.
        this.videoRenderer.enable(call);
        if (this.#cameraEnabled) {
          // Start sending video from the camera (if not already).
          drop(this.enableCaptureAndSend(call));
        }
      }
      if (call.state === CallState.Ended) {
        // Stop media since the call has ended.
        this.disableLocalVideo();
        this.videoRenderer.disable();

        this.#stopDeviceReselectionTimer();
        delete this.#callsLookup[conversationId];
      }

      const callEndedReason =
        call.endedReason != null
          ? this.#convertRingRtcDirectCallEndReason(call.endedReason)
          : undefined;

      const localCallEvent = getLocalCallEventFromDirectCall(
        call,
        callEndedReason
      );
      if (localCallEvent != null) {
        const peerId = getPeerIdFromConversation(conversation.attributes);
        const eventTimestamp = Date.now();
        const callDetails = getCallDetailsFromDirectCall({
          peerId,
          call,
          eventTimestamp,
        });
        const callEvent = getCallEventDetails({
          callDetails,
          event: localCallEvent,
          eventSource: 'call.handleStateChanged',
          eventTimestamp,
        });
        await updateCallHistoryFromLocalEvent({
          callEvent,
        });
      }

      if (
        call.state === CallState.Ended &&
        call.summary != null &&
        call.endedReason != null
      ) {
        const callType = call.isVideoCall
          ? CallQualitySurvey.CallType.DIRECT_VIDEO
          : CallQualitySurvey.CallType.DIRECT_VOICE;
        maybeShowCallQualitySurvey(call.summary, callType);
      }

      reduxInterface.callStateChange({
        conversationId,
        callState: call.state,
        callEndedReason,
        acceptedTime,
      });
    };

    // oxlint-disable-next-line no-param-reassign
    call.handleRemoteAudioEnabled = () => {
      reduxInterface.remoteAudioChange({
        conversationId,
        hasAudio: call.remoteAudioEnabled,
      });
    };
    // oxlint-disable-next-line no-param-reassign
    call.handleRemoteVideoEnabled = () => {
      reduxInterface.remoteVideoChange({
        conversationId,
        hasVideo: call.remoteVideoEnabled,
      });
    };

    // oxlint-disable-next-line no-param-reassign
    call.handleRemoteSharingScreen = () => {
      reduxInterface.remoteSharingScreenChange({
        conversationId,
        isSharingScreen: call.remoteSharingScreen,
      });
    };

    // oxlint-disable-next-line no-param-reassign
    call.handleAudioLevels = () => {
      window.SignalCI?.maybeUpdateMaxAudioLevel(call.remoteAudioLevel);
      reduxInterface.directCallAudioLevelsChange({
        conversationId,
        localAudioLevel: call.outgoingAudioLevel,
        remoteAudioLevel: call.remoteAudioLevel,
      });
    };

    // oxlint-disable-next-line no-param-reassign
    call.handleLowBandwidthForVideo = _recovered => {
      // TODO: Implement handling of "low outgoing bandwidth for video" notification.
    };
  }

  async #handleLogMessage(
    level: CallLogLevel,
    fileName: string,
    line: number,
    message: string
  ) {
    switch (level) {
      case CallLogLevel.Info:
        ringrtcLog.info(`${fileName}:${line} ${message}`);
        break;
      case CallLogLevel.Warn:
        ringrtcLog.warn(`${fileName}:${line} ${message}`);
        break;
      case CallLogLevel.Error:
        ringrtcLog.error(`${fileName}:${line} ${message}`);
        break;
      default:
        break;
    }
  }

  async #handleSendHttpRequest(
    requestId: number,
    url: string,
    method: HttpMethod,
    headers: { [name: string]: string },
    body: Uint8Array<ArrayBuffer> | undefined
  ) {
    const httpMethod = RINGRTC_HTTP_METHOD_TO_OUR_HTTP_METHOD.get(method);
    if (httpMethod === undefined) {
      RingRTC.httpRequestFailed(
        requestId,
        `Unknown method: ${JSON.stringify(method)}`
      );
      return;
    }

    let result;
    try {
      result = await makeSfuRequest(url, httpMethod, headers, body);
    } catch (err) {
      if (err.code !== -1) {
        // WebAPI treats certain response codes as errors, but RingRTC still needs to
        // see them. It does not currently look at the response body, so we're giving
        // it an empty one.
        RingRTC.receivedHttpResponse(requestId, err.code, new Uint8Array(0));
      } else {
        log.error('handleSendHttpRequest: fetch failed with error', err);
        RingRTC.httpRequestFailed(requestId, String(err));
      }
      return;
    }

    RingRTC.receivedHttpResponse(
      requestId,
      result.response.status,
      result.data
    );
  }

  #getRemoteUserIdFromConversation(
    conversation: ConversationModel
  ): UserId | undefined | null {
    const recipients = conversation.getRecipients();
    if (recipients.length !== 1) {
      return undefined;
    }
    return recipients[0];
  }

  get #localDeviceId(): DeviceId | null {
    return this.#parseDeviceId(itemStorage.user.getDeviceId());
  }

  #parseDeviceId(deviceId: number | string | undefined): DeviceId | null {
    if (typeof deviceId === 'string') {
      return parseInt(deviceId, 10);
    }
    if (typeof deviceId === 'number') {
      return deviceId;
    }
    return null;
  }

  #getRemoteAndOverrideConfigValues(): {
    dredDuration: number | undefined;
    enableVp9Encode: boolean | undefined;
    enableVp9Decode: boolean | undefined;
    directMaxBitrate: number | undefined;
    groupMaxBitrate: number | undefined;
    isGroupSvcEnabled: boolean | undefined;
    groupSvcMode: string | undefined;
    groupSvcModeForScreenshare: string | undefined;
    callStatsIntervalSecs: number | undefined;
  } {
    function dredDuration(version: string): number | undefined {
      const override = itemStorage.get('dredDuration');
      if (override) {
        return override;
      }

      if (isProduction(version)) {
        return tryParseInt(
          RemoteConfig.getValue('desktop.calling.dredDuration.prod')
        );
      }

      if (isBeta(version)) {
        return tryParseInt(
          RemoteConfig.getValue('desktop.calling.dredDuration.beta')
        );
      }

      if (isAlpha(version)) {
        return tryParseInt(
          RemoteConfig.getValue('desktop.calling.dredDuration.alpha')
        );
      }

      return undefined;
    }

    function isGroupSvcEnabled(): boolean {
      return (
        itemStorage.get('isGroupSvcEnabled') ??
        RemoteConfig.isEnabled('desktop.calling.enableSvc')
      );
    }

    function groupSvcMode(): string | undefined {
      return (
        itemStorage.get('groupSvcMode') ??
        RemoteConfig.getValue('desktop.calling.svcMode')
      );
    }

    function groupSvcModeForScreenshare(): string | undefined {
      return (
        itemStorage.get('groupSvcModeForScreenshare') ??
        RemoteConfig.getValue('desktop.calling.svcModeForScreenshare')
      );
    }

    function groupSvcMaxBitrateBps(): number | undefined {
      return (
        itemStorage.get('groupMaxBitrate') ??
        tryParseInt(RemoteConfig.getValue('desktop.calling.svcMaxBitrateBps'))
      );
    }

    function tryParseInt(v: string | undefined): number | undefined {
      try {
        return parseIntOrThrow(v, 'invalid');
      } catch (e) {
        return undefined;
      }
    }

    const version = window.SignalContext.getVersion();

    return {
      dredDuration: dredDuration(version),
      enableVp9Encode: itemStorage.get('enableVp9Encode'),
      enableVp9Decode: itemStorage.get('enableVp9Decode'),
      directMaxBitrate: itemStorage.get('directMaxBitrate'),
      groupMaxBitrate: groupSvcMaxBitrateBps(),
      isGroupSvcEnabled: isGroupSvcEnabled(),
      groupSvcMode: groupSvcMode(),
      groupSvcModeForScreenshare: groupSvcModeForScreenshare(),
      callStatsIntervalSecs: itemStorage.get('callStatsIntervalSecs'),
    };
  }

  async #getIceServers(): Promise<Array<IceServerType>> {
    function iceServerConfigToList(
      iceServerConfig: GetIceServersResultType
    ): Array<IceServerType> {
      if (!iceServerConfig.relays) {
        return [];
      }

      return iceServerConfig.relays.flatMap(iceServerGroup => [
        {
          hostname: iceServerGroup.hostname ?? '',
          username: iceServerGroup.username,
          password: iceServerGroup.password,
          urls: (iceServerGroup.urlsWithIps ?? []).slice(),
        },
        {
          hostname: '',
          username: iceServerGroup.username,
          password: iceServerGroup.password,
          urls: (iceServerGroup.urls ?? []).slice(),
        },
      ]);
    }

    const currentTime = Date.now();
    if (
      this.#iceServersCache &&
      currentTime < this.#iceServersCache.expirationTimestamp
    ) {
      // Use the cached value for iceServers.
      return this.#iceServersCache.iceServers;
    }

    let iceServers: Array<IceServerType> = [];
    // Set the default cache expiration time to now + 0.
    let expirationTimestamp = currentTime;

    const iceServerConfig = await getIceServers();

    // Advance the next expiration time to the minimum provided ttl value,
    // or if there were none, use 0 to disable the cache.
    const minTtl = (iceServerConfig.relays ?? []).reduce(
      (min, { ttl }) => Math.min(min, ttl ?? 0),
      Infinity
    );

    expirationTimestamp += minTtl !== Infinity ? minTtl * durations.SECOND : 0;

    // Prioritize ice servers with IPs to avoid DNS entries and only include
    // hostname with urlsWithIps.
    iceServers = iceServerConfigToList(iceServerConfig);

    if (this._iceServerOverride) {
      if (typeof this._iceServerOverride === 'string') {
        if (ICE_SERVER_IS_IP_LIKE.test(this._iceServerOverride)) {
          const iceServer = iceServers[0];
          strictAssert(iceServer, 'Missing iceServers[0]');
          iceServer.urls = [this._iceServerOverride];
          iceServers = [iceServer];
        } else {
          const iceServer = iceServers[1];
          strictAssert(iceServer, 'Missing iceServers[1]');
          iceServer.urls = [this._iceServerOverride];
          iceServers = [iceServer];
        }
      } else {
        iceServers = iceServerConfigToList(this._iceServerOverride);
      }
    }

    if (iceServers.length > 0) {
      // Update the cached value for iceServers.
      this.#iceServersCache = { iceServers, expirationTimestamp };
    }
    return iceServers;
  }

  async #handleStartCall(call: Call): Promise<boolean> {
    const conversation = window.ConversationController.get(call.remoteUserId);
    if (!conversation) {
      log.error(
        'CallingClass.handleStartCall: Missing conversation, ignoring incoming call.'
      );
      return false;
    }

    const logId = getLogId({
      source: 'CallingClass.handleStartCall',
      conversation,
    });
    log.info(logId);

    if (call.endedReason) {
      log.warn(
        `${logId}: Returning early, call ended with reason ${call.endedReason}`
      );
      this.#reduxInterface?.declineCall({ conversationId: conversation.id });
      return false;
    }

    const iceServers = await this.#getIceServers();
    const config = this.#getRemoteAndOverrideConfigValues();

    // We do this again, since getIceServers is a call that can take some time
    if (call.endedReason) {
      log.warn(
        `${logId}: Returning early, call ended with reason ${call.endedReason}`
      );
      this.#reduxInterface?.declineCall({ conversationId: conversation.id });
      return false;
    }

    const shouldRelayCalls = getAlwaysRelayCalls();

    // If the peer is not a Signal Connection, force IP hiding.
    const isContactUntrusted = !isSignalConnection(conversation.attributes);

    const callSettings: CallSettings = {
      iceServers,
      hideIp: shouldRelayCalls || isContactUntrusted,
      dataMode: DataMode.Normal,
      audioLevelsIntervalMillis: AUDIO_LEVEL_INTERVAL_MS,
      dredDuration: config.dredDuration,
      enableVp9Encode: config.enableVp9Encode,
      enableVp9Decode: config.enableVp9Decode,
      statsIntervalSecs: config.callStatsIntervalSecs,
    };

    log.info('CallingClass.handleStartCall(): Proceeding');
    RingRTC.proceed(call.callId, callSettings);

    return true;
  }

  async #handleOutputDeviceChanged(devices: AudioDeviceList): Promise<void> {
    const newSettings = await this.#getMediaDeviceSettingsWithPrefetchedDevices(
      undefined,
      devices
    );
    return this.#maybeUpdateDevices(newSettings);
  }

  async #handleInputDeviceChanged(devices: AudioDeviceList): Promise<void> {
    const newSettings = await this.#getMediaDeviceSettingsWithPrefetchedDevices(
      devices,
      undefined
    );
    return this.#maybeUpdateDevices(newSettings);
  }

  async #handleSettleStartPlayback(
    success: boolean,
    device: AudioDevice | undefined
  ): Promise<void> {
    if (!success) {
      log.error(
        'Failed to start playback with ',
        cleanAudioDeviceForLogging(device)
      );
    }
  }

  async #handleSettleStartRecording(
    success: boolean,
    device: AudioDevice | undefined
  ): Promise<void> {
    if (!success) {
      log.error(
        'Failed to start recording with ',
        cleanAudioDeviceForLogging(device)
      );
    }
  }

  public async updateCallHistoryForAdhocCall(
    roomId: string,
    joinState: GroupCallJoinState | null,
    peekInfo: PeekInfo | null
  ): Promise<void> {
    if (!peekInfo?.eraId) {
      return;
    }
    const callId = getCallIdFromEra(peekInfo.eraId);

    try {
      let localCallEvent;
      if (joinState === GroupCallJoinState.Joined) {
        localCallEvent = LocalCallEvent.Accepted;
      } else if (peekInfo && peekInfo.devices.length > 0) {
        localCallEvent = LocalCallEvent.Started;
      } else {
        return;
      }

      const eventTimestamp = Date.now();
      const callDetails = getCallDetailsForAdhocCall({
        peerId: roomId,
        callId,
        eventTimestamp,
      });
      const callEvent = getCallEventDetails({
        callDetails,
        event: localCallEvent,
        eventSource: 'CallingClass.updateCallHistoryForAdhocCall',
        eventTimestamp: callDetails.timestamp,
      });
      await updateAdhocCallHistory(callEvent);
    } catch (error) {
      log.error(
        'CallingClass.updateCallHistoryForAdhocCall: Error updating state',
        Errors.toLogFormat(error)
      );
    }
  }

  public async updateCallHistoryForGroupCallOnLocalChanged(
    conversationId: string,
    joinState: GroupCallJoinState | null,
    peekInfo: PeekInfo | null
  ): Promise<void> {
    const groupCallMeta = getGroupCallMeta(peekInfo);
    if (!groupCallMeta) {
      return;
    }

    try {
      const localCallEvent = getLocalCallEventFromJoinState(
        joinState,
        groupCallMeta
      );

      if (!localCallEvent) {
        return;
      }

      const conversation = window.ConversationController.get(conversationId);
      strictAssert(
        conversation != null,
        'CallingClass.updateCallHistoryForGroupCallOnLocalChanged: Missing conversation'
      );
      const peerId = getPeerIdFromConversation(conversation.attributes);

      const eventTimestamp = Date.now();
      const callDetails = getCallDetailsFromGroupCallMeta({
        peerId,
        groupCallMeta,
        eventTimestamp,
      });
      const callEvent = getCallEventDetails({
        callDetails,
        event: localCallEvent,
        eventSource: 'CallingClass.updateCallHistoryForGroupCallOnLocalChanged',
        eventTimestamp,
      });
      await updateCallHistoryFromLocalEvent({
        callEvent,
      });
    } catch (error) {
      log.error(
        'CallingClass.updateCallHistoryForGroupCallOnLocalChanged: Error updating state',
        Errors.toLogFormat(error)
      );
    }
  }

  public async updateCallHistoryForGroupCallOnPeek(
    conversationId: string,
    joinState: GroupCallJoinState | null,
    peekInfo: PeekInfo | null
  ): Promise<void> {
    const groupCallMeta = getGroupCallMeta(peekInfo);
    // If we don't have the necessary pieces to peek, bail. (It's okay if we don't.)
    if (groupCallMeta == null) {
      return;
    }

    const creatorConversation = window.ConversationController.get(
      groupCallMeta.ringerId
    );

    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      log.error(
        'updateCallHistoryForGroupCallOnPeek(): could not find conversation'
      );
      return;
    }

    const peerId = getPeerIdFromConversation(conversation.attributes);

    const callHistory = await DataReader.getCallHistory(
      groupCallMeta.callId,
      peerId
    );

    const isNewCall =
      callHistory == null || isGroupCallHistoryWithUnknownCreator(callHistory);

    if (isNewCall) {
      const localCallEvent = getLocalCallEventFromJoinState(
        joinState,
        groupCallMeta
      );
      if (localCallEvent != null) {
        const eventTimestamp = Date.now();
        const callDetails = getCallDetailsFromGroupCallMeta({
          peerId,
          groupCallMeta,
          eventTimestamp: callHistory?.timestamp ?? eventTimestamp,
        });
        const callEvent = getCallEventDetails({
          callDetails,
          event: localCallEvent,
          eventSource: 'CallingClass.updateCallHistoryForGroupCallOnPeek',
          eventTimestamp,
        });
        await updateCallHistoryFromLocalEvent({
          callEvent,
        });
      }
    }

    const wasStartedByMe = Boolean(
      creatorConversation && isMe(creatorConversation.attributes)
    );
    const isAnybodyElseInGroupCall = Boolean(peekInfo?.devices.length);

    if (
      isNewCall &&
      !wasStartedByMe &&
      isAnybodyElseInGroupCall &&
      !conversation.isMuted()
    ) {
      await this.#notifyForGroupCall(conversation, creatorConversation);
    }
  }

  async #notifyForGroupCall(
    conversation: Readonly<ConversationModel>,
    creatorConversation: undefined | Readonly<ConversationModel>
  ): Promise<void> {
    let notificationTitle: string;
    let notificationMessage: string;
    let url: string | undefined;
    let absolutePath: string | undefined;

    switch (notificationService.getNotificationSetting()) {
      case NotificationSetting.Off: {
        return;
      }
      case NotificationSetting.NoNameOrMessage: {
        notificationTitle = FALLBACK_NOTIFICATION_TITLE;
        notificationMessage = i18n(
          'icu:calling__call-notification__started-by-someone'
        );
        break;
      }
      default: {
        // These fallbacks exist just in case something unexpected goes wrong.
        notificationTitle =
          conversation?.getTitle() || FALLBACK_NOTIFICATION_TITLE;
        notificationMessage = creatorConversation
          ? i18n('icu:calling__call-notification__started', {
              name: creatorConversation.getTitle(),
            })
          : i18n('icu:calling__call-notification__started-by-someone');
        const iconData = await conversation.getAvatarOrIdenticon();
        url = iconData.url;
        absolutePath = iconData.absolutePath;
        break;
      }
    }

    notificationService.rawNotify({
      conversationId: conversation.id,
      iconAbsolutePath: absolutePath ?? null,
      iconUrl: url ?? null,
      body: notificationMessage,
      type: NotificationType.IncomingGroupCall,
      silent: false,
      title: notificationTitle,
    });
  }

  async notifyForCall(
    conversationId: string,
    title: string,
    isVideoCall: boolean
  ): Promise<void> {
    if (window.SignalContext.activeWindowService.isActive()) {
      return;
    }

    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      log.error('notifyForCall: conversation not found');
      return;
    }

    let notificationTitle: string;
    let url: string | undefined;
    let absolutePath: string | undefined;

    const notificationSetting = notificationService.getNotificationSetting();
    switch (notificationSetting) {
      case NotificationSetting.Off: {
        return;
      }
      case NotificationSetting.NoNameOrMessage: {
        notificationTitle = FALLBACK_NOTIFICATION_TITLE;
        break;
      }
      case NotificationSetting.NameOnly:
      case NotificationSetting.NameAndMessage: {
        notificationTitle = title;

        const iconData = await conversation.getAvatarOrIdenticon();
        url = iconData.url;
        absolutePath = iconData.absolutePath;
        break;
      }
      default: {
        log.error(Errors.toLogFormat(missingCaseError(notificationSetting)));
        notificationTitle = FALLBACK_NOTIFICATION_TITLE;
        break;
      }
    }

    notificationService.rawNotify({
      conversationId,
      title: notificationTitle,
      iconAbsolutePath: absolutePath ?? null,
      iconUrl: url ?? null,
      body: isVideoCall
        ? i18n('icu:incomingVideoCall')
        : i18n('icu:incomingAudioCall'),
      // The ringtone plays so we don't need sound for the notification
      silent: true,
      type: NotificationType.IncomingCall,
    });
  }

  #areAnyCallsActiveOrRinging(): boolean {
    return this.#reduxInterface?.areAnyCallsActiveOrRinging() ?? false;
  }

  async #cleanExpiredGroupCallRingsAndLoop(): Promise<void> {
    try {
      await cleanExpiredGroupCallRingCancellations();
    } catch (err: unknown) {
      // These errors are ignored here. They should be logged elsewhere and it's okay if
      //   we don't do a cleanup this time.
    }

    setTimeout(() => {
      void this.#cleanExpiredGroupCallRingsAndLoop();
    }, CLEAN_EXPIRED_GROUP_CALL_RINGS_INTERVAL);
  }

  // MacOS: Preload devices to work around delay when first entering call lobby
  // https://bugs.chromium.org/p/chromium/issues/detail?id=1287628
  async #enumerateMediaDevices(): Promise<void> {
    try {
      const microphoneStatus =
        await window.IPC.getMediaAccessStatus('microphone');
      if (microphoneStatus !== 'granted') {
        return;
      }

      drop(window.navigator.mediaDevices.enumerateDevices());
    } catch (error) {
      log.error('enumerateMediaDevices failed:', Errors.toLogFormat(error));
    }
  }

  async prepareCallingAssets(): Promise<void> {
    const manifest = {
      'opus-dred': ['calling-dred_weights-1_6_1-f4aed08a.bin'],
    };

    await Promise.allSettled(
      Object.entries(manifest).map(async ([feature, options]) => {
        await Promise.allSettled(
          options.map(async opt => {
            try {
              if (this.#registeredAssets.has(opt)) {
                log.info('Already registered calling asset', opt);
                return;
              }
              const content = await window.IPC.getOptionalResourceData(opt);
              log.info('Attempting to register calling asset', opt);
              RingRTC.addAsset(feature, { content: new Uint8Array(content) });
              this.#registeredAssets.set(opt, true);
            } catch (e) {
              log.error(
                'Failed to download and register calling asset',
                opt,
                e
              );
            }
          })
        );
      })
    );
  }
}

export const calling = new CallingClass();
