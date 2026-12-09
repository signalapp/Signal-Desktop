// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Call, PeekInfo, LocalDeviceState } from '@signalapp/ringrtc';
import {
  CallState,
  ConnectionState,
  JoinState,
  callIdFromEra,
  callIdFromRingId,
  RingUpdate,
} from '@signalapp/ringrtc';
import { ContentHint } from '@signalapp/libsignal-client';
import lodash from 'lodash';
import { strictAssert } from './assert.std.ts';
import { DataReader, DataWriter } from '../sql/Client.dom.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { bytesToUuid, uuidToBytes } from './uuidToBytes.std.ts';
import { missingCaseError } from './missingCaseError.std.ts';
import { generateMessageId } from './generateMessageId.node.ts';
import { CallEndedReason, GroupCallJoinState } from '../types/Calling.std.ts';
import {
  CallMode,
  DirectCallStatus,
  GroupCallStatus,
  callEventNormalizeSchema,
  CallType,
  CallDirection,
  callEventDetailsSchema,
  LocalCallEvent,
  RemoteCallEvent,
  callHistoryDetailsSchema,
  callDetailsSchema,
  AdhocCallStatus,
  CallStatusValue,
  callLogEventNormalizeSchema,
  ClearCallHistoryResult,
} from '../types/CallDisposition.std.ts';
import type { AciString } from '../types/ServiceId.std.ts';
import { isAciString } from './isAciString.std.ts';
import { isMe } from './whatTypeOfConversation.dom.ts';
import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import { incrementMessageCounter } from './incrementMessageCounter.dom.ts';
import { ReadStatus } from '../messages/MessageReadStatus.std.ts';
import { SeenStatus, maxSeenStatus } from '../MessageSeenStatus.std.ts';
import { canConversationBeUnarchived } from './canConversationBeUnarchived.dom.ts';
import type { ConversationAttributesType } from '../model-types.std.ts';
import { singleProtoJobQueue } from '../jobs/singleProtoJobQueue.preload.ts';
import { MessageSender } from '../textsecure/SendMessage.preload.ts';
import * as Bytes from '../Bytes.std.ts';
import type {
  CallDetails,
  CallEvent,
  CallEventDetails,
  CallHistoryDetails,
  CallLogEventDetails,
  CallLogEventTarget,
  CallStatus,
  GroupCallMeta,
} from '../types/CallDisposition.std.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import type { ConversationModel } from '../models/conversations.preload.ts';
import { drop } from './drop.std.ts';
import { sendCallLinkUpdateSync } from './sendCallLinkUpdateSync.preload.ts';
import { runStorageServiceUploadJob } from '../services/storage.preload.ts';
import { parseLoose, parseStrict } from './schemas.std.ts';
import { calling } from '../services/calling.preload.ts';
import { cleanupMessages } from './cleanup.preload.ts';
import { MessageModel } from '../models/messages.dom.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import { update as updateExpiringMessagesService } from '../services/expiringMessagesDeletion.preload.ts';
import type { DurationInSeconds } from './durations/duration-in-seconds.std.ts';
import { isFeaturedEnabledNoRedux } from './isFeatureEnabled.dom.ts';
import type { GetUnreadCallMessagesAndMarkReadResult } from '../sql/Interface.std.ts';
import { callLinkCleanupService } from '../services/expiring/callLinkCleanupService.dom.ts';

const { isEqual } = lodash;

const log = createLogger('callDisposition');

// utils
// -----

// call link roomIds are automatically redacted via redactCallLinkRoomIds()
export function peerIdToLog(peerId: string, mode: CallMode): string {
  return mode === CallMode.Group ? `groupv2(${peerId})` : peerId;
}

function formatCallEvent(callEvent: CallEventDetails): string {
  const {
    callId,
    peerId,
    direction,
    event,
    eventSource,
    type,
    mode,
    ringerId,
    startedById,
    timestamp,
  } = callEvent;
  const peerIdLog = peerIdToLog(peerId, mode);
  return `CallEvent (${callId}, ${peerIdLog}, ${mode}, ${event}, ${direction}, ${type}, ${mode}, ${timestamp}, ${ringerId}, ${startedById}, ${eventSource})`;
}

function formatCallHistory(callHistory: CallHistoryDetails): string {
  const {
    callId,
    peerId,
    direction,
    status,
    type,
    mode,
    timestamp,
    ringerId,
    startedById,
  } = callHistory;
  const peerIdLog = peerIdToLog(peerId, mode);
  return `CallHistory (${callId}, ${peerIdLog}, ${mode}, ${status}, ${direction}, ${type}, ${mode}, ${timestamp}, ${ringerId}, ${startedById})`;
}

export function formatPeekInfo(peekInfo: PeekInfo): string {
  const { eraId, deviceCount, creator } = peekInfo;
  const callId = eraId != null ? getCallIdFromEra(eraId) : null;
  let creatorAci: AciString | null = null;
  if (creator != null) {
    const creatorBytes: Uint8Array<ArrayBuffer> = creator;
    creatorAci = getCreatorAci(creatorBytes);
  }
  return `PeekInfo (${eraId}, ${callId}, ${creatorAci}, ${deviceCount})`;
}

export function formatLocalDeviceState(
  localDeviceState: LocalDeviceState
): string {
  const connectionState = ConnectionState[localDeviceState.connectionState];
  const joinState = JoinState[localDeviceState.joinState];
  return `LocalDeviceState (${connectionState}, ${joinState})`;
}

export function getCallIdFromRing(ringId: bigint): string {
  return callIdFromRingId(ringId).toString();
}

export function getCallIdFromEra(eraId: string): string {
  return callIdFromEra(eraId).toString();
}

function getCreatorAci(creator: Uint8Array<ArrayBuffer>): AciString {
  const aci = bytesToUuid(creator);
  strictAssert(aci != null, 'creator uuid buffer was not a valid uuid');
  strictAssert(isAciString(aci), 'creator uuid buffer was not a valid aci');
  return aci;
}

export function getGroupCallMeta(
  peekInfo: PeekInfo | null
): GroupCallMeta | null {
  if (peekInfo?.eraId == null || peekInfo?.creator == null) {
    return null;
  }
  const callId = getCallIdFromEra(peekInfo.eraId);
  const creatorBytes: Uint8Array<ArrayBuffer> = peekInfo.creator;
  const ringerId = bytesToUuid(creatorBytes);
  strictAssert(ringerId != null, 'peekInfo.creator was invalid uuid');
  strictAssert(isAciString(ringerId), 'peekInfo.creator was invalid aci');
  return { callId, ringerId };
}

export function getPeerIdFromConversation(
  conversation: ConversationAttributesType | ConversationType
): AciString | string {
  if (conversation.type === 'direct' || conversation.type === 'private') {
    strictAssert(
      isAciString(conversation.serviceId),
      'ACI must exist for direct chat'
    );
    return conversation.serviceId;
  }
  strictAssert(
    conversation.groupId != null,
    'groupId must exist for group chat'
  );
  return conversation.groupId;
}

export function convertJoinState(joinState: JoinState): GroupCallJoinState {
  if (joinState === JoinState.Joined) {
    return GroupCallJoinState.Joined;
  }
  if (joinState === JoinState.Joining) {
    return GroupCallJoinState.Joining;
  }
  if (joinState === JoinState.NotJoined) {
    return GroupCallJoinState.NotJoined;
  }
  if (joinState === JoinState.Pending) {
    return GroupCallJoinState.Pending;
  }
  throw missingCaseError(joinState);
}

// Call Events <-> Protos
// ----------------------

export function getCallEventForProto(
  callEventProto: Proto.SyncMessage.CallEvent.Params,
  eventSource: string,
  eventTimestamp: number
): CallEventDetails {
  const callEvent = parseLoose(callEventNormalizeSchema, callEventProto);
  const { callId, conversationId: peerId, timestamp } = callEvent;

  let type: CallType;
  if (callEvent.type === Proto.SyncMessage.CallEvent.Type.GROUP_CALL) {
    type = CallType.Group;
  } else if (callEvent.type === Proto.SyncMessage.CallEvent.Type.AUDIO_CALL) {
    type = CallType.Audio;
  } else if (callEvent.type === Proto.SyncMessage.CallEvent.Type.VIDEO_CALL) {
    type = CallType.Video;
  } else if (callEvent.type === Proto.SyncMessage.CallEvent.Type.AD_HOC_CALL) {
    type = CallType.Adhoc;
  } else {
    throw new TypeError(`Unknown call type ${callEvent.type}`);
  }

  let mode: CallMode;
  if (type === CallType.Group) {
    mode = CallMode.Group;
  } else if (type === CallType.Adhoc) {
    mode = CallMode.Adhoc;
  } else {
    mode = CallMode.Direct;
  }

  let direction: CallDirection;
  if (
    callEventProto.direction === Proto.SyncMessage.CallEvent.Direction.INCOMING
  ) {
    direction = CallDirection.Incoming;
  } else if (
    callEventProto.direction === Proto.SyncMessage.CallEvent.Direction.OUTGOING
  ) {
    direction = CallDirection.Outgoing;
  } else {
    throw new TypeError(`Unknown call direction ${callEvent.direction}`);
  }

  let event: RemoteCallEvent;
  if (callEvent.event === Proto.SyncMessage.CallEvent.Event.ACCEPTED) {
    event = RemoteCallEvent.Accepted;
  } else if (
    callEvent.event === Proto.SyncMessage.CallEvent.Event.NOT_ACCEPTED
  ) {
    event = RemoteCallEvent.NotAccepted;
  } else if (callEvent.event === Proto.SyncMessage.CallEvent.Event.DELETE) {
    event = RemoteCallEvent.Delete;
  } else if (callEvent.event === Proto.SyncMessage.CallEvent.Event.OBSERVED) {
    event = RemoteCallEvent.Observed;
  } else {
    throw new TypeError(`Unknown call event ${callEvent.event}`);
  }

  return parseStrict(callEventDetailsSchema, {
    callId,
    peerId,
    ringerId: null,
    startedById: null,
    endedTimestamp: null,
    mode,
    type,
    direction,
    timestamp,
    event,
    eventSource,
    eventTimestamp,
  });
}

export function getCallLogEventForProto(
  callLogEventProto: Proto.SyncMessage.CallLogEvent,
  eventTimestamp: number
): CallLogEventDetails {
  // CallLogEvent peerId is ambiguous whether it's a conversationId (direct, or groupId)
  // or roomId so handle both cases
  const {
    conversationId: peerIdBytes,
    timestamp: targetTimestamp,
    ...rest
  } = callLogEventProto;

  return parseLoose(callLogEventNormalizeSchema, {
    ...rest,
    targetTimestamp,
    peerIdAsConversationId: peerIdBytes,
    peerIdAsRoomId: peerIdBytes,
    eventTimestamp,
  });
}

const directionToProto = {
  [CallDirection.Incoming]: Proto.SyncMessage.CallEvent.Direction.INCOMING,
  [CallDirection.Outgoing]: Proto.SyncMessage.CallEvent.Direction.OUTGOING,
  [CallDirection.Unknown]:
    Proto.SyncMessage.CallEvent.Direction.UNKNOWN_DIRECTION,
};

const typeToProto = {
  [CallType.Audio]: Proto.SyncMessage.CallEvent.Type.AUDIO_CALL,
  [CallType.Video]: Proto.SyncMessage.CallEvent.Type.VIDEO_CALL,
  [CallType.Group]: Proto.SyncMessage.CallEvent.Type.GROUP_CALL,
  [CallType.Adhoc]: Proto.SyncMessage.CallEvent.Type.AD_HOC_CALL,
  [CallType.Unknown]: Proto.SyncMessage.CallEvent.Type.UNKNOWN_TYPE,
};

const statusToProto: Record<
  CallStatus,
  Proto.SyncMessage.CallEvent.Event | null
> = {
  [CallStatusValue.Accepted]: Proto.SyncMessage.CallEvent.Event.ACCEPTED,
  [CallStatusValue.Declined]: Proto.SyncMessage.CallEvent.Event.NOT_ACCEPTED,
  [CallStatusValue.Deleted]: Proto.SyncMessage.CallEvent.Event.DELETE,
  [CallStatusValue.Missed]: null,
  [CallStatusValue.MissedNotificationProfile]: null,
  [CallStatusValue.Pending]: null,
  [CallStatusValue.GenericGroupCall]: null,
  [CallStatusValue.GenericAdhocCall]:
    Proto.SyncMessage.CallEvent.Event.OBSERVED,
  [CallStatusValue.OutgoingRing]: Proto.SyncMessage.CallEvent.Event.ACCEPTED,
  [CallStatusValue.Ringing]: null,
  [CallStatusValue.Joined]: Proto.SyncMessage.CallEvent.Event.ACCEPTED,
  [CallStatusValue.JoinedAdhoc]: Proto.SyncMessage.CallEvent.Event.ACCEPTED,
  [CallStatusValue.Unknown]: Proto.SyncMessage.CallEvent.Event.UNKNOWN_EVENT,
};

function shouldSyncStatus(callStatus: CallStatus) {
  return statusToProto[callStatus] != null;
}

// For outgoing sync messages. peerId contains direct or group conversationId or
// call link peerId. Locally conversationId is Base64 encoded but roomIds
// are hex encoded.
export function getBytesForPeerId(
  callHistory: CallHistoryDetails
): Uint8Array<ArrayBuffer> {
  if (callHistory.mode === CallMode.Adhoc) {
    return Bytes.fromHex(callHistory.peerId);
  }
  if (callHistory.mode === CallMode.Group) {
    return Bytes.fromBase64(callHistory.peerId);
  }
  if (callHistory.mode === CallMode.Direct) {
    return uuidToBytes(callHistory.peerId);
  }
  throw missingCaseError(callHistory.mode);
}

export function getCallIdForProto(
  callHistory: CallHistoryDetails
): bigint | null {
  try {
    return BigInt(callHistory.callId);
  } catch {
    // When CallHistory is a placeholder record for call links, then the history item's
    // callId is invalid. We will ignore it and only send the timestamp.
    if (callHistory.mode === CallMode.Adhoc) {
      return null;
    }

    // For other calls, we expect a valid callId.
    throw new Error(`Invalid callId: ${callHistory.callId}`);
  }
}

export function getProtoForCallHistory(
  callHistory: CallHistoryDetails
): Proto.SyncMessage.CallEvent.Params {
  const event = statusToProto[callHistory.status];

  strictAssert(
    event != null,
    `getProtoForCallHistory: Cannot create proto for status ${formatCallHistory(
      callHistory
    )}`
  );

  return {
    conversationId: getBytesForPeerId(callHistory),
    callId: getCallIdForProto(callHistory),
    type: typeToProto[callHistory.type],
    direction: directionToProto[callHistory.direction],
    event,
    timestamp: BigInt(callHistory.timestamp),
  };
}

// Local Events
// ------------

const endedReasonToEvent: Record<CallEndedReason, LocalCallEvent> = {
  // Accepted
  [CallEndedReason.AcceptedOnAnotherDevice]: LocalCallEvent.Accepted,
  // Hangup (Incoming = Declined, Outgoing = Missed)
  [CallEndedReason.RemoteHangup]: LocalCallEvent.RemoteHangup,
  [CallEndedReason.LocalHangup]: LocalCallEvent.Hangup,
  // Missed
  [CallEndedReason.Busy]: LocalCallEvent.Missed,
  [CallEndedReason.BusyOnAnotherDevice]: LocalCallEvent.Missed,
  [CallEndedReason.ConnectionFailure]: LocalCallEvent.Missed,
  [CallEndedReason.Glare]: LocalCallEvent.Missed,
  [CallEndedReason.GlareFailure]: LocalCallEvent.Missed,
  [CallEndedReason.InternalFailure]: LocalCallEvent.Missed,
  [CallEndedReason.ReCall]: LocalCallEvent.Missed,
  [CallEndedReason.ReceivedOfferExpired]: LocalCallEvent.Missed,
  [CallEndedReason.ReceivedOfferWhileActive]: LocalCallEvent.Missed,
  [CallEndedReason.ReceivedOfferWithGlare]: LocalCallEvent.Missed,
  [CallEndedReason.RemoteHangupNeedPermission]: LocalCallEvent.Missed,
  [CallEndedReason.SignalingFailure]: LocalCallEvent.Missed,
  [CallEndedReason.Timeout]: LocalCallEvent.Missed,
  [CallEndedReason.Declined]: LocalCallEvent.Missed,
  [CallEndedReason.DeclinedOnAnotherDevice]: LocalCallEvent.Missed,
  [CallEndedReason.UnexpectedReason]: LocalCallEvent.Missed,
};

function getLocalCallEventFromCallEndedReason(
  callEndedReason: CallEndedReason
): LocalCallEvent {
  log.info('getLocalCallEventFromCallEndedReason', callEndedReason);
  return endedReasonToEvent[callEndedReason];
}

export function getLocalCallEventFromDirectCall(
  call: Call,
  callEndedReason: CallEndedReason | undefined
): LocalCallEvent | null {
  log.info('getLocalCallEventFromDirectCall', call.state);
  if (call.state === CallState.Accepted) {
    return LocalCallEvent.Accepted;
  }
  if (call.state === CallState.Ended) {
    strictAssert<CallEndedReason>(callEndedReason, 'Call ended without reason');
    return getLocalCallEventFromCallEndedReason(callEndedReason);
  }
  if (call.state === CallState.Ringing) {
    return LocalCallEvent.Ringing;
  }
  if (call.state === CallState.Prering) {
    return null;
  }
  if (call.state === CallState.Reconnecting) {
    return null;
  }
  throw missingCaseError(call.state);
}

const ringUpdateToEvent: Record<RingUpdate, LocalCallEvent> = {
  [RingUpdate.AcceptedOnAnotherDevice]: LocalCallEvent.Accepted,
  [RingUpdate.BusyLocally]: LocalCallEvent.Missed,
  [RingUpdate.BusyOnAnotherDevice]: LocalCallEvent.Missed,
  [RingUpdate.CancelledByRinger]: LocalCallEvent.Missed,
  [RingUpdate.DeclinedOnAnotherDevice]: LocalCallEvent.Missed,
  [RingUpdate.ExpiredRequest]: LocalCallEvent.Missed,
  [RingUpdate.Requested]: LocalCallEvent.Ringing,
};

export function getLocalCallEventFromRingUpdate(
  update: RingUpdate
): LocalCallEvent | null {
  log.info('getLocalCallEventFromRingUpdate', RingUpdate[update]);
  return ringUpdateToEvent[update];
}

export function getLocalCallEventFromJoinState(
  joinState: GroupCallJoinState | null,
  groupCallMeta: GroupCallMeta
): LocalCallEvent | null {
  const direction = getCallDirectionFromRingerId(groupCallMeta.ringerId);
  log.info(
    'getLocalCallEventFromGroupCall',
    direction,
    joinState != null ? GroupCallJoinState[joinState] : null
  );
  if (direction === CallDirection.Incoming) {
    if (joinState === GroupCallJoinState.Joined) {
      return LocalCallEvent.Accepted;
    }
    if (joinState === GroupCallJoinState.NotJoined || joinState == null) {
      return LocalCallEvent.Started;
    }
    if (
      joinState === GroupCallJoinState.Joining ||
      joinState === GroupCallJoinState.Pending
    ) {
      return LocalCallEvent.Accepted;
    }
    throw missingCaseError(joinState);
  } else {
    if (joinState === GroupCallJoinState.NotJoined || joinState == null) {
      return LocalCallEvent.Started;
    }
    return LocalCallEvent.Ringing;
  }
}

// Call Direction
// --------------

function getCallDirectionFromRingerId(
  ringerId: AciString | string
): CallDirection {
  const ringerConversation = window.ConversationController.get(ringerId);
  strictAssert(
    ringerConversation != null,
    `getCallDirectionFromRingerId: Missing ringer conversation (${ringerId})`
  );
  const direction = isMe(ringerConversation.attributes)
    ? CallDirection.Outgoing
    : CallDirection.Incoming;
  return direction;
}

// Call Details
// ------------

export function getCallDetailsFromDirectCall(params: {
  peerId: AciString | string;
  call: Call;
  eventTimestamp: number;
}): CallDetails {
  const ringerId = params.call.isIncoming ? params.call.remoteUserId : null;
  return parseStrict(callDetailsSchema, {
    callId: params.call.callId.toString(),
    peerId: params.peerId,
    ringerId,
    startedById: ringerId,
    mode: CallMode.Direct,
    type: params.call.isVideoCall ? CallType.Video : CallType.Audio,
    direction: params.call.isIncoming
      ? CallDirection.Incoming
      : CallDirection.Outgoing,
    timestamp: params.eventTimestamp,
    endedTimestamp: null,
  });
}

export function getCallDetailsFromEndedDirectCall(params: {
  callId: bigint;
  peerId: AciString | string;
  ringerId: AciString | string;
  wasVideoCall: boolean;
  eventTimestamp: number;
}): CallDetails {
  return parseStrict(callDetailsSchema, {
    callId: params.callId.toString(),
    peerId: params.peerId,
    ringerId: params.ringerId,
    startedById: params.ringerId,
    mode: CallMode.Direct,
    type: params.wasVideoCall ? CallType.Video : CallType.Audio,
    direction: getCallDirectionFromRingerId(params.ringerId),
    timestamp: params.eventTimestamp,
    endedTimestamp: null,
  });
}

export function getCallDetailsFromGroupCallMeta(params: {
  peerId: AciString | string;
  groupCallMeta: GroupCallMeta;
  eventTimestamp: number;
}): CallDetails {
  return parseStrict(callDetailsSchema, {
    callId: params.groupCallMeta.callId,
    peerId: params.peerId,
    ringerId: params.groupCallMeta.ringerId,
    startedById: params.groupCallMeta.ringerId,
    mode: CallMode.Group,
    type: CallType.Group,
    direction: getCallDirectionFromRingerId(params.groupCallMeta.ringerId),
    timestamp: params.eventTimestamp,
    endedTimestamp: null,
  });
}

export function isGroupCallHistoryWithUnknownCreator(
  callHistory: CallHistoryDetails
): boolean {
  return (
    callHistory.mode === CallMode.Group &&
    callHistory.direction === CallDirection.Incoming &&
    callHistory.status === GroupCallStatus.GenericGroupCall &&
    callHistory.ringerId == null
  );
}

function getCallDetailsFromGroupCallUpdate(params: {
  peerId: AciString | string;
  callId: string;
  timestamp: number;
}): CallDetails {
  return parseStrict(callDetailsSchema, {
    callId: params.callId,
    peerId: params.peerId,
    ringerId: null,
    startedById: null,
    mode: CallMode.Group,
    type: CallType.Group,
    // We default to Incoming; this would be overwritten later by a CallEventSync with
    // direction = Outgoing
    direction: CallDirection.Incoming,
    timestamp: params.timestamp,
    endedTimestamp: null,
  });
}

export function getCallDetailsForAdhocCall(params: {
  peerId: AciString | string;
  callId: string;
  eventTimestamp: number;
}): CallDetails {
  return parseStrict(callDetailsSchema, {
    callId: params.callId,
    peerId: params.peerId,
    ringerId: null,
    startedById: null,
    mode: CallMode.Adhoc,
    type: CallType.Adhoc,
    // Direction is only outgoing when your action causes ringing for others.
    // As Adhoc calls do not support ringing, this is always incoming for now
    direction: CallDirection.Incoming,
    timestamp: params.eventTimestamp,
    endedTimestamp: null,
  });
}

// Call Event Details
// ------------------

export function getCallEventDetails(params: {
  callDetails: CallDetails;
  event: LocalCallEvent;
  eventSource: string;
  eventTimestamp: number;
}): CallEventDetails {
  return parseStrict(callEventDetailsSchema, {
    ...params.callDetails,
    event: params.event,
    eventSource: params.eventSource,
    eventTimestamp: params.eventTimestamp,
  });
}

// transitions
// -----------

function transitionCallHistory(
  callHistory: CallHistoryDetails | null,
  callEvent: CallEventDetails
): CallHistoryDetails {
  const {
    callId,
    peerId,
    ringerId,
    startedById,
    mode,
    type,
    direction,
    event,
  } = callEvent;

  if (callHistory != null) {
    strictAssert(callHistory.callId === callId, 'callId must be same');
    strictAssert(callHistory.peerId === peerId, 'peerId must be same');
    strictAssert(
      ringerId == null ||
        callHistory.ringerId == null ||
        callHistory.ringerId === ringerId,
      'ringerId must be same if it exists'
    );
    strictAssert(
      startedById == null ||
        callHistory.startedById == null ||
        callHistory.startedById === startedById,
      'startedById must be same if it exists'
    );
    strictAssert(
      callHistory.direction === direction ||
        // Group call update messages can create new callHistory that defaults to Incoming,
        // but we want to allow a later CallEventSync to update this to Outgoing
        isGroupCallHistoryWithUnknownCreator(callHistory),
      'direction must be same unless unknown'
    );
    strictAssert(callHistory.type === type, 'type must be same');
    strictAssert(callHistory.mode === mode, 'mode must be same');
  }

  const prevStatus = callHistory?.status ?? null;
  let status: CallStatus;

  if (mode === CallMode.Direct) {
    status = transitionDirectCallStatus(
      prevStatus as DirectCallStatus | null,
      event,
      direction
    );
  } else if (mode === CallMode.Group) {
    status = transitionGroupCallStatus(
      prevStatus as GroupCallStatus | null,
      event,
      direction
    );
  } else if (mode === CallMode.Adhoc) {
    status = transitionAdhocCallStatus(
      prevStatus as AdhocCallStatus | null,
      event,
      direction
    );
  } else {
    throw missingCaseError(mode);
  }

  const timestamp = transitionTimestamp(callHistory, callEvent);
  log.info(
    `transitionCallHistory: Transitioned call history timestamp (before: ${callHistory?.timestamp}, after: ${timestamp})`
  );

  const nextRingerId = ringerId ?? callHistory?.ringerId ?? null;
  const nextStartedById = startedById ?? callHistory?.startedById ?? null;

  return parseStrict(callHistoryDetailsSchema, {
    callId,
    peerId,
    ringerId: nextRingerId,
    startedById: nextStartedById,
    mode,
    type,
    direction,
    timestamp,
    status,
    endedTimestamp: null,
  });
}

function transitionTimestamp(
  callHistory: CallHistoryDetails | null,
  callEvent: CallEventDetails
): number {
  // Sometimes when a device is asleep the timestamp will be stuck in the past.
  // In some cases, we'll accept whatever the most recent timestamp is.
  const latestTimestamp = Math.max(
    callEvent.timestamp,
    callHistory?.timestamp ?? 0
  );

  // Always accept the timestamp if we have no other timestamps.
  if (callHistory == null) {
    return callEvent.timestamp;
  }

  // Deleted call history should never be changed
  if (
    callHistory.status === DirectCallStatus.Deleted ||
    callHistory.status === GroupCallStatus.Deleted ||
    callHistory.status === AdhocCallStatus.Deleted
  ) {
    return callHistory.timestamp;
  }

  // Accepted call history should only be changed if we get a remote accepted
  // event with possibly a better timestamp.
  if (
    callHistory.status === DirectCallStatus.Accepted ||
    callHistory.status === GroupCallStatus.Accepted ||
    callHistory.status === GroupCallStatus.Joined ||
    callHistory.status === GroupCallStatus.OutgoingRing ||
    callHistory.status === AdhocCallStatus.Joined
  ) {
    if (callEvent.event === RemoteCallEvent.Accepted) {
      return latestTimestamp;
    }
    return callHistory.timestamp;
  }

  // Observed call history should only be changed if we get a remote observed
  // event with possibly a better timestamp.
  if (callHistory.status === AdhocCallStatus.Generic) {
    if (callEvent.event === RemoteCallEvent.Observed) {
      return latestTimestamp;
    }
    return callHistory.timestamp;
  }

  // Declined call history should only be changed if if we transition to an
  // accepted state or get a remote 'not accepted' event with possibly a better
  // timestamp.
  if (
    callHistory.status === DirectCallStatus.Declined ||
    callHistory.status === GroupCallStatus.Declined
  ) {
    if (callEvent.event === RemoteCallEvent.NotAccepted) {
      return latestTimestamp;
    }
    return callHistory.timestamp;
  }

  // We don't care about holding onto timestamps that were from these states
  if (
    callHistory.status === DirectCallStatus.Pending ||
    callHistory.status === DirectCallStatus.Unknown ||
    callHistory.status === GroupCallStatus.GenericGroupCall ||
    callHistory.status === GroupCallStatus.Ringing ||
    callHistory.status === DirectCallStatus.Missed ||
    callHistory.status === DirectCallStatus.MissedNotificationProfile ||
    callHistory.status === GroupCallStatus.Missed ||
    callHistory.status === GroupCallStatus.MissedNotificationProfile ||
    callHistory.status === AdhocCallStatus.Pending ||
    callHistory.status === AdhocCallStatus.Unknown
  ) {
    return latestTimestamp;
  }

  throw missingCaseError(callHistory.status);
}

function transitionDirectCallStatus(
  status: DirectCallStatus | null,
  callEvent: CallEvent,
  direction: CallDirection
): DirectCallStatus {
  log.info('transitionDirectCallStatus', status, callEvent, direction);
  // In all cases if we get a delete event, we need to delete the call, and never
  // transition from deleted.
  if (
    callEvent === RemoteCallEvent.Delete ||
    callEvent === LocalCallEvent.Delete ||
    status === DirectCallStatus.Deleted
  ) {
    return DirectCallStatus.Deleted;
  }

  if (
    callEvent === RemoteCallEvent.Accepted ||
    callEvent === LocalCallEvent.Accepted
  ) {
    return DirectCallStatus.Accepted;
  }

  if (status === DirectCallStatus.Accepted) {
    return status;
  }

  if (callEvent === RemoteCallEvent.NotAccepted) {
    if (status === DirectCallStatus.Declined) {
      return DirectCallStatus.Declined;
    }
    return DirectCallStatus.Missed;
  }

  if (callEvent === RemoteCallEvent.Observed) {
    throw new Error(
      `callHistoryDetails: Direct calls shouldn't send ${callEvent}`
    );
  }

  if (callEvent === LocalCallEvent.Missed) {
    return DirectCallStatus.Missed;
  }

  if (callEvent === LocalCallEvent.Declined) {
    return DirectCallStatus.Declined;
  }

  if (callEvent === LocalCallEvent.Hangup) {
    if (direction === CallDirection.Incoming) {
      return DirectCallStatus.Declined;
    }
    return DirectCallStatus.Missed;
  }

  if (callEvent === LocalCallEvent.RemoteHangup) {
    if (direction === CallDirection.Incoming) {
      return DirectCallStatus.Missed;
    }
    return DirectCallStatus.Declined;
  }

  if (
    callEvent === LocalCallEvent.Started ||
    callEvent === LocalCallEvent.Ringing
  ) {
    return DirectCallStatus.Pending;
  }

  throw missingCaseError(callEvent);
}

function transitionGroupCallStatus(
  status: GroupCallStatus | null,
  event: CallEvent,
  direction: CallDirection
): GroupCallStatus {
  log.info('transitionGroupCallStatus', status, event, direction);

  // In all cases if we get a delete event, we need to delete the call, and never
  // transition from deleted.
  if (
    event === RemoteCallEvent.Delete ||
    event === LocalCallEvent.Delete ||
    status === GroupCallStatus.Deleted
  ) {
    return GroupCallStatus.Deleted;
  }

  if (status === GroupCallStatus.Accepted) {
    return status;
  }

  if (
    event === RemoteCallEvent.NotAccepted ||
    event === RemoteCallEvent.Observed
  ) {
    throw new Error(`callHistoryDetails: Group calls shouldn't send ${event}`);
  }

  if (event === RemoteCallEvent.Accepted || event === LocalCallEvent.Accepted) {
    switch (status) {
      case null: {
        return GroupCallStatus.Joined;
      }
      case GroupCallStatus.Ringing:
      case GroupCallStatus.Missed:
      case GroupCallStatus.MissedNotificationProfile:
      case GroupCallStatus.Declined: {
        return GroupCallStatus.Accepted;
      }
      case GroupCallStatus.GenericGroupCall: {
        return GroupCallStatus.Joined;
      }
      case GroupCallStatus.Joined:
      case GroupCallStatus.OutgoingRing: {
        return status;
      }
      default: {
        throw missingCaseError(status);
      }
    }
  }

  if (event === LocalCallEvent.Started) {
    return GroupCallStatus.GenericGroupCall;
  }

  if (event === LocalCallEvent.Ringing) {
    if (direction === CallDirection.Outgoing) {
      return GroupCallStatus.OutgoingRing;
    }
    return GroupCallStatus.Ringing;
  }

  if (event === LocalCallEvent.Missed) {
    return GroupCallStatus.Missed;
  }

  if (event === LocalCallEvent.Declined) {
    return GroupCallStatus.Declined;
  }

  if (event === LocalCallEvent.Hangup) {
    if (direction === CallDirection.Incoming) {
      return GroupCallStatus.Declined;
    }
    return GroupCallStatus.Missed;
  }

  if (event === LocalCallEvent.RemoteHangup) {
    if (direction === CallDirection.Incoming) {
      return GroupCallStatus.Missed;
    }
    return GroupCallStatus.Declined;
  }

  throw missingCaseError(event);
}

function transitionAdhocCallStatus(
  status: AdhocCallStatus | null,
  callEvent: CallEvent,
  direction: CallDirection
): AdhocCallStatus {
  log.info(
    `transitionAdhocCallStatus: status=${status} callEvent=${callEvent} direction=${direction}`
  );

  // In all cases if we get a delete event, we need to delete the call, and never
  // transition from deleted.
  if (
    callEvent === RemoteCallEvent.Delete ||
    callEvent === LocalCallEvent.Delete ||
    status === AdhocCallStatus.Deleted
  ) {
    return AdhocCallStatus.Deleted;
  }

  // The Accepted event is used to indicate we have fully joined an adhoc call.
  // If admin approval was required for a call link, this event indicates approval
  // was granted.
  if (
    callEvent === RemoteCallEvent.Accepted ||
    callEvent === LocalCallEvent.Accepted
  ) {
    return AdhocCallStatus.Joined;
  }

  if (status === AdhocCallStatus.Joined) {
    return status;
  }

  if (
    callEvent === RemoteCallEvent.Observed ||
    callEvent === LocalCallEvent.Started
  ) {
    return AdhocCallStatus.Generic;
  }

  // For Adhoc calls, ringing and corresponding events are not supported currently.
  // However we handle those events here to be exhaustive.
  if (
    callEvent === RemoteCallEvent.NotAccepted ||
    callEvent === LocalCallEvent.Missed ||
    callEvent === LocalCallEvent.Declined ||
    callEvent === LocalCallEvent.Hangup ||
    callEvent === LocalCallEvent.RemoteHangup ||
    // never actually happens, but need for exhaustive check
    callEvent === LocalCallEvent.Ringing
  ) {
    return AdhocCallStatus.Pending;
  }

  throw missingCaseError(callEvent);
}

// actions
// -------

type CallHistoryUpdateResult = Readonly<{
  prevCallHistory: CallHistoryDetails | null;
  updatedCallHistory: CallHistoryDetails;
}>;

async function updateLocalCallHistory({
  callEvent,
  receivedAtCounter,
  receivedAtMS,
  serverGuid,
}: {
  callEvent: CallEventDetails;
  receivedAtCounter: number | null;
  receivedAtMS: number | null;
  serverGuid: string | null;
}): Promise<CallHistoryUpdateResult | null> {
  const conversation = window.ConversationController.get(callEvent.peerId);
  strictAssert(
    conversation != null,
    `updateLocalCallHistory: Conversation not found ${formatCallEvent(
      callEvent
    )}`
  );
  return conversation.queueJob<CallHistoryUpdateResult | null>(
    'updateLocalCallHistory',
    async () => {
      log.info(
        'updateLocalCallHistory: Processing call event:',
        formatCallEvent(callEvent)
      );

      const prevCallHistory =
        (await DataReader.getCallHistory(callEvent.callId, callEvent.peerId)) ??
        null;

      if (prevCallHistory != null) {
        log.info(
          'updateLocalCallHistory: Found previous call history:',
          formatCallHistory(prevCallHistory)
        );
      } else {
        log.info('updateLocalCallHistory: No previous call history');
      }

      let callHistory: CallHistoryDetails;
      try {
        callHistory = transitionCallHistory(prevCallHistory, callEvent);
      } catch (error) {
        log.error(
          "updateLocalCallHistory: Couldn't transition call history:",
          formatCallEvent(callEvent),
          Errors.toLogFormat(error)
        );
        return null;
      }

      const updatedCallHistory = await saveCallHistory({
        callHistory,
        conversation,
        receivedAtCounter,
        receivedAtMS,
        serverGuid,
        eventTimestamp: callEvent.eventTimestamp,
      });
      if (updatedCallHistory == null) {
        return null;
      }
      return { prevCallHistory, updatedCallHistory };
    }
  );
}

export async function updateAdhocCallHistory(
  callEvent: CallEventDetails
): Promise<void> {
  const callHistory = await updateLocalAdhocCallHistory(callEvent);
  if (!callHistory) {
    return;
  }

  drop(updateRemoteCallHistory(callHistory));
}

async function updateLocalAdhocCallHistory(
  callEvent: CallEventDetails
): Promise<CallHistoryDetails | null> {
  log.info(
    'updateLocalAdhocCallHistory: Processing call event:',
    formatCallEvent(callEvent)
  );

  const prevCallHistory =
    (await DataReader.getCallHistory(callEvent.callId, callEvent.peerId)) ??
    null;

  if (prevCallHistory != null) {
    log.info(
      'updateAdhocCallHistory: Found previous call history:',
      formatCallHistory(prevCallHistory)
    );
  } else {
    log.info('updateAdhocCallHistory: No previous call history');
  }

  let callHistory: CallHistoryDetails;
  try {
    callHistory = transitionCallHistory(prevCallHistory, callEvent);
  } catch (error) {
    log.error(
      "updateAdhocCallHistory: Couldn't transition call history:",
      formatCallEvent(callEvent),
      Errors.toLogFormat(error)
    );
    return null;
  }

  strictAssert(
    callHistory.status === AdhocCallStatus.Generic ||
      callHistory.status === AdhocCallStatus.Pending ||
      callHistory.status === AdhocCallStatus.Joined ||
      callHistory.status === AdhocCallStatus.Deleted,
    `updateAdhocCallHistory: callHistory must have adhoc status (was ${callHistory.status})`
  );

  const isDeleted = callHistory.status === AdhocCallStatus.Deleted;
  if (prevCallHistory != null && isEqual(prevCallHistory, callHistory)) {
    log.info(
      'updateAdhocCallHistory: Next call history is identical, skipping save'
    );
  } else {
    log.info(
      'updateAdhocCallHistory: Saving call history:',
      formatCallHistory(callHistory)
    );
    const saved = await DataWriter.saveCallHistory(callHistory);
    if (!saved) {
      log.warn(
        'updateAdhocCallHistory: callId belongs to another peer, skipping:',
        formatCallHistory(callHistory)
      );
      return null;
    }

    /*
      If we're not a call link admin and this is the first call history for this link,
      then it means we clicked someone else's link and discovered it was active. We
      sync this newly observed call link so the subsequent call event OBSERVED sync
      message refers to a valid call link.
    */
    if (prevCallHistory == null) {
      const callLink = await DataReader.getCallLinkByRoomId(callEvent.peerId);
      if (callLink) {
        log.info(
          `updateAdhocCallHistory: Syncing new observed call link ${callEvent.peerId}`
        );
        drop(sendCallLinkUpdateSync(callLink));
      } else {
        log.error(
          `updateAdhocCallHistory: New observed call link missing in DB: ${callEvent.peerId}`
        );
      }
    }
  }

  if (isDeleted) {
    window.reduxActions.callHistory.removeCallHistory(callHistory.callId);
  } else {
    window.reduxActions.callHistory.addCallHistory(callHistory);
  }

  return callHistory;
}

async function saveCallHistory({
  callHistory,
  conversation,
  receivedAtCounter,
  receivedAtMS,
  serverGuid,
  eventTimestamp,
}: {
  callHistory: CallHistoryDetails;
  conversation: ConversationModel;
  receivedAtCounter: number | null;
  receivedAtMS: number | null;
  serverGuid: string | null;
  eventTimestamp: number | null;
}): Promise<CallHistoryDetails | null> {
  log.info(
    'saveCallHistory: Saving call history:',
    formatCallHistory(callHistory)
  );

  const isDeleted =
    callHistory.status === DirectCallStatus.Deleted ||
    callHistory.status === GroupCallStatus.Deleted;

  const saved = await DataWriter.saveCallHistory(callHistory);
  if (!saved) {
    log.warn(
      'saveCallHistory: callId belongs to another peer, skipping:',
      formatCallHistory(callHistory)
    );
    return null;
  }

  if (isDeleted) {
    window.reduxActions.callHistory.removeCallHistory(callHistory.callId);
  } else {
    window.reduxActions.callHistory.addCallHistory(callHistory);
  }

  const prevMessage = await DataReader.getCallHistoryMessageByCallId({
    conversationId: conversation.id,
    callId: callHistory.callId,
  });

  if (prevMessage != null) {
    log.info(
      'saveCallHistory: Found previous call history message:',
      prevMessage.id
    );
  } else {
    log.info(
      'saveCallHistory: No previous call history message',
      conversation.id
    );
  }

  if (isDeleted) {
    if (prevMessage != null) {
      await DataWriter.removeMessageById(prevMessage.id, {
        fromSync: true,
        cleanupMessages,
      });
    }
    return callHistory;
  }

  let seenStatus: SeenStatus;

  const isCallCurrentlyActive = calling.isCallActive(conversation.id);

  const isUnseenDirectCall =
    callHistory.mode === CallMode.Direct &&
    callHistory.direction === CallDirection.Incoming &&
    (callHistory.status === DirectCallStatus.Missed ||
      callHistory.status === DirectCallStatus.Pending);

  const isUnseenGroupCall =
    callHistory.mode === CallMode.Group &&
    callHistory.direction === CallDirection.Incoming &&
    (callHistory.status === GroupCallStatus.Ringing ||
      callHistory.status === GroupCallStatus.GenericGroupCall ||
      callHistory.status === GroupCallStatus.Missed);

  if (isUnseenDirectCall || isUnseenGroupCall) {
    seenStatus = SeenStatus.Unseen;
  } else {
    seenStatus = SeenStatus.Seen;
  }

  if (prevMessage?.seenStatus != null) {
    seenStatus = maxSeenStatus(seenStatus, prevMessage.seenStatus);
  }

  const counter =
    prevMessage?.received_at ?? receivedAtCounter ?? incrementMessageCounter();

  const { id: newId } = generateMessageId(counter);

  const isDisappearingCallsEnabled = isFeaturedEnabledNoRedux({
    betaKey: 'desktop.disappearingCalls.beta',
    prodKey: 'desktop.disappearingCalls.prod',
  });

  let expireTimer: DurationInSeconds | undefined;
  if (isDisappearingCallsEnabled) {
    if (prevMessage != null) {
      expireTimer = prevMessage.expireTimer;
    } else {
      expireTimer = conversation.get('expireTimer');
    }
  }

  let expirationStartTimestamp: number | null | undefined =
    prevMessage?.expirationStartTimestamp;

  if (
    expireTimer != null &&
    seenStatus === SeenStatus.Seen &&
    !isCallCurrentlyActive
  ) {
    expirationStartTimestamp ??=
      eventTimestamp != null
        ? Math.min(eventTimestamp, Date.now())
        : Date.now();
  }

  const message = new MessageModel({
    id: prevMessage?.id ?? newId,
    conversationId: conversation.id,
    type: 'call-history',
    timestamp: prevMessage?.timestamp ?? callHistory.timestamp,
    sent_at: prevMessage?.sent_at ?? callHistory.timestamp,
    received_at: counter,
    received_at_ms:
      prevMessage?.received_at_ms ?? receivedAtMS ?? callHistory.timestamp,
    readStatus: ReadStatus.Read,
    seenStatus,
    callId: callHistory.callId,
    serverGuid: prevMessage?.serverGuid ?? (serverGuid || undefined),
    expireTimer,
    expirationStartTimestamp,
  });

  const id = await window.MessageCache.saveMessage(message, {
    forceSave: prevMessage == null,
  });
  message.set({ id });
  log.info('saveCallHistory: Saved call history message:', message.id);

  if (prevMessage != null) {
    // Remove the previous message so it's forced to update in the cache
    window.MessageCache.unregister(prevMessage.id);
  }

  const model = window.MessageCache.register(message);

  if (prevMessage == null) {
    if (callHistory.direction === CallDirection.Outgoing) {
      conversation.incrementSentMessageCount();
    } else {
      conversation.incrementMessageCount();
    }
    drop(conversation.onNewMessage(model));
  }

  await conversation.updateLastMessage().catch(error => {
    log.error(
      'saveCallHistory: Failed to update last message:',
      Errors.toLogFormat(error)
    );
  });

  conversation.set({
    active_at: Math.max(
      conversation.get('active_at') ?? 0,
      callHistory.timestamp
    ),
  });

  if (canConversationBeUnarchived(conversation.attributes)) {
    conversation.setArchived(false);
  } else {
    await DataWriter.updateConversation(conversation.attributes);
  }

  window.reduxActions.callHistory.updateCallHistoryUnreadCount([
    conversation.id,
  ]);

  return callHistory;
}

async function updateRemoteCallHistory(
  callHistory: CallHistoryDetails
): Promise<void> {
  if (!shouldSyncStatus(callHistory.status)) {
    log.info(
      'updateRemoteCallHistory: Not syncing call history:',
      formatCallHistory(callHistory)
    );
    return;
  }
  if (!window.ConversationController.doWeHaveOtherDevices()) {
    log.info(
      'updateRemoteCallHistory: We have no other devices; not sending sync'
    );
    return;
  }

  log.info(
    'updateRemoteCallHistory: syncing call history:',
    formatCallHistory(callHistory)
  );

  try {
    const ourAci = itemStorage.user.getCheckedAci();
    const syncMessage = MessageSender.padSyncMessage({
      content: {
        callEvent: getProtoForCallHistory(callHistory),
      },
    });

    await singleProtoJobQueue.add({
      contentHint: ContentHint.Resendable,
      serviceId: ourAci,
      isSyncMessage: true,
      protoBase64: Bytes.toBase64(
        Proto.Content.encode({
          content: {
            syncMessage,
          },
          senderKeyDistributionMessage: null,
          pniSignatureMessage: null,
        })
      ),
      type: 'callEventSync',
      urgent: false,
    });
  } catch (error) {
    log.error(
      'updateRemoteCallHistory: Failed to queue sync message:',
      Errors.toLogFormat(error)
    );
  }
}

export async function updateCallHistoryFromRemoteEvent(
  callEvent: CallEventDetails,
  receivedAtCounter: number,
  receivedAtMS: number
): Promise<void> {
  if (callEvent.mode === CallMode.Direct || callEvent.mode === CallMode.Group) {
    await updateLocalCallHistory({
      callEvent,
      receivedAtCounter,
      receivedAtMS,
      serverGuid: null,
    });
  } else if (callEvent.mode === CallMode.Adhoc) {
    await updateLocalAdhocCallHistory(callEvent);
  }
}

export async function updateCallHistoryFromLocalEvent({
  callEvent,
  receivedAtCounter,
  receivedAtMS,
  serverGuid,
}: {
  callEvent: CallEventDetails;
  receivedAtCounter?: number | null;
  receivedAtMS?: number | null;
  serverGuid?: string | null;
}): Promise<void> {
  const result = await updateLocalCallHistory({
    callEvent,
    receivedAtCounter: receivedAtCounter ?? null,
    receivedAtMS: receivedAtMS ?? null,
    serverGuid: serverGuid ?? null,
  });
  if (result == null) {
    return;
  }
  const { prevCallHistory, updatedCallHistory } = result;

  if (prevCallHistory?.status === updatedCallHistory.status) {
    log.info(
      'updateCallHistoryFromLocalEvent: Status unchanged, not syncing:',
      formatCallHistory(updatedCallHistory)
    );
    return;
  }
  await updateRemoteCallHistory(updatedCallHistory);
}

export function updateDeletedMessages(messageIds: ReadonlyArray<string>): void {
  messageIds.forEach(messageId => {
    const message = window.MessageCache.getById(messageId);
    const conversation = window.ConversationController.get(
      message?.get('conversationId')
    );
    if (message == null || conversation == null) {
      return;
    }
    window.reduxActions.conversations.messageDeleted(
      messageId,
      message.get('conversationId')
    );
    conversation.debouncedUpdateLastMessage();
    window.MessageCache.unregister(messageId);
  });
}

export async function clearCallHistoryDataAndSync(
  latestCall: CallHistoryDetails
): Promise<ClearCallHistoryResult> {
  try {
    log.info(
      `clearCallHistory: Clearing call history before (${latestCall.callId}, ${latestCall.timestamp})`
    );
    // This skips call history for admin call links.
    const messageIds = await DataWriter.clearCallHistory(latestCall);
    const isStorageSyncNeeded = await DataWriter.markAllCallLinksDeleted();
    if (isStorageSyncNeeded) {
      runStorageServiceUploadJob({ reason: 'clearCallHistoryDataAndSync' });
    }
    updateDeletedMessages(messageIds);

    if (window.ConversationController.doWeHaveOtherDevices()) {
      log.info('clearCallHistory: Queueing sync message');
      await singleProtoJobQueue.add(
        MessageSender.getClearCallHistoryMessage(latestCall)
      );
    }

    const adminCallLinks = await DataReader.getAllAdminCallLinks();
    const callLinkCount = adminCallLinks.length;
    if (callLinkCount > 0) {
      log.info(`clearCallHistory: Deleting ${callLinkCount} admin call links`);
      let successCount = 0;
      let failCount = 0;
      for (const callLink of adminCallLinks) {
        try {
          // This throws if call link is active or network is unavailable.
          // oxlint-disable-next-line no-await-in-loop
          await calling.deleteCallLink(callLink);
          // oxlint-disable-next-line no-await-in-loop
          await DataWriter.deleteCallHistoryByRoomId(callLink.roomId);
          successCount += 1;
        } catch (error) {
          log.warn('clearCallHistory: Failed to delete admin call link', error);
          failCount += 1;
        }
      }
      drop(callLinkCleanupService.trigger('deleted all call links'));
      log.info(
        `clearCallHistory: Deleted admin call links, success=${successCount} failed=${failCount}`
      );

      if (failCount > 0) {
        return ClearCallHistoryResult.ErrorDeletingCallLinks;
      }
    }
  } catch (error) {
    log.error('clearCallHistory: Failed to clear call history', error);
    return ClearCallHistoryResult.Error;
  }

  return ClearCallHistoryResult.Success;
}

export type MarkCallHistoryReadParams =
  | {
      mode: 'only-target-call';
      target: { callId: string; timestamp?: never };
      readAt: number;
    }
  | {
      mode: 'all-calls-in-conversation' | 'all-calls';
      target: CallLogEventTarget;
      readAt: number;
    };

export async function markCallHistoryReadWithoutSync(
  params: MarkCallHistoryReadParams
): Promise<void> {
  log.info(
    `markAllCallHistoryReadWithoutSync: Marking call history read before (${params.target.callId}, ${params.target.timestamp})`
  );
  const activeCallIds = calling.getActiveCallIds();
  let updatedMessages: ReadonlyArray<GetUnreadCallMessagesAndMarkReadResult>;
  if (params.mode === 'only-target-call') {
    const updatedMessage = await DataWriter.getUnreadCallMessageAndMarkRead(
      params.target.callId,
      params.readAt
    );
    updatedMessages = updatedMessage != null ? [updatedMessage] : [];
  } else if (params.mode === 'all-calls-in-conversation') {
    updatedMessages =
      await DataWriter.getUnreadCallMessagesInConversationAndMarkRead(
        params.target,
        params.readAt,
        activeCallIds
      );
  } else if (params.mode === 'all-calls') {
    updatedMessages = await DataWriter.getUnreadCallMessagesAndMarkRead(
      params.target,
      params.readAt,
      activeCallIds
    );
  } else {
    throw missingCaseError(params.mode);
  }

  const count = updatedMessages.length;

  log.info(
    `markAllCallHistoryReadWithoutSync: Marked ${count} call history messages read`
  );

  const conversationIds = new Set<string>();

  for (const updatedMessage of updatedMessages) {
    conversationIds.add(updatedMessage.conversationId);

    const model = window.MessageCache.getById(updatedMessage.id);
    if (model == null) {
      continue;
    }
    model.set({
      readStatus: updatedMessage.readStatus,
      seenStatus: updatedMessage.seenStatus,
      expirationStartTimestamp: updatedMessage.expirationStartTimestamp,
    });
  }

  if (count > 0) {
    updateExpiringMessagesService();
  }

  window.reduxActions.callHistory.updateCallHistoryUnreadCount(
    Array.from(conversationIds)
  );
}

export async function markAllCallHistoryReadAndSync(
  latestCall: CallHistoryDetails,
  readAt: number,
  inConversation: boolean
): Promise<void> {
  try {
    await markCallHistoryReadWithoutSync({
      mode: inConversation ? 'all-calls-in-conversation' : 'all-calls',
      target: latestCall,
      readAt,
    });

    const ourAci = itemStorage.user.getCheckedAci();

    const callLogEvent: Proto.SyncMessage.CallLogEvent.Params = {
      type: inConversation
        ? Proto.SyncMessage.CallLogEvent.Type.MARKED_AS_READ_IN_CONVERSATION
        : Proto.SyncMessage.CallLogEvent.Type.MARKED_AS_READ,
      timestamp: BigInt(latestCall.timestamp),
      conversationId: getBytesForPeerId(latestCall),
      callId: getCallIdForProto(latestCall),
    };

    const syncMessage = MessageSender.padSyncMessage({
      content: {
        callLogEvent,
      },
    });

    if (window.ConversationController.doWeHaveOtherDevices()) {
      log.info('markAllCallHistoryReadAndSync: Queueing sync message');
      await singleProtoJobQueue.add({
        contentHint: ContentHint.Resendable,
        serviceId: ourAci,
        isSyncMessage: true,
        protoBase64: Bytes.toBase64(
          Proto.Content.encode({
            content: {
              syncMessage,
            },
            senderKeyDistributionMessage: null,
            pniSignatureMessage: null,
          })
        ),
        type: 'callLogEventSync',
        urgent: false,
      });
    }
  } catch (error) {
    log.error(
      'markAllCallHistoryReadAndSync: Failed to mark call history read',
      error
    );
  }
}

export async function updateLocalHistoryFromGroupCallUpdateMessage({
  conversation,
  callId,
  canCreate,
  timestamp,
  receivedAtCounter,
  receivedAtMs,
}: Readonly<{
  conversation: ConversationModel;
  callId: string;
  canCreate: boolean;
  timestamp: number;
  receivedAtCounter: number;
  receivedAtMs: number | null;
}>): Promise<CallHistoryDetails | null> {
  const peerId = getPeerIdFromConversation(conversation.attributes);

  const prevCallHistory =
    (await DataReader.getCallHistory(callId, peerId)) ?? null;

  if (prevCallHistory != null) {
    log.info(
      'updateLocalHistoryFromGroupCallUpdateMessage: Found previous call history:',
      formatCallHistory(prevCallHistory)
    );
  } else if (!canCreate) {
    log.info(
      'updateLocalHistoryFromGroupCallUpdateMessage: No previous call history, not allowed to create'
    );
    return null;
  } else {
    log.info(
      'updateLocalHistoryFromGroupCallUpdateMessage: No previous call history, creating'
    );
    const callEvent = getCallEventDetails({
      callDetails: getCallDetailsFromGroupCallUpdate({
        peerId,
        callId,
        timestamp,
      }),
      event: LocalCallEvent.Started,
      eventSource: 'updateLocalHistoryFromGroupCallUpdateMessage',
      eventTimestamp: timestamp,
    });
    return saveCallHistory({
      callHistory: transitionCallHistory(null, callEvent),
      conversation,
      receivedAtCounter,
      receivedAtMS: receivedAtMs,
      serverGuid: null,
      eventTimestamp: timestamp,
    });
  }

  if (timestamp >= prevCallHistory.timestamp) {
    log.info(
      'updateLocalHistoryFromGroupCallUpdateMessage: New timestamp is later than existing call history, ignoring'
    );
    return prevCallHistory;
  }

  const updatedCallHistory = await saveCallHistory({
    callHistory: {
      ...prevCallHistory,
      timestamp,
    },
    conversation,
    receivedAtCounter: null,
    receivedAtMS: null,
    serverGuid: null,
    eventTimestamp: null,
  });

  return updatedCallHistory;
}
