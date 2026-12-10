// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { RefObject } from 'react';
import lodash from 'lodash';
import type { ReadonlyDeep } from 'type-fest';
import {
  CallLinkRootKey,
  CallEndReason,
  type Reaction as CallReaction,
  type CallSummary,
} from '@signalapp/ringrtc';
import { getOwn } from '../../util/getOwn.std.ts';
import * as Errors from '../../types/errors.std.ts';
import { getIntl, getPlatform } from '../selectors/user.std.ts';
import { isConversationTooBigToRing } from '../../conversations/isConversationTooBigToRing.std.ts';
import { missingCaseError } from '../../util/missingCaseError.std.ts';
import { drop } from '../../util/drop.std.ts';
import {
  DesktopCapturer,
  isNativeMacScreenShareSupported,
  type DesktopCapturerBaton,
} from '../../util/desktopCapturer.preload.ts';
import { calling } from '../../services/calling.preload.ts';
import { truncateAudioLevel } from '../../calling/truncateAudioLevel.std.ts';
import type { StateType as RootStateType } from '../reducer.preload.ts';
import type {
  ActiveCallReaction,
  ActiveCallReactionsType,
  ChangeIODevicePayloadType,
  GroupCallVideoRequest,
  ObservedRemoteMuteType,
  PresentedSource,
  PresentableSource,
  RemoveClientType,
  MediaDeviceSettings,
} from '../../types/Calling.std.ts';
import {
  isCallLinkAdmin,
  type CallLinkRestrictions,
  type CallLinkStateType,
  type CallLinkType,
} from '../../types/CallLink.std.ts';
import {
  CALLING_REACTIONS_LIFETIME,
  MAX_CALLING_REACTIONS,
  CallEndedReason,
  CallingDeviceType,
  CallViewMode,
  CallState,
  GroupCallConnectionState,
  GroupCallJoinState,
  getEmptyAudioDeviceList,
  getDefaultAudioPreference,
} from '../../types/Calling.std.ts';
import { CallMode } from '../../types/CallDisposition.std.ts';
import { callingTones } from '../../util/callingTones.dom.ts';
import { requestCameraPermissions } from '../../util/callingPermissions.dom.ts';
import {
  CALL_LINK_DEFAULT_STATE,
  toAdminKeyBytes,
  toCallHistoryFromUnusedCallLink,
} from '../../util/callLinks.std.ts';
import { getRoomIdFromRootKey } from '../../util/callLinksRingrtc.node.ts';
import { sendCallLinkUpdateSync } from '../../util/sendCallLinkUpdateSync.preload.ts';
import { sleep } from '../../util/sleep.std.ts';
import { LatestQueue } from '../../util/LatestQueue.std.ts';
import type { AciString, ServiceIdString } from '../../types/ServiceId.std.ts';
import type {
  ConversationsUpdatedActionType,
  ConversationRemovedActionType,
} from './conversations.preload.ts';
import { updateLastMessage } from './conversations.preload.ts';
import { createLogger } from '../../logging/log.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import { getConversationCallMode } from '../../util/getConversationCallMode.std.ts';
import { waitForOnline } from '../../util/waitForOnline.std.ts';
import * as mapUtil from '../../util/mapUtil.std.ts';
import { isCallSafe } from '../../util/isCallSafe.dom.ts';
import { isDirectConversation } from '../../util/whatTypeOfConversation.dom.ts';
import { SHOW_TOAST } from './toast.dom.ts';
import { ToastType } from '../../types/Toast.std.ts';
import type { ShowToastActionType } from './toast.dom.ts';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';
import {
  isAnybodyElseInGroupCall,
  isAnybodyInGroupCall,
  MAX_CALL_PARTICIPANTS_FOR_DEFAULT_MUTE,
} from './callingHelpers.std.ts';
import { SafetyNumberChangeSource } from '../../types/SafetyNumberChangeSource.std.ts';
import {
  isGroupOrAdhocCallMode,
  isGroupOrAdhocCallState,
} from '../../util/isGroupOrAdhocCall.std.ts';
import type {
  CallQualitySurveyPropsType,
  HideCallQualitySurveyActionType,
  ShowCallQualitySurveyActionType,
  ShowErrorModalActionType,
  ToggleConfirmLeaveCallModalActionType,
} from './globalModals.preload.ts';
import {
  SHOW_CALL_QUALITY_SURVEY,
  SHOW_ERROR_MODAL,
  toggleConfirmLeaveCallModal,
  hideCallQualitySurvey,
} from './globalModals.preload.ts';
import { CallQualitySurvey } from '../../types/CallQualitySurvey.std.ts';
import { isCallFailure } from '../../util/callQualitySurvey.std.ts';
import { ButtonVariant } from '../../components/Button.dom.tsx';
import { getConversationIdForLogging } from '../../util/idForLogging.dom.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { isAciString } from '../../util/isAciString.std.ts';
import type { CallHistoryAdd } from './callHistory.preload.ts';
import { addCallHistory, reloadCallHistory } from './callHistory.preload.ts';
import { getIsRecording } from './audioRecorder.preload.ts';
import { saveDraftRecordingIfNeeded } from './composer.preload.ts';
import type { StartCallData } from '../../components/ConfirmLeaveCallModal.dom.tsx';
import {
  getActiveCallState,
  getCallLinksByRoomId,
  getPresentingSource,
} from '../selectors/calling.std.ts';
import { runStorageServiceUploadJob } from '../../services/storage.preload.ts';
import { callLinkRefreshJobQueue } from '../../jobs/callLinkRefreshJobQueue.preload.ts';
import {
  isOnline,
  onOnline,
  submitCallQualitySurvey as submitCallQualitySurveyToServer,
  type CallQualitySurveyType,
} from '../../textsecure/WebAPI.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import type { SizeCallbackType } from '../../calling/VideoSupport.preload.ts';
import { noopAction, type NoopActionType } from './noop.std.ts';
import { Emoji } from '../../axo/emoji.std.ts';
import type { ErrorModalDataProps } from '../../components/ErrorModal.dom.tsx';
import { callLinkCleanupService } from '../../services/expiring/callLinkCleanupService.dom.ts';
import type {
  AsyncStateThunk,
  StateDispatch,
  SyncStateThunk,
} from '../types.std.ts';
import OS from '../../util/os/osPreload.dom.ts';

const { omit } = lodash;

const log = createLogger('calling');

// State

export type GroupCallPeekInfoType = ReadonlyDeep<{
  acis: Array<AciString>;
  pendingAcis: Array<AciString>;
  creatorAci?: AciString;
  eraId?: string;
  maxDevices: number;
  deviceCount: number;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type GroupCallParticipantInfoType = {
  aci: AciString;
  addedTime?: number;
  demuxId: number;
  hasRemoteAudio: boolean;
  hasRemoteVideo: boolean;
  mediaKeysReceived: boolean;
  presenting: boolean;
  sharingScreen: boolean;
  speakerTime?: number;
  videoAspectRatio: number;
};

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type DirectCallStateType = {
  callMode: CallMode.Direct;
  conversationId: string;
  callState?: CallState;
  callEndedReason?: CallEndedReason;
  isIncoming: boolean;
  isSharingScreen?: boolean;
  isVideoCall: boolean;
  hasRemoteAudio?: boolean;
  hasRemoteVideo?: boolean;
  remoteAudioLevel: number;
};

type GroupCallRingStateType = ReadonlyDeep<
  | {
      ringId?: undefined;
      ringerAci?: undefined;
    }
  | {
      ringId: bigint;
      ringerAci: AciString;
    }
>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type GroupCallStateType = {
  callMode: CallMode.Group | CallMode.Adhoc;
  conversationId: string;
  connectionState: GroupCallConnectionState;
  localDemuxId: number | undefined;
  joinState: GroupCallJoinState;
  peekInfo?: GroupCallPeekInfoType;
  callIdAwaitingPeek?: string;
  raisedHands?: Array<number>;
  remoteParticipants: Array<GroupCallParticipantInfoType>;
  remoteAudioLevels?: Map<number, number>;
} & GroupCallRingStateType;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type ActiveCallStateType = {
  state: 'Active';
  callMode: CallMode;
  conversationId: string;
  hasLocalAudio: boolean;
  hasLocalVideo: boolean;
  localAudioLevel: number;
  viewMode: CallViewMode;
  viewModeBeforePresentation?: CallViewMode;
  joinedAt: number | null;
  outgoingRing: boolean;
  pip: boolean;
  presentingSource?: PresentedSource;
  presentingSourcesAvailable?: ReadonlyArray<PresentableSource>;
  selfViewExpanded: boolean;
  settingsDialogOpen: boolean;
  showNeedsScreenRecordingPermissionsWarning?: boolean;
  showParticipantsList: boolean;
  suggestLowerHand?: boolean;
  mutedBy?: number;
  observedRemoteMute?: ObservedRemoteMuteType;
  reactions?: ActiveCallReactionsType;
  locallyMutedAcis?: ReadonlyArray<AciString>;
  localAudioVolumes?: Readonly<Record<AciString, number>>;
};
export type WaitingCallStateType = ReadonlyDeep<{
  state: 'Waiting';
  conversationId: string;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type CallsByConversationType = {
  [conversationId: string]: DirectCallStateType | GroupCallStateType;
};

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type AdhocCallsType = {
  [roomId: string]: GroupCallStateType;
};

export type CallLinksByRoomIdType = ReadonlyDeep<{
  [roomId: string]: CallLinkType;
}>;

// CQS Submission State
export type CQSSubmissionStateType = ReadonlyDeep<{
  failedAttempts: number;
  state:
    | { status: 'idle' }
    | { status: 'loading' }
    | {
        status: 'failed';
        lastSubmissionData: SubmitCallQualitySurveyOptionsType;
      };
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type CallingStateType = Readonly<
  MediaDeviceSettings & {
    callsByConversation: CallsByConversationType;
    adhocCalls: AdhocCallsType;
    callLinks: CallLinksByRoomIdType;
    activeCallState?: ActiveCallStateType | WaitingCallStateType;
    capturerBaton?: DesktopCapturerBaton;
    callQualitySurveySubmission: CQSSubmissionStateType;
  }
>;

export type AcceptCallType = ReadonlyDeep<{
  conversationId: string;
  asVideoCall: boolean;
}>;

export type CallStateChangeType = ReadonlyDeep<{
  conversationId: string;
  acceptedTime: number | null;
  callState: CallState;
  callEndedReason?: CallEndedReason;
}>;

export type CancelCallType = ReadonlyDeep<{
  conversationId: string;
}>;

type CancelIncomingGroupCallRingType = ReadonlyDeep<{
  conversationId: string;
  ringId: bigint;
}>;

export type DeclineCallType = ReadonlyDeep<{
  conversationId: string;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type GroupCallStateChangeArgumentType = {
  callMode: CallMode.Group | CallMode.Adhoc;
  connectionState: GroupCallConnectionState;
  conversationId: string;
  hasLocalAudio: boolean;
  hasLocalVideo: boolean;
  joinState: GroupCallJoinState;
  localDemuxId: number | undefined;
  peekInfo?: GroupCallPeekInfoType;
  remoteParticipants: Array<GroupCallParticipantInfoType>;
};

type GroupCallReactionsReceivedArgumentType = ReadonlyDeep<{
  callMode: CallMode;
  conversationId: string;
  reactions: Array<CallReaction>;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type GroupCallStateChangeActionPayloadType =
  GroupCallStateChangeArgumentType & {
    ourAci: AciString;
  };

type HandleCallLinkUpdateActionPayloadType = ReadonlyDeep<{
  callLink: CallLinkType;
}>;

type HandleCallLinkDeleteActionPayloadType = ReadonlyDeep<{
  roomId: string;
}>;

type HangUpActionPayloadType = ReadonlyDeep<{
  conversationId: string;
}>;

export type HandleCallLinkUpdateType = ReadonlyDeep<{
  rootKey: string;
  adminKey: string | null;
}>;

export type HandleCallLinkDeleteType = ReadonlyDeep<{
  roomId: string;
}>;

export type IncomingDirectCallType = ReadonlyDeep<{
  conversationId: string;
  isVideoCall: boolean;
}>;

type IncomingGroupCallType = ReadonlyDeep<{
  conversationId: string;
  ringId: bigint;
  ringerAci: AciString;
}>;

export type SendGroupCallRaiseHandType = ReadonlyDeep<{
  conversationId: string;
  raise: boolean;
}>;

export type SendGroupCallReactionType = ReadonlyDeep<{
  callMode: CallMode;
  conversationId: string;
  value: Emoji.Variant;
}>;
type SendGroupCallReactionLocalCopyType = ReadonlyDeep<{
  callMode: CallMode;
  conversationId: string;
  value: Emoji.Variant;
  timestamp: number;
}>;

export type PeekNotConnectedGroupCallType = ReadonlyDeep<{
  callMode: CallMode.Group | CallMode.Adhoc;
  conversationId: string;
  callIdAwaitingPeek?: string;
}>;

export type StartCallType = ReadonlyDeep<{
  conversationId: string;
}>;

export type RemoteVideoChangeType = ReadonlyDeep<{
  conversationId: string;
  hasVideo: boolean;
}>;
export type RemoteAudioChangeType = ReadonlyDeep<{
  conversationId: string;
  hasAudio: boolean;
}>;

type RemoteSharingScreenChangeType = ReadonlyDeep<{
  conversationId: string;
  isSharingScreen: boolean;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type SetLocalAudioType = (
  payload?: ReadonlyDeep<{
    enabled: boolean;

    // When listening for `@signalapp/mute-state-change` events we immediately
    // apply muted state changes to all active calls. The action should update
    // only the UI so that we don't cause:
    // "update muted state" <-> "receive callback" loops
    isUIOnly?: boolean;
  }>
) => void;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type SetLocalVideoType = (
  payload: ReadonlyDeep<{
    enabled: boolean;
  }>
) => void;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type SetMutedByType = (
  payload: ReadonlyDeep<{
    mutedBy: number;
  }>
) => void;

export type ObservedRemoteMuteDucksType = ReadonlyDeep<{
  source: number;
  target: number;
}>;

export type SetParticipantAudioMutedLocallyType = ReadonlyDeep<{
  aci: AciString;
  muted: boolean;
}>;

export type SetParticipantAudioVolumeLocallyType = ReadonlyDeep<{
  aci: AciString;
  volume: number;
}>;

export type SetGroupCallVideoRequestType = ReadonlyDeep<{
  conversationId: string;
  resolutions: Array<GroupCallVideoRequest>;
  speakerHeight: number;
}>;

export type StartCallingLobbyType = ReadonlyDeep<{
  conversationId: string;
  isVideoCall: boolean;
}>;

export type StartCallLinkLobbyType = ReadonlyDeep<{
  rootKey: string;
}>;

export type StartCallLinkLobbyByRoomIdType = ReadonlyDeep<{
  roomId: string;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type StartCallingLobbyPayloadType =
  | {
      callMode: CallMode.Direct;
      conversationId: string;
      hasLocalAudio: boolean;
      hasLocalVideo: boolean;
    }
  | {
      callMode: CallMode.Group;
      conversationId: string;
      connectionState: GroupCallConnectionState;
      joinState: GroupCallJoinState;
      hasLocalAudio: boolean;
      hasLocalVideo: boolean;
      isConversationTooBigToRing: boolean;
      peekInfo?: GroupCallPeekInfoType;
      remoteParticipants: Array<GroupCallParticipantInfoType>;
    };

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type StartCallLinkLobbyPayloadType = {
  callMode: CallMode.Adhoc;
  conversationId: string;
  connectionState: GroupCallConnectionState;
  joinState: GroupCallJoinState;
  hasLocalAudio: boolean;
  hasLocalVideo: boolean;
  isConversationTooBigToRing: boolean;
  peekInfo?: GroupCallPeekInfoType;
  remoteParticipants: Array<GroupCallParticipantInfoType>;
  callLinkState: CallLinkStateType;
  callLinkRoomId: string;
  callLinkRootKey: string;
};

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type SetRendererCanvasType = {
  element: RefObject<HTMLCanvasElement | null> | undefined;
  sizeCallback: SizeCallbackType | undefined;
};

// Helpers

export const getActiveCall = ({
  activeCallState,
  adhocCalls,
  callsByConversation,
}: CallingStateType): undefined | DirectCallStateType | GroupCallStateType => {
  if (!activeCallState) {
    return;
  }

  const { state, conversationId } = activeCallState;
  if (state === 'Waiting') {
    return;
  }

  return activeCallState.callMode === CallMode.Adhoc
    ? getOwn(adhocCalls, conversationId)
    : getOwn(callsByConversation, conversationId);
};

const getGroupCallRingState = (
  call: Readonly<undefined | GroupCallStateType>
): GroupCallRingStateType =>
  call?.ringId === undefined
    ? {}
    : { ringId: call.ringId, ringerAci: call.ringerAci };

// We might call this function many times in rapid succession (for example, if lots of
//   people are joining and leaving at once). We want to make sure to update eventually
//   (if people join and leave for an hour, we don't want you to have to wait an hour to
//   get an update), and we also don't want to update too often. That's why we use a
//   "latest queue".
const peekQueueByConversation = new Map<string, LatestQueue>();
const doGroupCallPeek = ({
  conversationId,
  callMode,
  callIdAwaitingPeek,
  dispatch,
  getState,
}: {
  conversationId: string;
  callMode: CallMode.Group | CallMode.Adhoc;
  callIdAwaitingPeek?: string;
  dispatch: StateDispatch<GroupCallPeekActionType>;
  getState: () => RootStateType;
}) => {
  let logId: string;
  if (callMode === CallMode.Group) {
    const conversation = getOwn(
      getState().conversations.conversationLookup,
      conversationId
    );
    if (
      !conversation ||
      conversation.terminated ||
      getConversationCallMode(conversation) !== CallMode.Group
    ) {
      return;
    }

    logId = getConversationIdForLogging(conversation);
  } else {
    const callLink = getOwn(getState().calling.callLinks, conversationId);
    if (!callLink) {
      return;
    }
    logId = `adhoc(${conversationId})`;
  }

  let queue = peekQueueByConversation.get(conversationId);
  if (!queue) {
    queue = new LatestQueue();
    queue.onceEmpty(() => {
      peekQueueByConversation.delete(conversationId);
      if (callMode === CallMode.Group) {
        dispatch({
          type: GROUP_CALL_PEEKS_SETTLED,
          payload: { conversationId },
        });
        drop(dispatch(updateLastMessage(conversationId)));
      }
    });
    peekQueueByConversation.set(conversationId, queue);
  }

  if (callMode === CallMode.Group && callIdAwaitingPeek != null) {
    dispatch({
      type: GROUP_CALL_DISCOVERED,
      payload: { conversationId, callId: callIdAwaitingPeek },
    });
  }

  queue.add(async () => {
    const state = getState();

    // We make sure we're not trying to peek at a connected (or connecting, or
    //   reconnecting) call. Because this is asynchronous, it's possible that the call
    //   will connect by the time we dispatch, so we also need to do a similar check in
    //   the reducer.
    const existingCall = getOwn(
      state.calling.callsByConversation,
      conversationId
    );
    if (
      existingCall != null &&
      isGroupOrAdhocCallState(existingCall) &&
      existingCall.connectionState !== GroupCallConnectionState.NotConnected
    ) {
      log.info(
        `doGroupCallPeek/groupv2: Not peeking because the connection state is ${existingCall.connectionState}`
      );
      return;
    }

    // If we peek right after receiving the message, we may get outdated information.
    //   This is most noticeable when someone leaves. We add a delay and then make sure
    //   to only be peeking once.
    await Promise.all([
      sleep(1000),
      waitForOnline({ server: { isOnline, onOnline } }),
    ]);

    let peekInfo = null;
    try {
      if (callMode === CallMode.Group) {
        peekInfo = await calling.peekGroupCall(conversationId);
      } else {
        // For adhoc calls, conversationId is actually a roomId.
        const callLink = getOwn(state.calling.callLinks, conversationId);
        const rootKey = callLink?.rootKey;
        peekInfo = await calling.peekCallLinkCall(conversationId, rootKey);
      }
    } catch (err) {
      log.error('Group call peeking failed', Errors.toLogFormat(err));
      return;
    }

    if (!peekInfo) {
      return;
    }

    log.info(`doGroupCallPeek/${logId}: Found ${peekInfo.deviceCount} devices`);

    dispatch({
      type: GROUP_CALL_PEEK_FULFILLED,
      payload: {
        callMode,
        conversationId,
        peekInfo: calling.formatGroupCallPeekInfoForRedux(peekInfo),
      },
    });

    const joinState = isGroupOrAdhocCallState(existingCall)
      ? existingCall.joinState
      : null;
    if (callMode === CallMode.Group) {
      try {
        await calling.updateCallHistoryForGroupCallOnPeek(
          conversationId,
          joinState,
          peekInfo
        );
      } catch (error) {
        log.error(
          'doGroupCallPeek/groupv2: Failed to update call history',
          Errors.toLogFormat(error)
        );
      }
    } else if (callMode === CallMode.Adhoc) {
      await calling.updateCallHistoryForAdhocCall(
        conversationId,
        joinState,
        peekInfo
      );
    }
  });
};

// Actions

const ACCEPT_CALL_PENDING = 'calling/ACCEPT_CALL_PENDING';
const APPROVE_USER = 'calling/APPROVE_USER';
const BLOCK_CLIENT = 'calling/BLOCK_CLIENT';
const CANCEL_CALL = 'calling/CANCEL_CALL';
const CANCEL_INCOMING_GROUP_CALL_RING =
  'calling/CANCEL_INCOMING_GROUP_CALL_RING';
const CHANGE_CALL_VIEW = 'calling/CHANGE_CALL_VIEW';
const DENY_USER = 'calling/DENY_USER';
const START_CALLING_LOBBY = 'calling/START_CALLING_LOBBY';
const WAITING_FOR_CALLING_LOBBY = 'calling/WAITING_FOR_CALLING_LOBBY';
const START_CALL_LINK_LOBBY = 'calling/START_CALL_LINK_LOBBY';
const WAITING_FOR_CALL_LINK_LOBBY = 'calling/WAITING_FOR_CALL_LINK_LOBBY';
const CALL_LOBBY_FAILED = 'calling/CALL_LOBBY_FAILED';
const CALL_STATE_CHANGE_FULFILLED = 'calling/CALL_STATE_CHANGE_FULFILLED';
const CHANGE_IO_DEVICE_FULFILLED = 'calling/CHANGE_IO_DEVICE_FULFILLED';
const CLOSE_NEED_PERMISSION_SCREEN = 'calling/CLOSE_NEED_PERMISSION_SCREEN';
const DECLINE_DIRECT_CALL = 'calling/DECLINE_DIRECT_CALL';
const GROUP_CALL_AUDIO_LEVELS_CHANGE = 'calling/GROUP_CALL_AUDIO_LEVELS_CHANGE';
const DIRECT_CALL_AUDIO_LEVELS_CHANGE =
  'calling/DIRECT_CALL_AUDIO_LEVELS_CHANGE';
const GROUP_CALL_DISCOVERED = 'calling/GROUP_CALL_DISCOVERED';
const GROUP_CALL_ENDED = 'calling/GROUP_CALL_ENDED';
const GROUP_CALL_PEEK_FULFILLED = 'calling/GROUP_CALL_PEEK_FULFILLED';
const GROUP_CALL_PEEKS_SETTLED = 'calling/GROUP_CALL_PEEKS_SETTLED';
const GROUP_CALL_RAISED_HANDS_CHANGE = 'calling/GROUP_CALL_RAISED_HANDS_CHANGE';
const GROUP_CALL_STATE_CHANGE = 'calling/GROUP_CALL_STATE_CHANGE';
const GROUP_CALL_REACTIONS_RECEIVED = 'calling/GROUP_CALL_REACTIONS_RECEIVED';
const GROUP_CALL_REACTIONS_EXPIRED = 'calling/GROUP_CALL_REACTIONS_EXPIRED';
const HANDLE_CALL_LINK_UPDATE = 'calling/HANDLE_CALL_LINK_UPDATE';
const HANDLE_CALL_LINK_DELETE = 'calling/HANDLE_CALL_LINK_DELETE';
const HANG_UP = 'calling/HANG_UP';
const INCOMING_DIRECT_CALL = 'calling/INCOMING_DIRECT_CALL';
const INCOMING_GROUP_CALL = 'calling/INCOMING_GROUP_CALL';
const RAISE_HAND_GROUP_CALL = 'calling/RAISE_HAND_GROUP_CALL';
const REFRESH_IO_DEVICES = 'calling/REFRESH_IO_DEVICES';
const REMOTE_AUDIO_CHANGE = 'calling/REMOTE_AUDIO_CHANGE';
const REMOTE_SHARING_SCREEN_CHANGE = 'calling/REMOTE_SHARING_SCREEN_CHANGE';
const REMOTE_VIDEO_CHANGE = 'calling/REMOTE_VIDEO_CHANGE';
const REMOVE_CLIENT = 'calling/REMOVE_CLIENT';
const RETURN_TO_ACTIVE_CALL = 'calling/RETURN_TO_ACTIVE_CALL';
const SELECT_PRESENTING_SOURCE = 'calling/SELECT_PRESENTING_SOURCE';
const SEND_GROUP_CALL_REACTION = 'calling/SEND_GROUP_CALL_REACTION';
const SET_LOCAL_AUDIO_FULFILLED = 'calling/SET_LOCAL_AUDIO_FULFILLED';
const SET_LOCAL_VIDEO_FULFILLED = 'calling/SET_LOCAL_VIDEO_FULFILLED';
const SET_MUTED_BY = 'calling/SET_MUTED_BY';
const OBSERVED_REMOTE_MUTE = 'calling/OBSERVED_REMOTE_MUTE';
const SET_OUTGOING_RING = 'calling/SET_OUTGOING_RING';
const SET_PARTICIPANT_AUDIO_MUTED_LOCALLY =
  'calling/SET_PARTICIPANT_AUDIO_MUTED_LOCALLY';
const SET_PARTICIPANT_AUDIO_VOLUME_LOCALLY =
  'calling/SET_PARTICIPANT_AUDIO_VOLUME_LOCALLY';
const SET_PRESENTING = 'calling/SET_PRESENTING';
const SET_PRESENTING_SOURCES = 'calling/SET_PRESENTING_SOURCES';
const SET_CAPTURER_BATON = 'calling/SET_CAPTURER_BATON';
const SUGGEST_LOWER_HAND = 'calling/SUGGEST_LOWER_HAND';
const TOGGLE_NEEDS_SCREEN_RECORDING_PERMISSIONS =
  'calling/TOGGLE_NEEDS_SCREEN_RECORDING_PERMISSIONS';
const TOGGLE_PARTICIPANTS = 'calling/TOGGLE_PARTICIPANTS';
const TOGGLE_PIP = 'calling/TOGGLE_PIP';
const TOGGLE_SELF_VIEW_EXPANDED = 'calling/TOGGLE_SELF_VIEW_EXPANDED';
const TOGGLE_SETTINGS = 'calling/TOGGLE_SETTINGS';
const SWITCH_TO_PRESENTATION_VIEW = 'calling/SWITCH_TO_PRESENTATION_VIEW';
const SWITCH_FROM_PRESENTATION_VIEW = 'calling/SWITCH_FROM_PRESENTATION_VIEW';
const CQS_SUBMISSION_STARTED = 'calling/CQS_SUBMISSION_STARTED';
const CQS_SUBMISSION_FAILED = 'calling/CQS_SUBMISSION_FAILED';
const RESET_CQS_SUBMISSION_STATE = 'calling/RESET_CQS_SUBMISSION_STATE';

type AcceptCallPendingActionType = ReadonlyDeep<{
  type: 'calling/ACCEPT_CALL_PENDING';
  payload: AcceptCallType;
}>;

type ApproveUserActionType = ReadonlyDeep<{
  type: 'calling/APPROVE_USER';
}>;

type CancelCallActionType = ReadonlyDeep<{
  type: 'calling/CANCEL_CALL';
}>;

type CancelIncomingGroupCallRingActionType = ReadonlyDeep<{
  type: 'calling/CANCEL_INCOMING_GROUP_CALL_RING';
  payload: CancelIncomingGroupCallRingType;
}>;

type DenyUserActionType = ReadonlyDeep<{
  type: 'calling/DENY_USER';
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type StartCallingLobbyActionType = {
  type: typeof START_CALLING_LOBBY;
  payload: StartCallingLobbyPayloadType;
};

type WaitingForCallingLobbyActionType = ReadonlyDeep<{
  type: typeof WAITING_FOR_CALLING_LOBBY;
  payload: { conversationId: string };
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type StartCallLinkLobbyActionType = {
  type: typeof START_CALL_LINK_LOBBY;
  payload: StartCallLinkLobbyPayloadType;
};

type WaitingForCallLinkLobbyActionType = ReadonlyDeep<{
  type: typeof WAITING_FOR_CALL_LINK_LOBBY;
  payload: { roomId: string };
}>;
type CallLobbyFailedActionType = ReadonlyDeep<{
  type: typeof CALL_LOBBY_FAILED;
  payload: { conversationId: string };
}>;

type CallStateChangeFulfilledActionType = ReadonlyDeep<{
  type: 'calling/CALL_STATE_CHANGE_FULFILLED';
  payload: CallStateChangeType;
}>;

type ChangeIODeviceFulfilledActionType = ReadonlyDeep<{
  type: 'calling/CHANGE_IO_DEVICE_FULFILLED';
  payload: ChangeIODevicePayloadType;
}>;

type CloseNeedPermissionScreenActionType = ReadonlyDeep<{
  type: 'calling/CLOSE_NEED_PERMISSION_SCREEN';
  payload: null;
}>;

type DeclineCallActionType = ReadonlyDeep<{
  type: 'calling/DECLINE_DIRECT_CALL';
  payload: DeclineCallType;
}>;

type GroupCallAudioLevelsChangeActionPayloadType = ReadonlyDeep<{
  callMode: CallMode;
  conversationId: string;
  localAudioLevel: number;
  remoteDeviceStates: ReadonlyArray<{ audioLevel: number; demuxId: number }>;
}>;
type GroupCallAudioLevelsChangeActionType = ReadonlyDeep<{
  type: typeof GROUP_CALL_AUDIO_LEVELS_CHANGE;
  payload: GroupCallAudioLevelsChangeActionPayloadType;
}>;
type DirectCallAudioLevelsChangeActionPayloadType = ReadonlyDeep<{
  conversationId: string;
  localAudioLevel: number;
  remoteAudioLevel: number;
}>;
type DirectCallAudioLevelsChangeActionType = ReadonlyDeep<{
  type: typeof DIRECT_CALL_AUDIO_LEVELS_CHANGE;
  payload: DirectCallAudioLevelsChangeActionPayloadType;
}>;

type GroupCallEndedActionPayloadType = ReadonlyDeep<{
  conversationId: string;
  endedReason: CallEndReason;
}>;

export type GroupCallEndedActionType = ReadonlyDeep<{
  type: 'calling/GROUP_CALL_ENDED';
  payload: GroupCallEndedActionPayloadType;
}>;

type GroupCallRaisedHandsChangeActionPayloadType = ReadonlyDeep<{
  callMode: CallMode;
  conversationId: string;
  raisedHands: ReadonlyArray<number>;
}>;

type GroupCallRaisedHandsChangeActionType = ReadonlyDeep<{
  type: 'calling/GROUP_CALL_RAISED_HANDS_CHANGE';
  payload: GroupCallRaisedHandsChangeActionPayloadType;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type GroupCallStateChangeActionType = {
  type: 'calling/GROUP_CALL_STATE_CHANGE';
  payload: GroupCallStateChangeActionPayloadType;
};

type GroupCallReactionsReceivedActionPayloadType = ReadonlyDeep<{
  callMode: CallMode;
  conversationId: string;
  reactions: Array<{
    demuxId: number;
    value: Emoji.Variant;
  }>;
  timestamp: number;
}>;

type GroupCallReactionsExpiredActionPayloadType = ReadonlyDeep<{
  conversationId: string;
  timestamp: number;
}>;

export type GroupCallReactionsReceivedActionType = ReadonlyDeep<{
  type: 'calling/GROUP_CALL_REACTIONS_RECEIVED';
  payload: GroupCallReactionsReceivedActionPayloadType;
}>;

type GroupCallReactionsExpiredActionType = ReadonlyDeep<{
  type: 'calling/GROUP_CALL_REACTIONS_EXPIRED';
  payload: GroupCallReactionsExpiredActionPayloadType;
}>;

type HandleCallLinkUpdateActionType = ReadonlyDeep<{
  type: typeof HANDLE_CALL_LINK_UPDATE;
  payload: HandleCallLinkUpdateActionPayloadType;
}>;

type HandleCallLinkDeleteActionType = ReadonlyDeep<{
  type: typeof HANDLE_CALL_LINK_DELETE;
  payload: HandleCallLinkDeleteActionPayloadType;
}>;

type HangUpActionType = ReadonlyDeep<{
  type: 'calling/HANG_UP';
  payload: HangUpActionPayloadType;
}>;

type IncomingDirectCallActionType = ReadonlyDeep<{
  type: 'calling/INCOMING_DIRECT_CALL';
  payload: IncomingDirectCallType;
}>;

type IncomingGroupCallActionType = ReadonlyDeep<{
  type: 'calling/INCOMING_GROUP_CALL';
  payload: IncomingGroupCallType;
}>;

type SendGroupCallRaiseHandActionType = ReadonlyDeep<{
  type: 'calling/RAISE_HAND_GROUP_CALL';
  payload: SendGroupCallRaiseHandType;
}>;

export type SendGroupCallReactionActionType = ReadonlyDeep<{
  type: 'calling/SEND_GROUP_CALL_REACTION';
  payload: SendGroupCallReactionLocalCopyType;
}>;

export type GroupCallPeekFulfilledActionType = ReadonlyDeep<{
  type: 'calling/GROUP_CALL_PEEK_FULFILLED';
  payload: {
    callMode: CallMode;
    conversationId: string;
    peekInfo: GroupCallPeekInfoType;
  };
}>;

type GroupCallDiscoveredActionType = ReadonlyDeep<{
  type: 'calling/GROUP_CALL_DISCOVERED';
  payload: {
    conversationId: string;
    callId: string;
  };
}>;

type GroupCallPeeksSettledActionType = ReadonlyDeep<{
  type: 'calling/GROUP_CALL_PEEKS_SETTLED';
  payload: {
    conversationId: string;
  };
}>;

type GroupCallPeekActionType = ReadonlyDeep<
  | GroupCallDiscoveredActionType
  | GroupCallPeekFulfilledActionType
  | GroupCallPeeksSettledActionType
>;

export type PendingUserActionPayloadType = ReadonlyDeep<{
  serviceId: ServiceIdString | undefined;
}>;

export type BatchUserActionPayloadType = ReadonlyDeep<{
  action: 'approve' | 'deny';
  serviceIds: Array<ServiceIdString>;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type RefreshIODevicesActionType = {
  type: 'calling/REFRESH_IO_DEVICES';
  payload: MediaDeviceSettings;
};

type RemoteSharingScreenChangeActionType = ReadonlyDeep<{
  type: 'calling/REMOTE_SHARING_SCREEN_CHANGE';
  payload: RemoteSharingScreenChangeType;
}>;

type RemoteVideoChangeActionType = ReadonlyDeep<{
  type: typeof REMOTE_VIDEO_CHANGE;
  payload: RemoteVideoChangeType;
}>;
type RemoteAudioChangeActionType = ReadonlyDeep<{
  type: typeof REMOTE_AUDIO_CHANGE;
  payload: RemoteAudioChangeType;
}>;

type RemoveClientActionType = ReadonlyDeep<{
  type: 'calling/REMOVE_CLIENT';
}>;

type BlockClientActionType = ReadonlyDeep<{
  type: 'calling/BLOCK_CLIENT';
}>;

type ReturnToActiveCallActionType = ReadonlyDeep<{
  type: 'calling/RETURN_TO_ACTIVE_CALL';
}>;

type SelectPresentingSourceActionType = ReadonlyDeep<{
  type: 'calling/SELECT_PRESENTING_SOURCE';
  payload: string;
}>;

type SetLocalAudioActionType = ReadonlyDeep<{
  type: 'calling/SET_LOCAL_AUDIO_FULFILLED';
  payload: Parameters<SetLocalAudioType>[0];
}>;

type SetLocalVideoFulfilledActionType = ReadonlyDeep<{
  type: 'calling/SET_LOCAL_VIDEO_FULFILLED';
  payload: Parameters<SetLocalVideoType>[0];
}>;

type SetMutedByActionType = ReadonlyDeep<{
  type: 'calling/SET_MUTED_BY';
  payload: Parameters<SetMutedByType>[0];
}>;

type ObservedRemoteMuteActionType = ReadonlyDeep<{
  type: 'calling/OBSERVED_REMOTE_MUTE';
  payload: ObservedRemoteMuteDucksType;
}>;

type SetParticipantAudioMutedLocallyActionType = ReadonlyDeep<{
  type: 'calling/SET_PARTICIPANT_AUDIO_MUTED_LOCALLY';
  payload: SetParticipantAudioMutedLocallyType;
}>;

type SetParticipantAudioVolumeLocallyActionType = ReadonlyDeep<{
  type: 'calling/SET_PARTICIPANT_AUDIO_VOLUME_LOCALLY';
  payload: SetParticipantAudioVolumeLocallyType;
}>;

type SetPresentingFulfilledActionType = ReadonlyDeep<{
  type: 'calling/SET_PRESENTING';
  payload?: PresentedSource;
}>;

type SetPresentingSourcesActionType = ReadonlyDeep<{
  type: 'calling/SET_PRESENTING_SOURCES';
  payload: {
    presentableSources: ReadonlyArray<PresentableSource>;
  };
}>;

type SetCapturerBatonActionType = ReadonlyDeep<{
  type: 'calling/SET_CAPTURER_BATON';
  payload: DesktopCapturerBaton;
}>;

type SetOutgoingRingActionType = ReadonlyDeep<{
  type: 'calling/SET_OUTGOING_RING';
  payload: boolean;
}>;

type SuggestLowerHandActionType = ReadonlyDeep<{
  type: 'calling/SUGGEST_LOWER_HAND';
  payload: { suggestLowerHand: boolean };
}>;

type ToggleNeedsScreenRecordingPermissionsActionType = ReadonlyDeep<{
  type: 'calling/TOGGLE_NEEDS_SCREEN_RECORDING_PERMISSIONS';
  payload: boolean;
}>;

type ToggleParticipantsActionType = ReadonlyDeep<{
  type: 'calling/TOGGLE_PARTICIPANTS';
}>;

type TogglePipActionType = ReadonlyDeep<{
  type: typeof TOGGLE_PIP;
}>;
type ToggleSelfViewExpandedActionType = ReadonlyDeep<{
  type: typeof TOGGLE_SELF_VIEW_EXPANDED;
}>;
type ToggleSettingsActionType = ReadonlyDeep<{
  type: 'calling/TOGGLE_SETTINGS';
  payload: boolean;
}>;

type ChangeCallViewActionType = ReadonlyDeep<{
  type: 'calling/CHANGE_CALL_VIEW';
  viewMode: CallViewMode;
}>;

type SwitchToPresentationViewActionType = ReadonlyDeep<{
  type: 'calling/SWITCH_TO_PRESENTATION_VIEW';
}>;

type SwitchFromPresentationViewActionType = ReadonlyDeep<{
  type: 'calling/SWITCH_FROM_PRESENTATION_VIEW';
}>;

type CQSSubmissionStartedActionType = ReadonlyDeep<{
  type: 'calling/CQS_SUBMISSION_STARTED';
}>;

type CQSSubmissionFailedActionType = ReadonlyDeep<{
  type: 'calling/CQS_SUBMISSION_FAILED';
  payload: {
    lastSubmissionData: SubmitCallQualitySurveyOptionsType;
  };
}>;

type ResetCQSSubmissionStateActionType = ReadonlyDeep<{
  type: typeof RESET_CQS_SUBMISSION_STATE;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type CallingActionType =
  | ApproveUserActionType
  | AcceptCallPendingActionType
  | CallLobbyFailedActionType
  | CancelCallActionType
  | CancelIncomingGroupCallRingActionType
  | ChangeCallViewActionType
  | DenyUserActionType
  | DirectCallAudioLevelsChangeActionType
  | StartCallingLobbyActionType
  | StartCallLinkLobbyActionType
  | CallStateChangeFulfilledActionType
  | ChangeIODeviceFulfilledActionType
  | CloseNeedPermissionScreenActionType
  | ConversationsUpdatedActionType
  | ConversationRemovedActionType
  | DeclineCallActionType
  | GroupCallAudioLevelsChangeActionType
  | GroupCallDiscoveredActionType
  | GroupCallEndedActionType
  | GroupCallPeekFulfilledActionType
  | GroupCallPeeksSettledActionType
  | GroupCallRaisedHandsChangeActionType
  | GroupCallStateChangeActionType
  | GroupCallReactionsReceivedActionType
  | GroupCallReactionsExpiredActionType
  | HandleCallLinkUpdateActionType
  | HandleCallLinkDeleteActionType
  | HangUpActionType
  | IncomingDirectCallActionType
  | IncomingGroupCallActionType
  | RefreshIODevicesActionType
  | RemoteAudioChangeActionType
  | RemoteSharingScreenChangeActionType
  | RemoteVideoChangeActionType
  | RemoveClientActionType
  | ReturnToActiveCallActionType
  | SendGroupCallReactionActionType
  | SelectPresentingSourceActionType
  | SetCapturerBatonActionType
  | SetLocalAudioActionType
  | SetLocalVideoFulfilledActionType
  | SetMutedByActionType
  | ObservedRemoteMuteActionType
  | SetPresentingSourcesActionType
  | SetOutgoingRingActionType
  | SetParticipantAudioMutedLocallyActionType
  | SetParticipantAudioVolumeLocallyActionType
  | ToggleNeedsScreenRecordingPermissionsActionType
  | ToggleParticipantsActionType
  | TogglePipActionType
  | ToggleSelfViewExpandedActionType
  | SetPresentingFulfilledActionType
  | ToggleSettingsActionType
  | SuggestLowerHandActionType
  | SwitchToPresentationViewActionType
  | SwitchFromPresentationViewActionType
  | WaitingForCallingLobbyActionType
  | WaitingForCallLinkLobbyActionType
  | CQSSubmissionStartedActionType
  | CQSSubmissionFailedActionType
  | ResetCQSSubmissionStateActionType;

// Action Creators

function acceptCall(
  payload: AcceptCallType
): AsyncStateThunk<AcceptCallPendingActionType> {
  return async (dispatch, getState) => {
    const { conversationId, asVideoCall } = payload;

    const callingState = getState().calling;
    const call = getOwn(callingState.callsByConversation, conversationId);
    if (!call) {
      log.error('Trying to accept a non-existent call');
      return;
    }

    dispatch(saveDraftRecordingIfNeeded(conversationId));

    switch (call.callMode) {
      case CallMode.Direct:
        await calling.acceptDirectCall(conversationId, asVideoCall);
        break;
      case CallMode.Group:
        await calling.joinGroupCall(conversationId, true, asVideoCall, false);
        break;
      case CallMode.Adhoc:
        log.error('Failed to accept adhoc call, this should never happen.');
        break;
      default:
        throw missingCaseError(call);
    }

    dispatch({
      type: ACCEPT_CALL_PENDING,
      payload,
    });
  };
}

function approveUser(
  payload: PendingUserActionPayloadType
): SyncStateThunk<ApproveUserActionType> {
  return (dispatch, getState) => {
    const activeCall = getActiveCall(getState().calling);
    if (!activeCall || !isGroupOrAdhocCallMode(activeCall.callMode)) {
      log.warn(
        'approveUser: Trying to approve pending user without active group or adhoc call'
      );
      return;
    }
    if (!isAciString(payload.serviceId)) {
      log.warn(
        'approveUser: Trying to approve pending user without valid aci serviceid'
      );
      return;
    }

    calling.approveUser(activeCall.conversationId, payload.serviceId);
    dispatch({ type: APPROVE_USER });
  };
}

function denyUser(
  payload: PendingUserActionPayloadType
): SyncStateThunk<DenyUserActionType> {
  return (dispatch, getState) => {
    const activeCall = getActiveCall(getState().calling);
    if (!activeCall || !isGroupOrAdhocCallMode(activeCall.callMode)) {
      log.warn(
        'approveUser: Trying to approve pending user without active group or adhoc call'
      );
      return;
    }
    if (!isAciString(payload.serviceId)) {
      log.warn(
        'approveUser: Trying to approve pending user without valid aci serviceid'
      );
      return;
    }

    calling.denyUser(activeCall.conversationId, payload.serviceId);
    dispatch({ type: DENY_USER });
  };
}

function batchUserAction(
  payload: BatchUserActionPayloadType
): SyncStateThunk<ShowToastActionType> {
  return (dispatch, getState) => {
    const activeCall = getActiveCall(getState().calling);
    if (!activeCall || !isGroupOrAdhocCallMode(activeCall.callMode)) {
      log.warn(
        'batchUserAction: Trying to do pending user without active group or adhoc call'
      );
      return;
    }

    const { action, serviceIds } = payload;
    let actionFn;
    if (action === 'approve') {
      actionFn = calling.approveUser;
    } else if (action === 'deny') {
      actionFn = calling.denyUser;
    } else {
      throw missingCaseError(action);
    }

    let count = 0;
    for (const serviceId of serviceIds) {
      if (!isAciString(serviceId)) {
        log.warn(
          'batchUserAction: Trying to do user action without valid aci serviceid'
        );
        continue;
      }

      actionFn.call(calling, activeCall.conversationId, serviceId);
      count += 1;
    }

    if (count > 0 && action === 'approve') {
      dispatch({
        type: SHOW_TOAST,
        payload: {
          toastType: ToastType.AddedUsersToCall,
          parameters: { count },
        },
      });
    }
  };
}

function removeClient(
  payload: RemoveClientType
): SyncStateThunk<RemoveClientActionType> {
  return (dispatch, getState) => {
    const activeCall = getActiveCall(getState().calling);
    if (!activeCall || !isGroupOrAdhocCallMode(activeCall.callMode)) {
      log.warn(
        'removeClient: Trying to remove client without active group or adhoc call'
      );
      return;
    }

    calling.removeClient(activeCall.conversationId, payload.demuxId);
    dispatch({ type: REMOVE_CLIENT });
  };
}

function blockClient(
  payload: RemoveClientType
): SyncStateThunk<BlockClientActionType> {
  return (dispatch, getState) => {
    const activeCall = getActiveCall(getState().calling);
    if (!activeCall || !isGroupOrAdhocCallMode(activeCall.callMode)) {
      log.warn(
        'blockClient: Trying to block client without active group or adhoc call'
      );
      return;
    }

    calling.blockClient(activeCall.conversationId, payload.demuxId);
    dispatch({ type: BLOCK_CLIENT });
  };
}

function sendRemoteMute(demuxId: number): SyncStateThunk<NoopActionType> {
  return (dispatch, getState) => {
    const state = getState();
    const activeCall = getActiveCall(state.calling);
    if (!isGroupOrAdhocCallState(activeCall)) {
      log.warn(
        'sendRemoteMute: Trying to remote mute without active group or adhoc call'
      );
      return;
    }

    calling.sendRemoteMute(activeCall.conversationId, demuxId);
    dispatch(noopAction('sendRemoteMute'));
  };
}

function setParticipantAudioMutedLocally(
  payload: SetParticipantAudioMutedLocallyType
): SyncStateThunk<SetParticipantAudioMutedLocallyActionType> {
  return (dispatch, getState) => {
    const state = getState();
    const activeCall = getActiveCall(state.calling);
    if (!isGroupOrAdhocCallState(activeCall)) {
      log.warn(
        'setParticipantAudioMutedLocally: Trying to mute locally without active group or adhoc call'
      );
      return;
    }

    calling.setParticipantAudioMutedLocally(
      activeCall.conversationId,
      payload.aci,
      payload.muted
    );

    dispatch({
      type: SET_PARTICIPANT_AUDIO_MUTED_LOCALLY,
      payload,
    });
  };
}

function setParticipantAudioVolumeLocally(
  payload: SetParticipantAudioVolumeLocallyType
): SyncStateThunk<SetParticipantAudioVolumeLocallyActionType> {
  return (dispatch, getState) => {
    const state = getState();
    const activeCall = getActiveCall(state.calling);
    if (!isGroupOrAdhocCallState(activeCall)) {
      log.warn(
        'setParticipantAudioVolumeLocally: Trying to change volume without active group or adhoc call'
      );
      return;
    }

    calling.setParticipantAudioVolumeLocally(
      activeCall.conversationId,
      payload.aci,
      payload.volume
    );

    dispatch({
      type: SET_PARTICIPANT_AUDIO_VOLUME_LOCALLY,
      payload,
    });
  };
}

function callStateChange(
  payload: CallStateChangeType
): AsyncStateThunk<CallStateChangeFulfilledActionType> {
  return async dispatch => {
    const { callState, acceptedTime, callEndedReason } = payload;

    const wasAccepted = acceptedTime != null;
    const isEnded = callState === CallState.Ended && callEndedReason != null;

    const isLocalHangup = callEndedReason === CallEndedReason.LocalHangup;
    const isRemoteHangup = callEndedReason === CallEndedReason.RemoteHangup;

    // Play the hangup noise if:
    if (
      // 1. I hungup (or declined)
      (isEnded && isLocalHangup) ||
      // 2. I answered and then the call ended
      (isEnded && wasAccepted) ||
      // 3. I called and they declined
      (isEnded && !wasAccepted && isRemoteHangup)
    ) {
      await callingTones.playEndCall();
    }

    dispatch({
      type: CALL_STATE_CHANGE_FULFILLED,
      payload,
    });
  };
}

function directCallAudioLevelsChange(
  payload: DirectCallAudioLevelsChangeActionPayloadType
): DirectCallAudioLevelsChangeActionType {
  return { type: DIRECT_CALL_AUDIO_LEVELS_CHANGE, payload };
}

function changeIODevice(
  payload: ChangeIODevicePayloadType
): AsyncStateThunk<ChangeIODeviceFulfilledActionType> {
  return async dispatch => {
    // Only `setSelectedCamera` returns a Promise.
    if (payload.type === CallingDeviceType.CAMERA) {
      await calling.setSelectedCamera(payload.selectedDevice);
    } else if (payload.type === CallingDeviceType.MICROPHONE) {
      calling.setPreferredMicrophone(payload.selectedDevice);
    } else if (payload.type === CallingDeviceType.SPEAKER) {
      calling.setSelectedSpeaker(payload.selectedDevice);
    }
    dispatch({
      type: CHANGE_IO_DEVICE_FULFILLED,
      payload,
    });
  };
}

function closeNeedPermissionScreen(): CloseNeedPermissionScreenActionType {
  return {
    type: CLOSE_NEED_PERMISSION_SCREEN,
    payload: null,
  };
}

function cancelCall(payload: CancelCallType): CancelCallActionType {
  calling.stopCallingLobby(payload.conversationId);

  return {
    type: CANCEL_CALL,
  };
}

function cancelIncomingGroupCallRing(
  payload: CancelIncomingGroupCallRingType
): CancelIncomingGroupCallRingActionType {
  return {
    type: CANCEL_INCOMING_GROUP_CALL_RING,
    payload,
  };
}

function declineCall(
  payload: DeclineCallType
): SyncStateThunk<
  CancelIncomingGroupCallRingActionType | DeclineCallActionType
> {
  return (dispatch, getState) => {
    const { conversationId } = payload;

    const call = getOwn(getState().calling.callsByConversation, conversationId);
    if (!call) {
      log.warn('Trying to decline a non-existent call');
      return;
    }

    switch (call.callMode) {
      case CallMode.Direct:
        calling.declineDirectCall(conversationId);
        dispatch({
          type: DECLINE_DIRECT_CALL,
          payload,
        });
        break;
      case CallMode.Group: {
        const { ringId } = call;
        if (ringId === undefined) {
          log.error('Trying to decline a group call without a ring ID');
        } else {
          calling.declineGroupCall(conversationId, ringId);
          dispatch({
            type: CANCEL_INCOMING_GROUP_CALL_RING,
            payload: { conversationId, ringId },
          });
        }
        break;
      }
      case CallMode.Adhoc:
        log.error(
          'Cannot decline an adhoc call because adhoc calls should never be incoming.'
        );
        break;
      default:
        throw missingCaseError(call);
    }
  };
}

const globalCapturers = new WeakMap<DesktopCapturerBaton, DesktopCapturer>();

function getPresentingSources(): AsyncStateThunk<
  | SetCapturerBatonActionType
  | SetPresentingSourcesActionType
  | ToggleNeedsScreenRecordingPermissionsActionType
> {
  return async (dispatch, getState) => {
    const i18n = getIntl(getState());

    // We check if the user has permissions first before calling desktopCapturer
    // Next we call getPresentingSources so that one gets the prompt for permissions,
    // if necessary.
    // Finally, we have the if statement which shows the modal, if needed.
    // It is in this exact order so that during first-time-use one will be
    // prompted for permissions and if they so happen to deny we can still
    // capture that state correctly.
    const platform = getPlatform(getState());
    const needsPermission =
      platform === 'darwin' &&
      !isNativeMacScreenShareSupported &&
      (await window.IPC.getMediaAccessStatus('screen')) === 'denied';

    const capturer = new DesktopCapturer({
      i18n,
      onPresentableSources(presentableSources) {
        if (needsPermission) {
          // Abort
          capturer.abort();
          return;
        }

        dispatch({
          type: SET_PRESENTING_SOURCES,
          payload: {
            presentableSources,
          },
        });
      },
      onMediaStream(mediaStream) {
        void dispatch(
          _setPresenting(
            getPresentingSource(getState()) || {
              id: 'media-stream',
              name: '',
            },
            mediaStream
          )
        );
      },
      onError(error) {
        log.error('getPresentingSources: got error', Errors.toLogFormat(error));
      },
    });
    globalCapturers.set(capturer.baton, capturer);

    dispatch({
      type: SET_CAPTURER_BATON,
      payload: capturer.baton,
    });

    if (needsPermission) {
      dispatch(toggleScreenRecordingPermissionsDialog(true));
    }
  };
}

function groupCallAudioLevelsChange(
  payload: GroupCallAudioLevelsChangeActionPayloadType
): GroupCallAudioLevelsChangeActionType {
  return { type: GROUP_CALL_AUDIO_LEVELS_CHANGE, payload };
}

function groupCallEnded(
  payload: GroupCallEndedActionPayloadType
): SyncStateThunk<GroupCallEndedActionType | ShowErrorModalActionType> {
  return (dispatch, getState) => {
    const { endedReason } = payload;
    if (endedReason === CallEndReason.DeniedRequestToJoinCall) {
      const i18n = getIntl(getState());
      dispatch({
        type: SHOW_ERROR_MODAL,
        payload: {
          title: i18n('icu:calling__join-request-denied-title'),
          description: i18n('icu:calling__join-request-denied'),
          buttonVariant: ButtonVariant.Primary,
        },
      });
      return;
    }
    if (endedReason === CallEndReason.RemovedFromCall) {
      const i18n = getIntl(getState());
      dispatch({
        type: SHOW_ERROR_MODAL,
        payload: {
          title: i18n('icu:calling__removed-from-call-title'),
          description: i18n('icu:calling__removed-from-call'),
          buttonVariant: ButtonVariant.Primary,
        },
      });
      return;
    }
    if (endedReason === CallEndReason.HasMaxDevices) {
      const i18n = getIntl(getState());
      dispatch({
        type: SHOW_ERROR_MODAL,
        payload: {
          title: i18n('icu:calling__has-max-devices--title'),
          description: i18n('icu:calling__has-max-devices'),
          buttonVariant: ButtonVariant.Primary,
        },
      });
      return;
    }

    dispatch({ type: GROUP_CALL_ENDED, payload });
  };
}

function receiveGroupCallReactions(
  payload: GroupCallReactionsReceivedArgumentType
): AsyncStateThunk<
  GroupCallReactionsReceivedActionType | GroupCallReactionsExpiredActionType
> {
  return async dispatch => {
    const { callMode, conversationId } = payload;
    const timestamp = Date.now();

    const reactions = payload.reactions.map(reaction => {
      return {
        demuxId: reaction.demuxId,
        value: Emoji.unsafeCastMaybeInvalidStringToVariant(reaction.value),
      };
    });

    dispatch({
      type: GROUP_CALL_REACTIONS_RECEIVED,
      payload: { conversationId, callMode, timestamp, reactions },
    });
    await sleep(CALLING_REACTIONS_LIFETIME);

    dispatch({
      type: GROUP_CALL_REACTIONS_EXPIRED,
      payload: { conversationId, timestamp },
    });
  };
}

function groupCallRaisedHandsChange(
  payload: GroupCallRaisedHandsChangeActionPayloadType
): AsyncStateThunk<GroupCallRaisedHandsChangeActionType> {
  return async (dispatch, getState) => {
    const { callMode, conversationId, raisedHands } = payload;

    const existingCall = getGroupCall(
      conversationId,
      getState().calling,
      callMode
    );
    const isFirstHandRaised =
      existingCall &&
      !existingCall.raisedHands?.length &&
      raisedHands.length > 0;
    if (isFirstHandRaised) {
      drop(callingTones.handRaised());
    }

    dispatch({ type: GROUP_CALL_RAISED_HANDS_CHANGE, payload });
  };
}

function groupCallStateChange(
  payload: GroupCallStateChangeArgumentType
): AsyncStateThunk<GroupCallStateChangeActionType> {
  return async (dispatch, getState) => {
    let didSomeoneStartPresenting: boolean;
    const activeCall = getActiveCall(getState().calling);
    if (isGroupOrAdhocCallState(activeCall)) {
      const wasSomeonePresenting = activeCall.remoteParticipants.some(
        participant => participant.presenting
      );
      const isSomeonePresenting = payload.remoteParticipants.some(
        participant => participant.presenting
      );
      didSomeoneStartPresenting = !wasSomeonePresenting && isSomeonePresenting;
    } else {
      didSomeoneStartPresenting = false;
    }

    const { ourAci } = getState().user;
    strictAssert(ourAci, 'groupCallStateChange failed to fetch our ACI');

    dispatch({
      type: GROUP_CALL_STATE_CHANGE,
      payload: {
        ...payload,
        ourAci,
      },
    });

    if (didSomeoneStartPresenting) {
      void callingTones.someonePresenting();
    }
  };
}

// From sync messages, to notify us that another device joined or changed a call link.
function handleCallLinkUpdate(
  payload: HandleCallLinkUpdateType
): AsyncStateThunk<HandleCallLinkUpdateActionType | CallHistoryAdd> {
  return async dispatch => {
    const { rootKey, adminKey } = payload;
    const callLinkRootKey = CallLinkRootKey.parse(rootKey);
    const roomId = getRoomIdFromRootKey(callLinkRootKey);
    const logId = `handleCallLinkUpdate(${roomId})`;

    const callLink: CallLinkType = {
      ...CALL_LINK_DEFAULT_STATE,
      storageNeedsSync: false,
      roomId,
      rootKey,
      adminKey,
    };

    const result = await DataWriter.insertOrUpdateCallLinkFromSync(callLink);
    const { inserted, updated, callLink: resultCallLink } = result;

    // Sync messages only include rootKey and adminKey. We will update a record here
    // if another device tells us of the adminKey. If other info has changed,
    // we need to fetch the call link from the server with callLinkRefreshJobQueue.
    if (inserted || updated) {
      if (inserted) {
        log.info(`${logId}: Saved new call link`);
      } else {
        log.info(`${logId}: Updated existing call link with new adminKey`);
      }
      dispatch({
        type: HANDLE_CALL_LINK_UPDATE,
        payload: { callLink: resultCallLink },
      });
    }

    const isPlaceholderCallHistoryNeeded = inserted && adminKey != null;
    if (isPlaceholderCallHistoryNeeded) {
      const callHistory = toCallHistoryFromUnusedCallLink(callLink);
      await DataWriter.saveCallHistory(callHistory);
      dispatch(addCallHistory(callHistory));
    }

    // Schedule async refresh. It's possible to get a big batch of sync messages.
    // This job will throttle requests to the calling server.
    drop(
      callLinkRefreshJobQueue.add({
        rootKey,
        source: 'handleCallLinkUpdate',
      })
    );
  };
}

function handleCallLinkUpdateLocal(
  callLink: CallLinkType
): SyncStateThunk<HandleCallLinkUpdateActionType> {
  return dispatch => {
    dispatch({
      type: HANDLE_CALL_LINK_UPDATE,
      payload: { callLink },
    });
  };
}

function handleCallLinkDelete(
  payload: HandleCallLinkDeleteType
): AsyncStateThunk<HandleCallLinkDeleteActionType> {
  return async dispatch => {
    dispatch({
      type: HANDLE_CALL_LINK_DELETE,
      payload,
    });

    void dispatch(reloadCallHistory());
  };
}

function hangUpActiveCall(reason: string): AsyncStateThunk<HangUpActionType> {
  return async (dispatch, getState) => {
    const state = getState();

    const activeCall = getActiveCall(state.calling);
    if (!activeCall) {
      return;
    }

    const { conversationId } = activeCall;

    calling.hangup({ conversationId, reason });

    dispatch({
      type: HANG_UP,
      payload: {
        conversationId,
      },
    });

    if (isGroupOrAdhocCallState(activeCall)) {
      // We want to give the group call time to disconnect.
      await sleep(1000);
      doGroupCallPeek({
        conversationId,
        callMode: activeCall.callMode,
        dispatch,
        getState,
      });
    }
  };
}

function setSuggestLowerHand(
  suggestLowerHand: boolean
): SuggestLowerHandActionType {
  return {
    type: SUGGEST_LOWER_HAND,
    payload: { suggestLowerHand },
  };
}

function sendGroupCallRaiseHand(
  payload: SendGroupCallRaiseHandType
): SyncStateThunk<SendGroupCallRaiseHandActionType> {
  return dispatch => {
    calling.sendGroupCallRaiseHand(payload.conversationId, payload.raise);

    dispatch({
      type: RAISE_HAND_GROUP_CALL,
      payload,
    });
  };
}

function sendGroupCallReaction(
  payload: SendGroupCallReactionType
): AsyncStateThunk<
  SendGroupCallReactionActionType | GroupCallReactionsExpiredActionType
> {
  return async dispatch => {
    const { callMode, conversationId } = payload;
    const timestamp = Date.now();

    calling.sendGroupCallReaction(payload.conversationId, payload.value);
    dispatch({
      type: SEND_GROUP_CALL_REACTION,
      payload: { ...payload, callMode, timestamp },
    });
    await sleep(CALLING_REACTIONS_LIFETIME);

    dispatch({
      type: GROUP_CALL_REACTIONS_EXPIRED,
      payload: { conversationId, timestamp },
    });
  };
}

function receiveIncomingDirectCall(
  payload: IncomingDirectCallType
): SyncStateThunk<IncomingDirectCallActionType> {
  return (dispatch, getState) => {
    const callState = getState().calling;

    if (
      callState.activeCallState &&
      callState.activeCallState.conversationId === payload.conversationId
    ) {
      calling.stopCallingLobby();
    }

    dispatch({
      type: INCOMING_DIRECT_CALL,
      payload,
    });
  };
}

function receiveIncomingGroupCall(
  payload: IncomingGroupCallType
): IncomingGroupCallActionType {
  return {
    type: INCOMING_GROUP_CALL,
    payload,
  };
}

function openSystemPreferencesAction(): SyncStateThunk {
  return () => {
    drop(window.IPC.openSystemMediaPermissions('screenCapture'));
  };
}

function joinedAdhocCall(roomId: string): AsyncStateThunk {
  return async (_dispatch, getState) => {
    const state = getState();
    const callLink = getOwn(state.calling.callLinks, roomId);
    if (!callLink) {
      log.warn(`joinedAdhocCall(${roomId}): call link not found`);
      return;
    }

    drop(sendCallLinkUpdateSync(callLink));
  };
}

function maybePeekGroupCall(
  conversationId: string
): SyncStateThunk<GroupCallPeekActionType> {
  return (dispatch, getState) => {
    const call = getOwn(getState().calling.callsByConversation, conversationId);

    if (call && !isGroupOrAdhocCallState(call)) {
      return;
    }

    const existingPeekInfo = call?.peekInfo;

    // We peek if:
    // 1. this is the first time since app has started that we've peeked, or
    // 2. we've peeked prior and there is an ongoing group call
    if (existingPeekInfo == null) {
      doGroupCallPeek({
        conversationId,
        callMode: call?.callMode ?? CallMode.Group,
        dispatch,
        getState,
      });
    } else if (
      call &&
      call.joinState === GroupCallJoinState.NotJoined &&
      existingPeekInfo.deviceCount > 0
    ) {
      doGroupCallPeek({
        conversationId,
        callMode: call.callMode,
        dispatch,
        getState,
      });
    }
  };
}

function peekNotConnectedGroupCall(
  payload: PeekNotConnectedGroupCallType
): SyncStateThunk<GroupCallPeekActionType> {
  return (dispatch, getState) => {
    const { callMode, conversationId, callIdAwaitingPeek } = payload;
    doGroupCallPeek({
      conversationId,
      callMode,
      callIdAwaitingPeek,
      dispatch,
      getState,
    });
  };
}

function refreshIODevices(
  payload: MediaDeviceSettings
): RefreshIODevicesActionType {
  return {
    type: REFRESH_IO_DEVICES,
    payload,
  };
}

function remoteSharingScreenChange(
  payload: RemoteSharingScreenChangeType
): RemoteSharingScreenChangeActionType {
  return {
    type: REMOTE_SHARING_SCREEN_CHANGE,
    payload,
  };
}

function remoteAudioChange(
  payload: RemoteAudioChangeType
): RemoteAudioChangeActionType {
  return {
    type: REMOTE_AUDIO_CHANGE,
    payload,
  };
}
function remoteVideoChange(
  payload: RemoteVideoChangeType
): RemoteVideoChangeActionType {
  return {
    type: REMOTE_VIDEO_CHANGE,
    payload,
  };
}

function returnToActiveCall(): ReturnToActiveCallActionType {
  return {
    type: RETURN_TO_ACTIVE_CALL,
  };
}

function selectPresentingSource(id: string): SelectPresentingSourceActionType {
  return {
    type: SELECT_PRESENTING_SOURCE,
    payload: id,
  };
}

function setIsCallActive(isCallActive: boolean): SyncStateThunk {
  return () => {
    window.IPC.setIsCallActive(isCallActive);
  };
}

function setRendererCanvas(payload: SetRendererCanvasType): SyncStateThunk {
  return () => {
    calling.videoRenderer.setCanvas(payload.element);
    calling.videoRenderer.setSizer(payload.sizeCallback);
  };
}

function setLocalAudio(
  payload?: Parameters<SetLocalAudioType>[0]
): SyncStateThunk<SetLocalAudioActionType> {
  return (dispatch, getState) => {
    const { activeCallState } = getState().calling;
    if (!activeCallState || activeCallState.state !== 'Active') {
      log.warn('Trying to set local audio when no call is active');
      return;
    }

    const enabled = payload?.enabled ?? !activeCallState.hasLocalAudio;
    if (!payload?.isUIOnly) {
      calling.setOutgoingAudio(activeCallState.conversationId, enabled);
    }
    dispatch({
      type: SET_LOCAL_AUDIO_FULFILLED,
      payload: {
        enabled,
      },
    });
  };
}

let setLocalVideoAbortController: AbortController | null = null;

function setLocalVideo(
  payload: Parameters<SetLocalVideoType>[0]
): AsyncStateThunk<SetLocalVideoFulfilledActionType> {
  return async (dispatch, getState) => {
    const activeCall = getActiveCall(getState().calling);
    if (!activeCall) {
      log.warn('Trying to set local video when no call is active');
      return;
    }

    setLocalVideoAbortController?.abort();
    const abortController = new AbortController();
    setLocalVideoAbortController = abortController;

    let enabled = payload.enabled;
    if (await requestCameraPermissions({ forCalling: true })) {
      if (
        isGroupOrAdhocCallState(activeCall) ||
        (activeCall.callMode === CallMode.Direct && activeCall.callState)
      ) {
        await calling.setOutgoingVideo(
          activeCall.conversationId,
          payload.enabled,
          abortController.signal
        );
      } else if (payload.enabled) {
        await calling.enableLocalCamera(activeCall.callMode);
      } else {
        calling.disableLocalVideo();
      }
    } else {
      enabled = false;
    }

    if (abortController.signal.aborted) {
      return;
    }
    setLocalVideoAbortController = null;

    dispatch({
      type: SET_LOCAL_VIDEO_FULFILLED,
      payload: {
        enabled,
      },
    });
  };
}

function setMutedBy(
  payload: Parameters<SetMutedByType>[0]
): SyncStateThunk<SetMutedByActionType> {
  return (dispatch, getState) => {
    const state = getState();
    const activeCall = getActiveCall(state.calling);
    if (!activeCall) {
      log.warn('Trying to set muted by when no call is active');
      return;
    }

    const activeCallState = getActiveCallState(state);
    if (!activeCallState || !activeCallState.hasLocalAudio) {
      log.info(
        'Trying to set muted by when no active call state or already muted'
      );
      return;
    }

    calling.setOutgoingAudioRemoteMuted(
      activeCall.conversationId,
      payload.mutedBy
    );

    dispatch({
      type: SET_MUTED_BY,
      payload,
    });
  };
}

function onObservedRemoteMute(
  payload: ObservedRemoteMuteDucksType
): SyncStateThunk<ObservedRemoteMuteActionType> {
  return (dispatch, getState) => {
    const activeCall = getActiveCall(getState().calling);
    if (!activeCall) {
      log.warn('Trying to record remote mute when no call is active');
      return;
    }

    dispatch({
      type: OBSERVED_REMOTE_MUTE,
      payload,
    });
  };
}

function setGroupCallVideoRequest(
  payload: SetGroupCallVideoRequestType
): SyncStateThunk {
  return () => {
    calling.setGroupCallVideoRequest(
      payload.conversationId,
      payload.resolutions.map(resolution => ({
        ...resolution,
        // The `framerate` property in RingRTC has to be set, even if it's set to
        //   `undefined`.
        framerate: undefined,
      })),
      payload.speakerHeight
    );
  };
}

function _setPresenting(
  sourceToPresent?: PresentedSource,
  mediaStream?: MediaStream
): AsyncStateThunk<SetPresentingFulfilledActionType> {
  return async (dispatch, getState) => {
    const state = getState();
    const callingState = state.calling;

    const { activeCallState } = callingState;
    const activeCall = getActiveCall(callingState);
    if (
      !activeCall ||
      !activeCallState ||
      activeCallState.state === 'Waiting'
    ) {
      log.warn('Trying to present when no call is active');
      return;
    }

    let rootKey: string | undefined;
    if (activeCall.callMode === CallMode.Adhoc) {
      const callLink = getOwn(
        getCallLinksByRoomId(state),
        activeCall.conversationId
      );
      rootKey = callLink?.rootKey;
    }

    await calling.setPresenting({
      conversationId: activeCall.conversationId,
      mediaStream,
      source: sourceToPresent,
      callLinkRootKey: rootKey,
    });

    dispatch({
      type: SET_PRESENTING,
      payload: sourceToPresent,
    });

    if (mediaStream) {
      await callingTones.someonePresenting();
    }
  };
}

function cancelPresenting(): AsyncStateThunk<SetPresentingFulfilledActionType> {
  return _setPresenting(undefined, undefined);
}

function setOutgoingRing(payload: boolean): SetOutgoingRingActionType {
  return {
    type: SET_OUTGOING_RING,
    payload,
  };
}

function onOutgoingVideoCallInConversation(
  conversationId: string
): AsyncStateThunk<StartCallingLobbyActionType | ShowToastActionType> {
  return async (dispatch, getState) => {
    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      throw new Error(
        `onOutgoingVideoCallInConversation: No conversation found for conversation ${conversationId}`
      );
    }

    log.info('onOutgoingVideoCallInConversation: about to start a video call');

    const call = getOwn(getState().calling.callsByConversation, conversationId);

    // Technically not necessary, but isAnybodyElseInGroupCall requires it
    const ourAci = itemStorage.user.getCheckedAci();
    const isOngoingGroupCall =
      call &&
      ourAci &&
      isGroupOrAdhocCallState(call) &&
      call.peekInfo &&
      isAnybodyElseInGroupCall(call.peekInfo, ourAci);

    if (conversation.get('terminated')) {
      dispatch({
        type: SHOW_TOAST,
        payload: {
          toastType: ToastType.CannotStartGroupCall,
        },
      });
      return;
    }

    // If it's a group call on an announcementsOnly group, only allow join if the call
    //   has already been started (presumably by the admin)
    if (conversation.get('announcementsOnly') && !conversation.areWeAdmin()) {
      if (!isOngoingGroupCall) {
        dispatch({
          type: SHOW_TOAST,
          payload: {
            toastType: ToastType.CannotStartGroupCall,
          },
        });
        return;
      }
    }

    const source = isOngoingGroupCall
      ? SafetyNumberChangeSource.JoinCall
      : SafetyNumberChangeSource.InitiateCall;

    if (await isCallSafe(conversation.attributes, source)) {
      log.info(
        'onOutgoingVideoCallInConversation: call is deemed "safe". Starting lobby'
      );
      void dispatch(
        startCallingLobby({
          conversationId,
          isVideoCall: true,
        })
      );
    } else {
      log.info(
        'onOutgoingVideoCallInConversation: call is deemed "unsafe". Stopping'
      );
    }
  };
}

function onOutgoingAudioCallInConversation(
  conversationId: string
): AsyncStateThunk<StartCallingLobbyActionType> {
  return async dispatch => {
    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      throw new Error(
        `onOutgoingAudioCallInConversation: No conversation found for conversation ${conversationId}`
      );
    }

    if (!isDirectConversation(conversation.attributes)) {
      throw new Error(
        `onOutgoingAudioCallInConversation: Conversation ${conversation.idForLogging()} is not 1:1`
      );
    }
    // Because audio calls are currently restricted to 1:1 conversations, this will always
    //   be a new call we are initiating.
    const source = SafetyNumberChangeSource.InitiateCall;

    log.info('onOutgoingAudioCallInConversation: about to start an audio call');

    if (await isCallSafe(conversation.attributes, source)) {
      log.info(
        'onOutgoingAudioCallInConversation: call is deemed "safe". Starting lobby'
      );
      void dispatch(
        startCallingLobby({
          conversationId,
          isVideoCall: false,
        })
      );
    } else {
      log.info(
        'onOutgoingAudioCallInConversation: call is deemed "unsafe". Stopping'
      );
    }
  };
}

function createCallLink(
  onCreated: (roomId: string) => void
): AsyncStateThunk<CallHistoryAdd | HandleCallLinkUpdateActionType> {
  return async dispatch => {
    const callLink = await calling.createCallLink();
    const callHistory = toCallHistoryFromUnusedCallLink(callLink);
    await Promise.all([
      DataWriter.insertCallLink(callLink),
      DataWriter.saveCallHistory(callHistory),
    ]);

    runStorageServiceUploadJob({ reason: 'createCallLink' });

    dispatch({
      type: HANDLE_CALL_LINK_UPDATE,
      payload: { callLink },
    });
    dispatch(addCallHistory(callHistory));
    // Call after dispatching the action to ensure the call link is in the store
    onCreated(callLink.roomId);
  };
}

function deleteCallLink(
  roomId: string
): AsyncStateThunk<HandleCallLinkDeleteActionType | ShowErrorModalActionType> {
  return async (dispatch, getState) => {
    const callLink = await DataReader.getCallLinkByRoomId(roomId);
    if (!callLink) {
      return;
    }

    const isStorageSyncNeeded = await DataWriter.markCallLinkDeleted(
      roomId,
      Date.now()
    );
    if (isStorageSyncNeeded) {
      runStorageServiceUploadJob({ reason: 'deleteCallLink' });
    }
    try {
      if (isCallLinkAdmin(callLink)) {
        // This throws if call link is active or network is unavailable.
        await calling.deleteCallLink(callLink);
        drop(callLinkCleanupService.trigger('deleted call link'));
      }

      await DataWriter.deleteCallHistoryByRoomId(callLink.roomId);
      void dispatch(handleCallLinkDelete({ roomId }));
    } catch (error) {
      log.warn('clearCallHistory: Failed to delete call link', error);
      const i18n = getIntl(getState());
      const payload: ErrorModalDataProps = {
        // @ts-expect-error ConfirmationDialog migration: Needs title
        title: null,
        description: i18n('icu:calling__call-link-delete-failed'),
      };
      dispatch({ type: SHOW_ERROR_MODAL, payload });
    }
  };
}

function updateCallLinkName(
  roomId: string,
  name: string
): AsyncStateThunk<HandleCallLinkUpdateActionType> {
  return async dispatch => {
    const prevCallLink = await DataReader.getCallLinkByRoomId(roomId);
    strictAssert(
      prevCallLink,
      `updateCallLinkName(${roomId}): call link not found`
    );
    const callLinkState = await calling.updateCallLinkName(prevCallLink, name);
    const callLink = await DataWriter.updateCallLinkState(
      roomId,
      callLinkState
    );
    dispatch({
      type: HANDLE_CALL_LINK_UPDATE,
      payload: { callLink },
    });
  };
}

function updateCallLinkRestrictions(
  roomId: string,
  restrictions: CallLinkRestrictions
): AsyncStateThunk<HandleCallLinkUpdateActionType> {
  return async dispatch => {
    const prevCallLink = await DataReader.getCallLinkByRoomId(roomId);
    strictAssert(
      prevCallLink,
      `updateCallLinkRestrictions(${roomId}): call link not found`
    );
    const callLinkState = await calling.updateCallLinkRestrictions(
      prevCallLink,
      restrictions
    );
    const callLink = await DataWriter.updateCallLinkState(
      roomId,
      callLinkState
    );
    dispatch({
      type: HANDLE_CALL_LINK_UPDATE,
      payload: { callLink },
    });
  };
}

function startCallLinkLobbyByRoomId({
  roomId,
}: StartCallLinkLobbyByRoomIdType): AsyncStateThunk<
  StartCallLinkLobbyActionType | ShowErrorModalActionType
> {
  return async (dispatch, getState) => {
    const state = getState();
    const callLink = getOwn(state.calling.callLinks, roomId);
    strictAssert(
      callLink,
      `startCallLinkLobbyByRoomId(${roomId}): call link not found`
    );

    const { rootKey } = callLink;
    await _startCallLinkLobby({ rootKey, dispatch, getState });
  };
}

function startCallLinkLobby({
  rootKey,
}: StartCallLinkLobbyType): AsyncStateThunk<
  StartCallLinkLobbyActionType | ShowErrorModalActionType
> {
  return async (dispatch, getState) => {
    await _startCallLinkLobby({ rootKey, dispatch, getState });
  };
}

const _startCallLinkLobby = async ({
  rootKey,
  dispatch,
  getState,
}: {
  rootKey: string;
  dispatch: StateDispatch<
    | CallLobbyFailedActionType
    | StartCallLinkLobbyActionType
    | ShowErrorModalActionType
    | ToggleConfirmLeaveCallModalActionType
    | TogglePipActionType
    | WaitingForCallLinkLobbyActionType
  >;
  getState: () => RootStateType;
}) => {
  const callLinkRootKey = CallLinkRootKey.parse(rootKey);
  const roomId = getRoomIdFromRootKey(callLinkRootKey);
  const state = getState();

  const logId = `_startCallLinkLobby(${roomId})`;

  const { activeCallState } = state.calling;
  if (activeCallState && activeCallState.conversationId === roomId) {
    if (activeCallState.state === 'Active') {
      dispatch(togglePip());
    } else {
      log.warn(
        `${logId}: Attempted to start lobby while already waiting for this call!`
      );
    }
    return;
  }
  if (activeCallState) {
    if (activeCallState.state !== 'Active') {
      log.warn(
        `${logId}: Call wasn't active; still showing leave call modal`,
        activeCallState
      );
    }
    dispatch(
      toggleConfirmLeaveCallModal({
        type: 'adhoc-rootKey',
        rootKey,
      })
    );
    return;
  }

  let success = false;
  try {
    dispatch({
      type: WAITING_FOR_CALL_LINK_LOBBY,
      payload: {
        roomId,
      },
    });

    let callLinkState: CallLinkStateType | null = null;
    try {
      callLinkState = await calling.readCallLink(callLinkRootKey);
    } catch (error) {
      log.error(
        `${logId}: Failed to read call link`,
        Errors.toLogFormat(error)
      );
      const i18n = getIntl(getState());
      dispatch({
        type: SHOW_ERROR_MODAL,
        payload: {
          title: i18n('icu:calling__cant-join'),
          description: i18n('icu:calling__call-link-connection-issues'),
          buttonVariant: ButtonVariant.Primary,
        },
      });
      return;
    }

    // readCallLink returns null only when the server responds 404
    if (callLinkState == null) {
      const i18n = getIntl(getState());
      dispatch({
        type: SHOW_ERROR_MODAL,
        payload: {
          title: i18n('icu:calling__cant-join'),
          description: i18n('icu:calling__call-link-no-longer-valid'),
          buttonVariant: ButtonVariant.Primary,
        },
      });
      return;
    }

    if (
      callLinkState.revoked ||
      callLinkState.expiration == null ||
      callLinkState.expiration < new Date().getTime()
    ) {
      const i18n = getIntl(getState());
      dispatch({
        type: SHOW_ERROR_MODAL,
        payload: {
          title: i18n('icu:calling__cant-join'),
          description: i18n('icu:calling__call-link-no-longer-valid'),
          buttonVariant: ButtonVariant.Primary,
        },
      });
      return;
    }

    const callLink = await DataReader.getCallLinkByRoomId(roomId);
    if (callLink) {
      await DataWriter.updateCallLinkState(roomId, callLinkState);
      log.info(`${logId}: Updated existing call link`);
    } else {
      const { name, restrictions, expiration, revoked } = callLinkState;
      await DataWriter.insertCallLink({
        roomId,
        rootKey,
        adminKey: null,
        name,
        restrictions,
        revoked,
        expiration,
        storageNeedsSync: false,
      });
      log.info(`${logId}: Saved new call link`);
    }

    const groupCall = getGroupCall(roomId, state.calling, CallMode.Adhoc);
    const groupCallDeviceCount =
      groupCall?.peekInfo?.deviceCount ||
      groupCall?.remoteParticipants.length ||
      0;

    const { adminKey } = getOwn(state.calling.callLinks, roomId) ?? {};
    const adminPasskey = adminKey ? toAdminKeyBytes(adminKey) : undefined;

    const callLobbyData = await calling.startCallLinkLobby({
      callLinkRootKey,
      adminPasskey,
      hasLocalAudio:
        groupCallDeviceCount < MAX_CALL_PARTICIPANTS_FOR_DEFAULT_MUTE,
    });
    if (!callLobbyData) {
      throw new Error('Failed to start call lobby');
    }

    dispatch({
      type: START_CALL_LINK_LOBBY,
      payload: {
        ...callLobbyData,
        callLinkState,
        callLinkRoomId: roomId,
        callLinkRootKey: rootKey,
        conversationId: roomId,
        isConversationTooBigToRing: false,
      },
    });
    success = true;
  } catch (error) {
    log.error(`${logId}: Failed to start lobby`, Errors.toLogFormat(error));
  } finally {
    if (!success) {
      try {
        calling.stopCallingLobby(roomId);
      } catch (innerError) {
        log.error(
          `${logId}: Failed to stop calling lobby`,
          Errors.toLogFormat(innerError)
        );
      }

      dispatch({
        type: CALL_LOBBY_FAILED,
        payload: { conversationId: roomId },
      });
    }
  }
};

function leaveCurrentCallAndStartCallingLobby(
  data: StartCallData
): AsyncStateThunk<HangUpActionType> {
  return async dispatch => {
    void dispatch(
      hangUpActiveCall(
        'Leave call button pressed in ConfirmLeaveCurrentCallModal'
      )
    );

    const { type } = data;
    if (type === 'conversation') {
      const { conversationId, isVideoCall } = data;
      void dispatch(startCallingLobby({ conversationId, isVideoCall }));
    } else if (type === 'adhoc-roomId') {
      const { roomId } = data;
      void dispatch(startCallLinkLobbyByRoomId({ roomId }));
    } else if (type === 'adhoc-rootKey') {
      const { rootKey } = data;
      void dispatch(startCallLinkLobby({ rootKey }));
    } else {
      throw missingCaseError(type);
    }
  };
}

function startCallingLobby({
  conversationId,
  isVideoCall,
}: StartCallingLobbyType): AsyncStateThunk<
  | CallLobbyFailedActionType
  | StartCallingLobbyActionType
  | ToggleConfirmLeaveCallModalActionType
  | TogglePipActionType
  | WaitingForCallingLobbyActionType
> {
  return async (dispatch, getState) => {
    const state = getState();
    const conversation = getOwn(
      state.conversations.conversationLookup,
      conversationId
    );
    strictAssert(
      conversation,
      "startCallingLobby: can't start lobby without a conversation"
    );

    const logId = `startCallingLobby(${getConversationIdForLogging(conversation)})`;

    if (getIsRecording(state.audioRecorder)) {
      log.warn(`${logId}: ignoring, voice note recording in progress`);
      return;
    }

    const { activeCallState } = state.calling;

    if (activeCallState && activeCallState.conversationId === conversationId) {
      if (activeCallState.state === 'Active') {
        dispatch(togglePip());
      } else {
        log.warn(
          `${logId}: Attempted to start lobby while already waiting for this call!`
        );
      }
      return;
    }
    if (activeCallState) {
      if (activeCallState.state !== 'Active') {
        log.warn(
          `${logId}: Call wasn't active; still showing leave call modal`,
          activeCallState
        );
      }
      dispatch(
        toggleConfirmLeaveCallModal({
          type: 'conversation',
          conversationId,
          isVideoCall,
        })
      );
      return;
    }

    let success = false;
    try {
      dispatch({
        type: WAITING_FOR_CALLING_LOBBY,
        payload: {
          conversationId,
        },
      });

      // The group call device count is considered 0 for a direct call.
      const groupCall = getGroupCall(
        conversationId,
        state.calling,
        CallMode.Group
      );
      const groupCallDeviceCount =
        groupCall?.peekInfo?.deviceCount ||
        groupCall?.remoteParticipants.length ||
        0;
      const callLobbyData = await calling.startCallingLobby({
        conversation,
        hasLocalAudio:
          groupCallDeviceCount < MAX_CALL_PARTICIPANTS_FOR_DEFAULT_MUTE,
        preferLocalVideo: isVideoCall,
      });
      if (!callLobbyData) {
        throw new Error('Failed to start call lobby');
      }

      dispatch({
        type: START_CALLING_LOBBY,
        payload: {
          ...callLobbyData,
          conversationId,
          isConversationTooBigToRing: isConversationTooBigToRing(conversation),
        },
      });
      success = true;
    } catch (error) {
      log.error(`${logId}: Failed to start lobby`, Errors.toLogFormat(error));
    } finally {
      if (!success) {
        try {
          calling.stopCallingLobby(conversationId);
        } catch (innerError) {
          log.error(
            `${logId}: Failed to stop calling lobby`,
            Errors.toLogFormat(innerError)
          );
        }

        dispatch({
          type: CALL_LOBBY_FAILED,
          payload: { conversationId },
        });
      }
    }
  };
}

function startCall(payload: StartCallType): AsyncStateThunk {
  return async (_dispatch, getState) => {
    const { conversationId } = payload;

    const logId = `startCall(${conversationId})`;
    const state = getState();
    const { activeCallState } = state.calling;

    if (
      !activeCallState ||
      activeCallState?.state === 'Waiting' ||
      activeCallState?.conversationId !== conversationId
    ) {
      log.error(`${logId}: Call is not ready`, activeCallState);
      return;
    }

    const { callMode, hasLocalAudio, hasLocalVideo } = activeCallState;

    log.info(`${logId}: starting, mode ${callMode}`);

    switch (callMode) {
      case CallMode.Direct:
        await calling.startOutgoingDirectCall(conversationId, {
          hasLocalAudio,
          hasLocalVideo,
        });
        break;
      case CallMode.Group: {
        let outgoingRing: boolean;

        if (activeCallState?.outgoingRing) {
          const conversation = getOwn(
            state.conversations.conversationLookup,
            activeCallState.conversationId
          );
          outgoingRing = Boolean(
            conversation && !isConversationTooBigToRing(conversation)
          );
        } else {
          outgoingRing = false;
        }

        await calling.joinGroupCall(
          conversationId,
          hasLocalAudio,
          hasLocalVideo,
          outgoingRing
        );
        // The calling service should already be wired up to Redux so we don't need to
        //   dispatch anything here.
        break;
      }
      case CallMode.Adhoc: {
        const callLink = getOwn(state.calling.callLinks, conversationId);
        if (!callLink) {
          log.error(
            `startCall: Failed to start call link call because roomId ${conversationId} is missing from calling state`
          );
          return;
        }

        await calling.joinCallLinkCall({
          roomId: conversationId,
          rootKey: callLink.rootKey,
          adminKey: callLink.adminKey ?? undefined,
          hasLocalAudio,
          hasLocalVideo,
        });

        // The calling service should already be wired up to Redux so we don't need to
        //   dispatch anything here.
        break;
      }
      default:
        throw missingCaseError(callMode);
    }
  };
}

function toggleParticipants(): ToggleParticipantsActionType {
  return {
    type: TOGGLE_PARTICIPANTS,
  };
}

function togglePip(): TogglePipActionType {
  return {
    type: TOGGLE_PIP,
  };
}

function toggleSelfViewExpanded(): ToggleSelfViewExpandedActionType {
  return {
    type: TOGGLE_SELF_VIEW_EXPANDED,
  };
}

function toggleScreenRecordingPermissionsDialog(
  open: boolean
): ToggleNeedsScreenRecordingPermissionsActionType {
  return {
    type: TOGGLE_NEEDS_SCREEN_RECORDING_PERMISSIONS,
    payload: open,
  };
}

function toggleSettings(open: boolean): ToggleSettingsActionType {
  return {
    type: TOGGLE_SETTINGS,
    payload: open,
  };
}

function changeCallView(mode: CallViewMode): ChangeCallViewActionType {
  return {
    type: CHANGE_CALL_VIEW,
    viewMode: mode,
  };
}

function switchToPresentationView(): SwitchToPresentationViewActionType {
  return {
    type: SWITCH_TO_PRESENTATION_VIEW,
  };
}

function switchFromPresentationView(): SwitchFromPresentationViewActionType {
  return {
    type: SWITCH_FROM_PRESENTATION_VIEW,
  };
}

type SubmitCallQualitySurveyOptionsType = ReadonlyDeep<{
  userSatisfied: boolean;
  callQualityIssues: ReadonlyArray<CallQualitySurvey.Issue>;
  additionalIssuesDescription: string;
  shareDebugLog: boolean;
  callSummary: CallSummary;
  callType: CallQualitySurvey.CallType;
}>;

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
type CQSSubmissionActionType =
  | CQSSubmissionStartedActionType
  | CQSSubmissionFailedActionType
  | ResetCQSSubmissionStateActionType
  | HideCallQualitySurveyActionType
  | ShowCallQualitySurveyActionType;

function showCallQualitySurvey(
  payload: CallQualitySurveyPropsType
): SyncStateThunk<
  ResetCQSSubmissionStateActionType | ShowCallQualitySurveyActionType
> {
  return dispatch => {
    dispatch({ type: RESET_CQS_SUBMISSION_STATE });
    dispatch({ type: SHOW_CALL_QUALITY_SURVEY, payload });

    const diagnosticData = JSON.stringify(payload.callSummary);
    window.IPC.updateCallDiagnosticData(diagnosticData);
  };
}

function submitCallQualitySurvey(
  options: SubmitCallQualitySurveyOptionsType
): AsyncStateThunk<CQSSubmissionActionType | ShowToastActionType> {
  return async (dispatch, getState) => {
    const {
      userSatisfied,
      callQualityIssues,
      additionalIssuesDescription,
      shareDebugLog,
      callSummary,
      callType,
    } = options;

    dispatch({ type: CQS_SUBMISSION_STARTED });

    try {
      let debugLogUrl: string | undefined;

      if (shareDebugLog) {
        debugLogUrl = await window.IPC.shareDebugLog();
      }

      const { qualityStats } = callSummary;
      const { audioStats, videoStats } = qualityStats;

      const callTelemetry: Uint8Array<ArrayBuffer> | null =
        callSummary.rawStats ?? null;

      const surveyRequest: CallQualitySurveyType = {
        userSatisfied,
        callQualityIssues: userSatisfied ? [] : Array.from(callQualityIssues),
        additionalIssuesDescription:
          !userSatisfied &&
          callQualityIssues.includes(CallQualitySurvey.Issue.OTHER)
            ? additionalIssuesDescription
            : null,
        debugLogUrl: debugLogUrl ?? null,
        startTimestamp: callSummary.startTime,
        endTimestamp: callSummary.endTime,
        callType,
        success: !isCallFailure(callSummary.callEndReasonText),
        callEndReason: callSummary.callEndReasonText,
        connectionRttMedian: qualityStats.rttMedianConnectionMillis ?? null,
        audioRttMedian: audioStats.rttMedianMillis ?? null,
        videoRttMedian: videoStats.rttMedianMillis ?? null,
        audioRecvJitterMedian: audioStats.jitterMedianRecvMillis ?? null,
        videoRecvJitterMedian: videoStats.jitterMedianRecvMillis ?? null,
        audioSendJitterMedian: audioStats.jitterMedianSendMillis ?? null,
        videoSendJitterMedian: videoStats.jitterMedianSendMillis ?? null,
        audioRecvPacketLossFraction: audioStats.packetLossFractionRecv ?? null,
        videoRecvPacketLossFraction: videoStats.packetLossFractionRecv ?? null,
        audioSendPacketLossFraction: audioStats.packetLossFractionSend ?? null,
        videoSendPacketLossFraction: videoStats.packetLossFractionSend ?? null,
        callTelemetry,
        callIdHash: callSummary.callIdHash ?? null,
      };

      await submitCallQualitySurveyToServer(surveyRequest);

      log.info('Call quality survey submitted successfully');
      dispatch({ type: RESET_CQS_SUBMISSION_STATE });
      dispatch({
        type: SHOW_TOAST,
        payload: { toastType: ToastType.CallQualitySurveySuccess },
      });
    } catch (error) {
      log.error(
        'Failed to submit call quality survey:',
        Errors.toLogFormat(error)
      );
      dispatch({
        type: CQS_SUBMISSION_FAILED,
        payload: {
          lastSubmissionData: options,
        },
      });
      const { failedAttempts } = getState().calling.callQualitySurveySubmission;
      const maxRetries = 3;
      dispatch({
        type: SHOW_TOAST,
        payload: {
          toastType: ToastType.CallQualitySurveyFailed,
          parameters: { canRetry: failedAttempts < maxRetries },
        },
      });
    } finally {
      dispatch(hideCallQualitySurvey());
    }
  };
}

function retryCallQualitySurvey(): SyncStateThunk<CQSSubmissionActionType> {
  return (dispatch, getState) => {
    const { state: submissionState } =
      getState().calling.callQualitySurveySubmission;

    if (submissionState.status !== 'failed') {
      log.warn('Cannot retry CQS submission: not in failed state');
      return;
    }

    void dispatch(submitCallQualitySurvey(submissionState.lastSubmissionData));
  };
}

export const actions = {
  acceptCall,
  approveUser,
  batchUserAction,
  blockClient,
  callStateChange,
  cancelCall,
  cancelIncomingGroupCallRing,
  cancelPresenting,
  changeCallView,
  changeIODevice,
  closeNeedPermissionScreen,
  createCallLink,
  declineCall,
  deleteCallLink,
  denyUser,
  directCallAudioLevelsChange,
  getPresentingSources,
  groupCallAudioLevelsChange,
  groupCallEnded,
  groupCallRaisedHandsChange,
  groupCallStateChange,
  hangUpActiveCall,
  handleCallLinkUpdate,
  handleCallLinkUpdateLocal,
  handleCallLinkDelete,
  joinedAdhocCall,
  leaveCurrentCallAndStartCallingLobby,
  maybePeekGroupCall,
  onObservedRemoteMute,
  onOutgoingVideoCallInConversation,
  onOutgoingAudioCallInConversation,
  openSystemPreferencesAction,
  peekNotConnectedGroupCall,
  receiveGroupCallReactions,
  receiveIncomingDirectCall,
  receiveIncomingGroupCall,
  refreshIODevices,
  remoteAudioChange,
  remoteSharingScreenChange,
  remoteVideoChange,
  removeClient,
  returnToActiveCall,
  sendGroupCallRaiseHand,
  sendGroupCallReaction,
  sendRemoteMute,
  selectPresentingSource,
  setGroupCallVideoRequest,
  setIsCallActive,
  setLocalAudio,
  setLocalVideo,
  setMutedBy,
  setOutgoingRing,
  setParticipantAudioMutedLocally,
  setParticipantAudioVolumeLocally,
  setRendererCanvas,
  setSuggestLowerHand,
  startCall,
  startCallLinkLobby,
  startCallLinkLobbyByRoomId,
  startCallingLobby,
  showCallQualitySurvey,
  submitCallQualitySurvey,
  retryCallQualitySurvey,
  switchToPresentationView,
  switchFromPresentationView,
  toggleParticipants,
  togglePip,
  toggleScreenRecordingPermissionsDialog,
  toggleSelfViewExpanded,
  toggleSettings,
  updateCallLinkName,
  updateCallLinkRestrictions,

  // Exported only for tests
  _setPresenting,
};

export const useCallingActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

export type ActionsType = ReadonlyDeep<typeof actions>;

// Reducer

export function getEmptyState(): CallingStateType {
  return {
    availableCameras: [],
    availableMicrophones: getEmptyAudioDeviceList(OS.isWindows()),
    availableSpeakers: getEmptyAudioDeviceList(OS.isWindows()),
    selectedCamera: null,
    selectedMicrophone: getDefaultAudioPreference(OS.isWindows()),
    selectedSpeaker: getDefaultAudioPreference(OS.isWindows()),

    callsByConversation: {},
    adhocCalls: {},
    activeCallState: undefined,
    callLinks: {},
    callQualitySurveySubmission: {
      failedAttempts: 0,
      state: { status: 'idle' },
    },
  };
}

function getNotConnectedGroupCall(
  conversationId: string,
  callMode: CallMode.Group | CallMode.Adhoc
): GroupCallStateType {
  return {
    callMode,
    conversationId,
    connectionState: GroupCallConnectionState.NotConnected,
    joinState: GroupCallJoinState.NotJoined,
    localDemuxId: undefined,
    remoteParticipants: [],
  };
}

function getGroupCall(
  conversationId: string,
  state: Readonly<CallingStateType>,
  callMode: CallMode
): undefined | GroupCallStateType {
  const call =
    callMode === CallMode.Adhoc
      ? getOwn(state.adhocCalls, conversationId)
      : getOwn(state.callsByConversation, conversationId);
  return isGroupOrAdhocCallState(call) ? call : undefined;
}

function removeConversationFromState(
  state: Readonly<CallingStateType>,
  conversationId: string
): CallingStateType {
  return {
    ...(conversationId === state.activeCallState?.conversationId
      ? omit(state, 'activeCallState')
      : state),
    callsByConversation: omit(state.callsByConversation, conversationId),
    adhocCalls: omit(state.adhocCalls, conversationId),
  };
}

function mergeCallWithGroupCallLookups({
  state,
  callMode,
  conversationId,
  call,
}: {
  state: Readonly<CallingStateType>;
  callMode: CallMode;
  conversationId: string;
  call: GroupCallStateType;
}): {
  callsByConversation: CallsByConversationType;
  adhocCalls: AdhocCallsType;
} {
  const { callsByConversation, adhocCalls } = state;
  const isAdhocCall = callMode === CallMode.Adhoc;

  return {
    callsByConversation: isAdhocCall
      ? callsByConversation
      : {
          ...callsByConversation,
          [conversationId]: call,
        },
    adhocCalls: isAdhocCall
      ? {
          ...adhocCalls,
          [conversationId]: call,
        }
      : adhocCalls,
  };
}

function abortCapturer(
  state: Readonly<CallingStateType>
): Readonly<CallingStateType> {
  const { capturerBaton } = state;
  if (capturerBaton == null) {
    return state;
  }

  // Cancel source selection if running
  const capturer = globalCapturers.get(capturerBaton);
  strictAssert(capturer != null, 'Capturer reference exists, but not capturer');
  capturer.abort();

  return {
    ...state,
    capturerBaton: undefined,
  };
}

export function reducer(
  state: Readonly<CallingStateType> = getEmptyState(),
  action: Readonly<CallingActionType>
): CallingStateType {
  const { callsByConversation, adhocCalls } = state;

  if (action.type === WAITING_FOR_CALLING_LOBBY) {
    const { conversationId } = action.payload;

    if (state.activeCallState) {
      log.warn(
        `${action.type}: Already have an active call!`,
        state.activeCallState
      );
      return state;
    }

    return {
      ...state,
      activeCallState: {
        state: 'Waiting',
        conversationId,
      },
    };
  }

  if (action.type === WAITING_FOR_CALL_LINK_LOBBY) {
    const { roomId } = action.payload;

    if (state.activeCallState) {
      log.warn(
        `${action.type}: Already have an active call!`,
        state.activeCallState
      );
      return state;
    }

    return {
      ...state,
      activeCallState: {
        state: 'Waiting',
        conversationId: roomId,
      },
    };
  }

  if (action.type === CALL_LOBBY_FAILED) {
    const { conversationId } = action.payload;

    const { activeCallState } = state;
    if (
      !activeCallState ||
      activeCallState.conversationId !== conversationId ||
      activeCallState.state !== 'Waiting'
    ) {
      log.warn(
        `${action.type}: Active call does not match target conversation`,
        activeCallState
      );
      return state;
    }

    return removeConversationFromState(state, conversationId);
  }

  if (
    action.type === START_CALLING_LOBBY ||
    action.type === START_CALL_LINK_LOBBY
  ) {
    const { callMode, conversationId } = action.payload;

    const { activeCallState } = state;
    if (
      !activeCallState ||
      activeCallState.conversationId !== conversationId ||
      activeCallState.state !== 'Waiting'
    ) {
      log.warn(
        `${action.type}: Active call does not match target conversation`,
        activeCallState
      );
      return state;
    }

    let call: DirectCallStateType | GroupCallStateType;
    let newAdhocCalls: AdhocCallsType;
    let outgoingRing: boolean;
    switch (callMode) {
      case CallMode.Direct:
        call = {
          callMode: CallMode.Direct,
          conversationId,
          isIncoming: false,
          isVideoCall: action.payload.hasLocalVideo,
          remoteAudioLevel: 0,
        };
        outgoingRing = true;
        newAdhocCalls = adhocCalls;
        break;
      case CallMode.Group:
      case CallMode.Adhoc: {
        const { connectionState, joinState, peekInfo, remoteParticipants } =
          action.payload;
        // We expect to be in this state briefly. The Calling service should update the
        //   call state shortly.
        const existingCall = getGroupCall(conversationId, state, callMode);
        const ringState = getGroupCallRingState(existingCall);
        call = {
          callMode,
          conversationId,
          connectionState,
          joinState,
          localDemuxId: undefined,
          peekInfo: peekInfo ||
            existingCall?.peekInfo || {
              acis: remoteParticipants.map(({ aci }) => aci),
              pendingAcis: [],
              maxDevices: Infinity,
              deviceCount: remoteParticipants.length,
            },
          remoteParticipants,
          callIdAwaitingPeek: existingCall?.callIdAwaitingPeek,
          ...ringState,
        };

        if (callMode === CallMode.Group) {
          outgoingRing =
            !ringState.ringId &&
            !call.peekInfo?.acis.length &&
            !call.remoteParticipants.length &&
            !action.payload.isConversationTooBigToRing;
          newAdhocCalls = adhocCalls;
        } else if (callMode === CallMode.Adhoc) {
          outgoingRing = false;
          newAdhocCalls = {
            ...adhocCalls,
            [conversationId]: call,
          };
        } else {
          throw missingCaseError(action.payload);
        }
        break;
      }
      default:
        throw missingCaseError(action.payload);
    }

    const { callLinks } = state;

    const newCallsByConversation =
      callMode === CallMode.Adhoc
        ? callsByConversation
        : {
            ...callsByConversation,
            [conversationId]: call,
          };

    return {
      ...state,
      callsByConversation: newCallsByConversation,
      adhocCalls: newAdhocCalls,
      callLinks:
        action.type === START_CALL_LINK_LOBBY
          ? {
              ...callLinks,
              [conversationId]: {
                ...action.payload.callLinkState,
                roomId:
                  callLinks[conversationId]?.roomId ??
                  action.payload.callLinkRoomId,
                rootKey:
                  callLinks[conversationId]?.rootKey ??
                  action.payload.callLinkRootKey,
                adminKey: callLinks[conversationId]?.adminKey ?? null,
                storageNeedsSync: false,
              },
            }
          : callLinks,
      activeCallState: {
        state: 'Active',
        callMode,
        conversationId,
        hasLocalAudio: action.payload.hasLocalAudio,
        hasLocalVideo: action.payload.hasLocalVideo,
        localAudioLevel: 0,
        viewMode: CallViewMode.Paginated,
        pip: false,
        selfViewExpanded: false,
        settingsDialogOpen: false,
        showParticipantsList: false,
        outgoingRing,
        joinedAt: null,
      },
    };
  }

  if (action.type === ACCEPT_CALL_PENDING) {
    const { conversationId } = action.payload;
    const call = getOwn(state.callsByConversation, conversationId);
    if (!call) {
      log.warn('Unable to accept a non-existent call');
      return state;
    }

    const { activeCallState } = state;
    if (!activeCallState || activeCallState.conversationId !== conversationId) {
      log.warn(`${action.type}: Active call didn't match:`, activeCallState);
    }

    return {
      ...state,
      activeCallState: {
        state: 'Active',
        callMode: call.callMode,
        conversationId,
        hasLocalAudio: true,
        hasLocalVideo: action.payload.asVideoCall,
        localAudioLevel: 0,
        viewMode: CallViewMode.Paginated,
        pip: false,
        selfViewExpanded: false,
        settingsDialogOpen: false,
        showParticipantsList: false,
        outgoingRing: false,
        joinedAt: null,
      },
    };
  }

  if (
    action.type === CANCEL_CALL ||
    action.type === HANG_UP ||
    action.type === CLOSE_NEED_PERMISSION_SCREEN
  ) {
    const updatedState = abortCapturer(state);
    const activeCall = getActiveCall(updatedState);
    if (!activeCall) {
      log.warn(`${action.type}: No active call to remove`);
      return updatedState;
    }

    switch (activeCall.callMode) {
      case CallMode.Direct:
        return removeConversationFromState(
          updatedState,
          activeCall.conversationId
        );
      case CallMode.Group:
      case CallMode.Adhoc:
        return omit(updatedState, 'activeCallState');
      default:
        throw missingCaseError(activeCall);
    }
  }

  if (action.type === CANCEL_INCOMING_GROUP_CALL_RING) {
    const { conversationId, ringId } = action.payload;

    const groupCall = getGroupCall(conversationId, state, CallMode.Group);
    if (!groupCall || groupCall.ringId !== ringId) {
      return state;
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: omit(groupCall, ['ringId', 'ringerAci']),
      },
    };
  }

  if (action.type === 'CONVERSATIONS_UPDATED') {
    const activeCall = getActiveCall(state);
    const { activeCallState } = state;

    if (
      activeCallState?.state === 'Waiting' ||
      !activeCallState?.outgoingRing ||
      !isGroupOrAdhocCallState(activeCall) ||
      activeCall.joinState !== GroupCallJoinState.NotJoined
    ) {
      return state;
    }

    const conversationForActiveCall = action.payload.data
      .slice()
      // reverse list since last update takes precedence
      .reverse()
      .find(conversation => conversation.id === activeCall?.conversationId);

    if (
      !conversationForActiveCall ||
      !isConversationTooBigToRing(conversationForActiveCall)
    ) {
      return state;
    }

    return {
      ...state,
      activeCallState: { ...activeCallState, outgoingRing: false },
    };
  }

  if (action.type === 'CONVERSATION_REMOVED') {
    return removeConversationFromState(state, action.payload.id);
  }

  if (action.type === DECLINE_DIRECT_CALL) {
    return removeConversationFromState(state, action.payload.conversationId);
  }

  if (action.type === INCOMING_DIRECT_CALL) {
    const { conversationId } = action.payload;

    const { activeCallState } = state;
    if (activeCallState && activeCallState.conversationId !== conversationId) {
      log.warn(
        `${action.type}: activeCallState didn't match conversation; overriding.`,
        activeCallState
      );
    }

    return {
      ...state,
      activeCallState: {
        state: 'Waiting',
        conversationId,
      },
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: {
          callMode: CallMode.Direct,
          conversationId,
          callState: CallState.Prering,
          isIncoming: true,
          isVideoCall: action.payload.isVideoCall,
          remoteAudioLevel: 0,
        },
      },
    };
  }

  if (action.type === INCOMING_GROUP_CALL) {
    const { conversationId, ringId, ringerAci } = action.payload;

    let groupCall: GroupCallStateType;
    const existingGroupCall = getGroupCall(
      conversationId,
      state,
      CallMode.Group
    );
    if (existingGroupCall) {
      if (existingGroupCall.ringerAci) {
        log.info('Group call was already ringing');
        return state;
      }
      if (existingGroupCall.joinState !== GroupCallJoinState.NotJoined) {
        log.info("Got a ring for a call we're already in");
        return state;
      }

      groupCall = {
        ...existingGroupCall,
        ringId,
        ringerAci,
      };
    } else {
      groupCall = {
        ...getNotConnectedGroupCall(conversationId, CallMode.Group),
        ringId,
        ringerAci,
      };
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: groupCall,
      },
    };
  }

  if (action.type === CALL_STATE_CHANGE_FULFILLED) {
    const call = getOwn(
      state.callsByConversation,
      action.payload.conversationId
    );

    if (
      call?.callMode === CallMode.Direct &&
      call?.callState !== action.payload.callState
    ) {
      drop(
        calling.notifyScreenShareStatus({
          callMode: CallMode.Direct,
          callState: action.payload.callState,
          isPresenting:
            state.activeCallState?.state === 'Active' &&
            state.activeCallState?.presentingSource != null,
          conversationId: state.activeCallState?.conversationId,
        })
      );
    }

    // We want to keep the state around for ended calls if they resulted in a message
    //   request so we can show the "needs permission" screen.
    if (
      action.payload.callState === CallState.Ended &&
      action.payload.callEndedReason !==
        CallEndedReason.RemoteHangupNeedPermission
    ) {
      return removeConversationFromState(state, action.payload.conversationId);
    }

    if (call?.callMode !== CallMode.Direct) {
      log.warn('Cannot update state for a non-direct call');
      return state;
    }

    let activeCallState: undefined | ActiveCallStateType | WaitingCallStateType;
    if (
      state.activeCallState?.conversationId === action.payload.conversationId &&
      state.activeCallState.state === 'Active'
    ) {
      activeCallState = {
        ...state.activeCallState,
        joinedAt: action.payload.acceptedTime ?? null,
      };
    } else {
      ({ activeCallState } = state);
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [action.payload.conversationId]: {
          ...call,
          callState: action.payload.callState,
          callEndedReason: action.payload.callEndedReason,
        },
      },
      activeCallState,
    };
  }

  if (action.type === GROUP_CALL_AUDIO_LEVELS_CHANGE) {
    const { callMode, conversationId, remoteDeviceStates } = action.payload;
    const { activeCallState } = state;

    if (
      activeCallState &&
      (activeCallState.state === 'Waiting' ||
        activeCallState.conversationId !== conversationId)
    ) {
      log.warn(
        `${action.type}: Cannot update levels; activeCall doesn't match conversation`,
        activeCallState
      );
      return state;
    }

    // The PiP check is an optimization. We don't need to update audio levels if the user
    //   cannot see them.
    const existingCall = getGroupCall(conversationId, state, callMode);
    if (
      !activeCallState ||
      activeCallState.pip ||
      !existingCall ||
      (existingCall.callMode !== CallMode.Adhoc &&
        existingCall.callMode !== CallMode.Group)
    ) {
      return state;
    }

    const localAudioLevel = truncateAudioLevel(action.payload.localAudioLevel);

    const remoteAudioLevels = new Map<number, number>();
    remoteDeviceStates.forEach(({ audioLevel, demuxId }) => {
      // We expect `audioLevel` to be a number but have this check just in case.
      if (typeof audioLevel !== 'number') {
        return;
      }

      const graded = truncateAudioLevel(audioLevel);
      if (graded > 0) {
        remoteAudioLevels.set(demuxId, graded);
      }
    });

    // This action is dispatched frequently. This equality check helps avoid re-renders.
    const oldLocalAudioLevel = activeCallState.localAudioLevel;
    const oldRemoteAudioLevels = existingCall.remoteAudioLevels;
    if (
      oldLocalAudioLevel === localAudioLevel &&
      oldRemoteAudioLevels &&
      mapUtil.isEqual(oldRemoteAudioLevels, remoteAudioLevels)
    ) {
      return state;
    }

    return {
      ...state,
      activeCallState: { ...activeCallState, localAudioLevel },
      ...mergeCallWithGroupCallLookups({
        state,
        callMode: existingCall.callMode,
        conversationId,
        call: { ...existingCall, remoteAudioLevels },
      }),
    };
  }

  if (action.type === DIRECT_CALL_AUDIO_LEVELS_CHANGE) {
    const { conversationId } = action.payload;
    const { activeCallState } = state;
    const existingCall = getOwn(state.callsByConversation, conversationId);

    if (
      activeCallState &&
      (activeCallState.state === 'Waiting' ||
        activeCallState.conversationId !== conversationId)
    ) {
      log.warn(
        `${action.type}: Cannot update levels; activeCall doesn't match conversation`,
        activeCallState
      );
      return state;
    }

    // The PiP check is an optimization. We don't need to update audio levels if the user
    //   cannot see them.
    if (
      !activeCallState ||
      activeCallState.pip ||
      !existingCall ||
      existingCall.callMode !== CallMode.Direct
    ) {
      return state;
    }

    const localAudioLevel = truncateAudioLevel(action.payload.localAudioLevel);
    const remoteAudioLevel = truncateAudioLevel(
      action.payload.remoteAudioLevel
    );

    return {
      ...state,
      activeCallState: { ...activeCallState, localAudioLevel },
      callsByConversation: {
        ...state.callsByConversation,
        [conversationId]: { ...existingCall, remoteAudioLevel },
      },
    };
  }

  if (action.type === GROUP_CALL_STATE_CHANGE) {
    const {
      callMode,
      connectionState,
      conversationId,
      hasLocalAudio,
      hasLocalVideo,
      localDemuxId,
      joinState,
      ourAci,
      peekInfo,
      remoteParticipants,
    } = action.payload;

    const existingCall = getGroupCall(conversationId, state, callMode);
    const existingRingState = getGroupCallRingState(existingCall);

    // Generare a better log line that would help piece together ACIs and
    // demuxIds.
    const currentlyInCall = new Map(
      existingCall?.remoteParticipants.map(({ demuxId, aci }) => [
        demuxId,
        aci,
      ]) ?? []
    );
    const nextInCall = new Map(
      remoteParticipants.map(({ demuxId, aci }) => [demuxId, aci]) ?? []
    );

    const membersLeft = new Array<`${AciString}:${number}`>();
    for (const [demuxId, aci] of currentlyInCall) {
      if (!nextInCall.has(demuxId)) {
        membersLeft.push(`${aci}:${demuxId}`);
      }
    }

    const membersJoined = new Array<`${AciString}:${number}`>();
    for (const [demuxId, aci] of nextInCall) {
      if (!currentlyInCall.has(demuxId)) {
        membersJoined.push(`${aci}:${demuxId}`);
      }
    }

    let callLinkLog = '';
    if (callMode === CallMode.Adhoc) {
      const currentPendingAcis = new Set(
        existingCall?.peekInfo?.pendingAcis ?? []
      );
      const nextPendingAcis = new Set(peekInfo?.pendingAcis ?? []);
      const pendingAcisLeft = new Array<AciString>();
      const pendingAcisJoined = new Array<AciString>();
      for (const aci of currentPendingAcis) {
        if (!nextPendingAcis.has(aci)) {
          pendingAcisLeft.push(aci);
        }
      }
      for (const aci of nextPendingAcis) {
        if (!currentPendingAcis.has(aci)) {
          pendingAcisJoined.push(aci);
        }
      }
      callLinkLog =
        `joinPending={${pendingAcisJoined.join(', ')}} ` +
        `leftPending={${pendingAcisLeft.join(', ')}}`;
    }

    log.info(
      'groupCallStateChange:',
      conversationId,
      GroupCallConnectionState[connectionState],
      GroupCallJoinState[joinState],
      `joined={${membersJoined.join(', ')}}`,
      `left={${membersLeft.join(', ')}}`,
      callLinkLog
    );

    const newPeekInfo = peekInfo ||
      existingCall?.peekInfo || {
        acis: remoteParticipants.map(({ aci }) => aci),
        pendingAcis: [],
        maxDevices: Infinity,
        deviceCount: remoteParticipants.length,
      };

    let newActiveCallState:
      | undefined
      | ActiveCallStateType
      | WaitingCallStateType;
    if (
      state.activeCallState?.state === 'Active' &&
      state.activeCallState?.conversationId === conversationId
    ) {
      if (connectionState === GroupCallConnectionState.NotConnected) {
        newActiveCallState = undefined;
      } else {
        const joinedAt =
          state.activeCallState.joinedAt ??
          (connectionState === GroupCallConnectionState.Connected
            ? new Date().getTime()
            : null);

        newActiveCallState = {
          ...state.activeCallState,
          hasLocalAudio,
          hasLocalVideo,
          joinedAt,
        };
      }

      // The first time we detect call participants in the lobby, check participant count
      // and mute ourselves if over the threshold.
      if (
        joinState === GroupCallJoinState.NotJoined &&
        !isAnybodyInGroupCall(existingCall?.peekInfo) &&
        newPeekInfo.deviceCount >= MAX_CALL_PARTICIPANTS_FOR_DEFAULT_MUTE &&
        newActiveCallState?.hasLocalAudio
      ) {
        newActiveCallState.hasLocalAudio = false;
      }
    } else {
      newActiveCallState = state.activeCallState;
    }

    if (
      newActiveCallState &&
      newActiveCallState.state === 'Active' &&
      newActiveCallState.outgoingRing &&
      newActiveCallState.conversationId === conversationId &&
      isAnybodyElseInGroupCall(newPeekInfo, ourAci)
    ) {
      newActiveCallState = {
        ...newActiveCallState,
        outgoingRing: false,
      };
    }

    let newRingState: GroupCallRingStateType;
    if (joinState === GroupCallJoinState.NotJoined) {
      newRingState = existingRingState;
    } else {
      newRingState = {};
    }

    const call = {
      callMode,
      conversationId,
      connectionState,
      joinState,
      localDemuxId,
      peekInfo: newPeekInfo,
      remoteParticipants,
      raisedHands: existingCall?.raisedHands ?? [],
      callIdAwaitingPeek: existingCall?.callIdAwaitingPeek,
      ...newRingState,
    };

    if (existingCall?.connectionState !== connectionState) {
      drop(
        calling.notifyScreenShareStatus({
          callMode,
          connectionState,
          isPresenting:
            state.activeCallState?.state === 'Active' &&
            state.activeCallState?.presentingSource != null,
          conversationId: state.activeCallState?.conversationId,
        })
      );
    }

    return {
      ...state,
      ...mergeCallWithGroupCallLookups({
        state,
        callMode,
        conversationId,
        call,
      }),
      activeCallState: newActiveCallState,
    };
  }

  if (action.type === GROUP_CALL_DISCOVERED) {
    const { conversationId, callId } = action.payload;
    const existingCall = getGroupCall(conversationId, state, CallMode.Group);
    if (existingCall?.callIdAwaitingPeek === callId) {
      return state;
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: existingCall
          ? { ...existingCall, callIdAwaitingPeek: callId }
          : {
              ...getNotConnectedGroupCall(conversationId, CallMode.Group),
              callIdAwaitingPeek: callId,
            },
      },
    };
  }

  if (action.type === GROUP_CALL_PEEKS_SETTLED) {
    const { conversationId } = action.payload;
    const existingCall = getGroupCall(conversationId, state, CallMode.Group);
    if (existingCall?.callIdAwaitingPeek == null) {
      return state;
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: { ...existingCall, callIdAwaitingPeek: undefined },
      },
    };
  }

  if (action.type === GROUP_CALL_PEEK_FULFILLED) {
    const { callMode, conversationId, peekInfo } = action.payload;
    if (!isGroupOrAdhocCallMode(callMode)) {
      return state;
    }

    const existingCall: GroupCallStateType =
      getGroupCall(conversationId, state, callMode) ||
      getNotConnectedGroupCall(conversationId, callMode);

    // This action should only update non-connected group calls. It's not necessarily a
    //   mistake if this action is dispatched "over" a connected call. Here's a valid
    //   sequence of events:
    //
    // 1. We ask RingRTC to peek, kicking off an asynchronous operation.
    // 2. The associated group call is joined.
    // 3. The peek promise from step 1 resolves.
    if (
      existingCall.connectionState !== GroupCallConnectionState.NotConnected
    ) {
      return state;
    }

    return {
      ...state,
      ...mergeCallWithGroupCallLookups({
        state,
        callMode: existingCall.callMode,
        conversationId,
        call: { ...existingCall, peekInfo },
      }),
    };
  }

  if (action.type === SET_CAPTURER_BATON) {
    return {
      ...abortCapturer(state),
      capturerBaton: action.payload,
    };
  }

  if (
    action.type === SEND_GROUP_CALL_REACTION ||
    action.type === GROUP_CALL_REACTIONS_RECEIVED
  ) {
    const { callMode, conversationId, timestamp } = action.payload;
    if (
      state.activeCallState?.state === 'Waiting' ||
      state.activeCallState?.conversationId !== conversationId
    ) {
      return state;
    }

    let recentReactions: Array<ActiveCallReaction> = [];
    if (action.type === GROUP_CALL_REACTIONS_RECEIVED) {
      recentReactions = action.payload.reactions.map(({ demuxId, value }) => {
        return { timestamp, demuxId, value };
      });
    } else {
      // When sending reactions, ringrtc doesn't automatically receive back a copy of
      // the reaction you just sent. We handle it here and add a local copy to state.
      const existingGroupCall = getGroupCall(conversationId, state, callMode);
      if (!existingGroupCall) {
        log.warn(
          'Unable to update group call reactions after send reaction because existing group call is missing.'
        );
        return state;
      }

      // This should never happen -- localDemuxId is set when a call enters the
      // Joining state, and Reactions are only usable from the CallScreen which is
      // shown when the call is in the Joined state (after Joining).
      if (!existingGroupCall.localDemuxId) {
        log.warn(
          'Unable to update group call reactions after send reaction because localDemuxId is missing.'
        );
        return state;
      }

      recentReactions = [
        {
          timestamp,
          demuxId: existingGroupCall.localDemuxId,
          value: action.payload.value,
        },
      ];
    }

    return {
      ...state,
      activeCallState: {
        ...state.activeCallState,
        reactions: [
          ...(state.activeCallState.reactions ?? []),
          ...recentReactions,
        ].slice(-MAX_CALLING_REACTIONS),
      },
    };
  }

  if (action.type === GROUP_CALL_REACTIONS_EXPIRED) {
    const { conversationId, timestamp: receivedAt } = action.payload;
    if (
      state.activeCallState?.state === 'Waiting' ||
      state.activeCallState?.conversationId !== conversationId ||
      !state.activeCallState?.reactions
    ) {
      return state;
    }

    const expireAt = receivedAt + CALLING_REACTIONS_LIFETIME;

    return {
      ...state,
      activeCallState: {
        ...state.activeCallState,
        reactions: state.activeCallState.reactions.filter(({ timestamp }) => {
          return timestamp > expireAt;
        }),
      },
    };
  }

  if (action.type === GROUP_CALL_RAISED_HANDS_CHANGE) {
    const { callMode, conversationId, raisedHands } = action.payload;

    const { activeCallState } = state;
    const existingCall = getGroupCall(conversationId, state, callMode);

    if (
      state.activeCallState?.conversationId !== conversationId ||
      !activeCallState ||
      !existingCall
    ) {
      return state;
    }

    return {
      ...state,
      ...mergeCallWithGroupCallLookups({
        state,
        callMode: existingCall.callMode,
        conversationId,
        call: { ...existingCall, raisedHands: [...raisedHands] },
      }),
    };
  }

  if (action.type === REMOTE_SHARING_SCREEN_CHANGE) {
    const { conversationId, isSharingScreen } = action.payload;
    const call = getOwn(state.callsByConversation, conversationId);
    if (call?.callMode !== CallMode.Direct) {
      log.warn('Cannot update remote video for a non-direct call');
      return state;
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: {
          ...call,
          isSharingScreen,
        },
      },
    };
  }

  if (action.type === REMOTE_VIDEO_CHANGE) {
    const { conversationId, hasVideo } = action.payload;
    const call = getOwn(state.callsByConversation, conversationId);
    if (call?.callMode !== CallMode.Direct) {
      log.warn('Cannot update remote video for a non-direct call');
      return state;
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: {
          ...call,
          hasRemoteVideo: hasVideo,
        },
      },
    };
  }
  if (action.type === REMOTE_AUDIO_CHANGE) {
    const { conversationId, hasAudio } = action.payload;
    const call = getOwn(state.callsByConversation, conversationId);
    if (call?.callMode !== CallMode.Direct) {
      log.warn('Cannot update remote audio for a non-direct call');
      return state;
    }

    return {
      ...state,
      callsByConversation: {
        ...callsByConversation,
        [conversationId]: {
          ...call,
          hasRemoteAudio: hasAudio,
        },
      },
    };
  }

  if (action.type === RETURN_TO_ACTIVE_CALL) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot return to active call if there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        pip: false,
      },
    };
  }

  if (action.type === SET_LOCAL_AUDIO_FULFILLED) {
    if (state.activeCallState?.state !== 'Active') {
      log.warn('Cannot set local audio with no active call');
      return state;
    }

    const newMutedBy = action.payload?.enabled
      ? undefined
      : state.activeCallState.mutedBy;

    return {
      ...state,
      activeCallState: {
        ...state.activeCallState,
        hasLocalAudio: Boolean(action.payload?.enabled),
        mutedBy: newMutedBy,
      },
    };
  }

  if (action.type === SET_LOCAL_VIDEO_FULFILLED) {
    if (state.activeCallState?.state !== 'Active') {
      log.warn('Cannot set local video with no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...state.activeCallState,
        hasLocalVideo: action.payload.enabled,
      },
    };
  }

  if (action.type === SET_MUTED_BY) {
    const { mutedBy } = action.payload;
    const { activeCallState } = state;

    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot set muted by with no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        mutedBy,
      },
    };
  }

  if (action.type === OBSERVED_REMOTE_MUTE) {
    const { source, target } = action.payload;
    const { activeCallState } = state;

    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot observe muted by with no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        observedRemoteMute: {
          source,
          target,
        },
      },
    };
  }

  if (action.type === SET_PARTICIPANT_AUDIO_MUTED_LOCALLY) {
    const { aci, muted } = action.payload;
    const { activeCallState } = state;

    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot mute a participant locally with no active call');
      return state;
    }

    const otherMutedAcis = (activeCallState.locallyMutedAcis ?? []).filter(
      mutedAci => mutedAci !== aci
    );

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        locallyMutedAcis: muted ? [...otherMutedAcis, aci] : otherMutedAcis,
      },
    };
  }

  if (action.type === SET_PARTICIPANT_AUDIO_VOLUME_LOCALLY) {
    const { aci, volume } = action.payload;
    const { activeCallState } = state;

    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot change a participant volume with no active call');
      return state;
    }

    const otherVolumes = omit(activeCallState.localAudioVolumes ?? {}, aci);

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        localAudioVolumes:
          volume === 1 ? otherVolumes : { ...otherVolumes, [aci]: volume },
      },
    };
  }

  if (action.type === CHANGE_IO_DEVICE_FULFILLED) {
    const { selectedDevice } = action.payload;
    const nextState = Object.create(null);

    if (action.payload.type === CallingDeviceType.CAMERA) {
      nextState.selectedCamera = selectedDevice;
    } else if (action.payload.type === CallingDeviceType.MICROPHONE) {
      nextState.selectedMicrophone = selectedDevice;
    } else if (action.payload.type === CallingDeviceType.SPEAKER) {
      nextState.selectedSpeaker = selectedDevice;
    }

    return {
      ...state,
      ...nextState,
    };
  }

  if (action.type === REFRESH_IO_DEVICES) {
    const {
      availableMicrophones,
      selectedMicrophone,
      availableSpeakers,
      selectedSpeaker,
      availableCameras,
      selectedCamera,
    } = action.payload;

    return {
      ...state,
      availableMicrophones,
      selectedMicrophone,
      availableSpeakers,
      selectedSpeaker,
      availableCameras,
      selectedCamera,
    };
  }

  if (action.type === TOGGLE_SETTINGS) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot toggle settings when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        settingsDialogOpen: action.payload,
      },
    };
  }

  if (action.type === TOGGLE_PARTICIPANTS) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot toggle participants list when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        showParticipantsList: !activeCallState.showParticipantsList,
      },
    };
  }

  if (action.type === TOGGLE_PIP) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot toggle PiP when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        pip: !activeCallState.pip,
      },
    };
  }
  if (action.type === TOGGLE_SELF_VIEW_EXPANDED) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot toggle PiP when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        selfViewExpanded: !activeCallState.selfViewExpanded,
      },
    };
  }

  if (action.type === SET_PRESENTING) {
    const { activeCallState } = state;

    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot toggle presenting when there is no active call');
      return state;
    }

    return {
      ...(action.payload == null ? abortCapturer(state) : state),
      activeCallState: {
        ...activeCallState,
        presentingSource: action.payload,
        presentingSourcesAvailable: undefined,
      },
    };
  }

  if (action.type === SET_PRESENTING_SOURCES) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot set presenting sources when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        presentingSourcesAvailable: action.payload.presentableSources,
      },
    };
  }

  if (action.type === SELECT_PRESENTING_SOURCE) {
    const { activeCallState, capturerBaton } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot set presenting sources when there is no active call');
      return state;
    }

    const { presentingSourcesAvailable } = activeCallState;
    if (!capturerBaton || !presentingSourcesAvailable) {
      log.warn(
        'Cannot set presenting sources when there is no presenting modal'
      );
      return state;
    }

    const capturer = globalCapturers.get(capturerBaton);
    if (!capturer) {
      log.warn('Cannot toggle presenting when there is no capturer');
      return state;
    }
    capturer.selectSource(action.payload);

    return {
      ...state,
      capturerBaton: undefined,
      activeCallState: {
        ...activeCallState,
        presentingSource: presentingSourcesAvailable.find(
          source => source.id === action.payload
        ),
        presentingSourcesAvailable: undefined,
      },
    };
  }

  if (action.type === SET_OUTGOING_RING) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot set outgoing ring when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        outgoingRing: action.payload,
      },
    };
  }

  if (action.type === TOGGLE_NEEDS_SCREEN_RECORDING_PERMISSIONS) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot set presenting sources when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        showNeedsScreenRecordingPermissionsWarning: action.payload,
      },
    };
  }

  if (action.type === CHANGE_CALL_VIEW) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot change call view when there is no active call');
      return state;
    }

    if (activeCallState.viewMode === action.viewMode) {
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        viewMode: action.viewMode,
        viewModeBeforePresentation:
          action.viewMode === CallViewMode.Presentation
            ? activeCallState.viewMode
            : undefined,
      },
    };
  }

  if (action.type === SWITCH_TO_PRESENTATION_VIEW) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot switch to speaker view when there is no active call');
      return state;
    }

    if (activeCallState.viewMode === CallViewMode.Presentation) {
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        viewMode: CallViewMode.Presentation,
        viewModeBeforePresentation: activeCallState.viewMode,
      },
    };
  }

  if (action.type === SWITCH_FROM_PRESENTATION_VIEW) {
    const { activeCallState } = state;
    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot switch to speaker view when there is no active call');
      return state;
    }

    if (activeCallState.viewMode !== CallViewMode.Presentation) {
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        viewMode:
          activeCallState.viewModeBeforePresentation ?? CallViewMode.Paginated,
      },
    };
  }

  if (action.type === HANDLE_CALL_LINK_UPDATE) {
    const { callLinks } = state;
    const { callLink } = action.payload;
    const { roomId } = callLink;

    return {
      ...state,
      callLinks: {
        ...callLinks,
        [roomId]: callLink,
      },
    };
  }

  if (action.type === HANDLE_CALL_LINK_DELETE) {
    const { roomId } = action.payload;

    return {
      ...state,
      callLinks: omit(state.callLinks, roomId),
    };
  }

  if (action.type === SUGGEST_LOWER_HAND) {
    const { suggestLowerHand } = action.payload;
    const { activeCallState } = state;

    if (activeCallState?.state !== 'Active') {
      log.warn('Cannot suggest lower hand when there is no active call');
      return state;
    }

    return {
      ...state,
      activeCallState: {
        ...activeCallState,
        suggestLowerHand,
      },
    };
  }

  if (action.type === RESET_CQS_SUBMISSION_STATE) {
    return {
      ...state,
      callQualitySurveySubmission: {
        failedAttempts: 0,
        state: { status: 'idle' },
      },
    };
  }

  if (action.type === CQS_SUBMISSION_STARTED) {
    return {
      ...state,
      callQualitySurveySubmission: {
        failedAttempts: state.callQualitySurveySubmission.failedAttempts,
        state: { status: 'loading' },
      },
    };
  }

  if (action.type === CQS_SUBMISSION_FAILED) {
    return {
      ...state,
      callQualitySurveySubmission: {
        failedAttempts: state.callQualitySurveySubmission.failedAttempts + 1,
        state: {
          status: 'failed',
          lastSubmissionData: action.payload.lastSubmissionData,
        },
      },
    };
  }

  return state;
}
