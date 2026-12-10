// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReadonlyDeep } from 'type-fest';
import type {
  AudioDevice,
  AudioDeviceList,
  NonWindowsDefaultAudioDevice,
  WindowsDefaultAudioDevices,
} from '@signalapp/ringrtc';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import type { AciString, ServiceIdString } from './ServiceId.std.ts';
import type { CallLinkConversationType } from './CallLink.std.ts';
import type { CallMode } from './CallDisposition.std.ts';
import type { Emoji } from '../axo/emoji.std.ts';
import type { Uint16 } from '@signalapp/types';

export const MAX_CALLING_REACTIONS = 5;
export const CALLING_REACTIONS_LIFETIME = 4000;
// Speaker and Presentation mode have the same UI, but Presentation is only set
// automatically when someone starts to present, and will revert to the previous view mode
// once presentation is complete
export enum CallViewMode {
  Paginated = 'Paginated',
  Sidebar = 'Sidebar',
  Speaker = 'Speaker',
  Presentation = 'Presentation',
}

export type PresentableSource = ReadonlyDeep<{
  id: string;
  name: string;
  isScreen: boolean;
  thumbnail: PresentableSourceImage;
  appIcon: PresentableSourceImage | null;
}>;

export const PRESENTABLE_SOURCE_THUMBNAIL_REQUESTED_HEIGHT = 102;
export const PRESENTABLE_SOURCE_THUMBNAIL_REQUESTED_WIDTH = 184;

export type PresentableSourceImage = Readonly<{
  src: string;
  width: Uint16;
  height: Uint16;
}>;

export type PresentedSource = {
  id: string;
  name: string;
};

// export type ActiveCallReactionsType = {
//   [timestamp: number]: ReadonlyArray<CallReaction>;
// };

export type ActiveCallReaction = {
  demuxId: number;
  value: Emoji.Variant;
  timestamp: number;
};

export type ActiveCallReactionsType = ReadonlyArray<ActiveCallReaction>;

export type ActiveCallBaseType = {
  conversation: CallingConversationType;
  hasLocalAudio: boolean;
  hasLocalVideo: boolean;
  localAudioLevel: number;
  viewMode: CallViewMode;
  viewModeBeforePresentation?: CallViewMode;
  isSharingScreen?: boolean;
  joinedAt: number | null;
  outgoingRing: boolean;
  pip: boolean;
  presentingSource?: PresentedSource;
  presentingSourcesAvailable?: ReadonlyArray<PresentableSource>;
  settingsDialogOpen: boolean;
  selfViewExpanded: boolean;
  showNeedsScreenRecordingPermissionsWarning?: boolean;
  showParticipantsList: boolean;
  reactions?: ActiveCallReactionsType;
};

export type ActiveDirectCallType = ActiveCallBaseType & {
  callMode: CallMode.Direct;
  callState?: CallState;
  callEndedReason?: CallEndedReason;
  peekedParticipants: [];
  remoteParticipants: [
    {
      hasRemoteVideo: boolean;
      presenting: boolean;
      title: string;
      // Note that the field name/type has to match the
      //   GroupCallRemoteParticipantType below (which is based on
      //   ConversationType).
      serviceId?: ServiceIdString;
    },
  ];
  hasRemoteVideo: boolean;
  hasRemoteAudio: boolean;
  remoteAudioLevel: number;
};

export type ObservedRemoteMuteType = {
  source: number;
  target: number;
};

export type ActiveGroupCallType = ActiveCallBaseType & {
  callMode: CallMode.Group | CallMode.Adhoc;
  connectionState: GroupCallConnectionState;
  conversationsByDemuxId: ConversationsByDemuxIdType;
  joinState: GroupCallJoinState;
  localDemuxId: number | undefined;
  maxDevices: number;
  deviceCount: number;
  groupMembers: Array<Pick<ConversationType, 'id' | 'firstName' | 'title'>>;
  isConversationTooBigToRing: boolean;
  peekedParticipants: Array<ConversationType>;
  pendingParticipants: Array<ConversationType>;
  raisedHands: Set<number>;
  remoteParticipants: Array<GroupCallRemoteParticipantType>;
  remoteAudioLevels: Map<number, number>;
  suggestLowerHand: boolean;
  mutedBy?: number;
  observedRemoteMute?: ObservedRemoteMuteType;
};

export type ActiveCallType = ActiveDirectCallType | ActiveGroupCallType;

// Ideally, we would import many of these directly from RingRTC. But because Storybook
//   cannot import RingRTC (as it runs in the browser), we have these copies. That also
//   means we have to convert the "real" enum to our enum in some cases.

// Must be kept in sync with RingRTC.CallState
export enum CallState {
  Prering = 'idle',
  Ringing = 'ringing',
  Accepted = 'connected',
  Reconnecting = 'connecting',
  Ended = 'ended',
}

export enum CallEndedReason {
  LocalHangup = 'LocalHangup',
  RemoteHangup = 'RemoteHangup',
  RemoteHangupNeedPermission = 'RemoteHangupNeedPermission',
  Declined = 'Declined',
  Busy = 'Busy',
  Glare = 'Glare',
  ReCall = 'ReCall',
  ReceivedOfferExpired = 'ReceivedOfferExpired',
  ReceivedOfferWhileActive = 'ReceivedOfferWhileActive',
  ReceivedOfferWithGlare = 'ReceivedOfferWithGlare',
  SignalingFailure = 'SignalingFailure',
  GlareFailure = 'GlareFailure',
  ConnectionFailure = 'ConnectionFailure',
  InternalFailure = 'InternalFailure',
  Timeout = 'Timeout',
  AcceptedOnAnotherDevice = 'AcceptedOnAnotherDevice',
  DeclinedOnAnotherDevice = 'DeclinedOnAnotherDevice',
  BusyOnAnotherDevice = 'BusyOnAnotherDevice',
  UnexpectedReason = 'UnexpectedReason',
}

// Must be kept in sync with RingRTC's ConnectionState
export enum GroupCallConnectionState {
  NotConnected = 0,
  Connecting = 1,
  Connected = 2,
  Reconnecting = 3,
}

// Must be kept in sync with RingRTC's JoinState
export enum GroupCallJoinState {
  NotJoined = 0,
  Joining = 1,
  Pending = 2,
  Joined = 3,
}

export type GroupCallRemoteParticipantType = ConversationType & {
  aci: AciString;
  addedTime?: number;
  demuxId: number;
  hasRemoteAudio: boolean;
  hasRemoteVideo: boolean;
  isAudioMutedLocally?: boolean;
  isOnlyHandRaised: boolean;
  mediaKeysReceived: boolean;
  presenting: boolean;
  raisedHandOrder: number | undefined;
  sharingScreen: boolean;
  speakerTime?: number;
  videoAspectRatio: number;
};

export type ConversationsByDemuxIdType = Map<number, ConversationType>;

// Similar to RingRTC's `VideoRequest` but without the `framerate` property.
export type GroupCallVideoRequest = {
  demuxId: number;
  width: number;
  height: number;
};

export enum CallingDeviceType {
  CAMERA,
  MICROPHONE,
  SPEAKER,
}

export type AvailableIODevicesType = Readonly<{
  availableCameras: ReadonlyArray<MediaDeviceInfo>;
  availableMicrophones: AudioDeviceList;
  availableSpeakers: AudioDeviceList;
}>;

export type MediaDeviceSettings = AvailableIODevicesType & {
  selectedMicrophone: AudioDevicePref;
  selectedSpeaker: AudioDevicePref;
  selectedCamera: string | null;
};

export type AvailableCamerasRenderProps = Pick<
  MediaDeviceInfo,
  'deviceId' | 'label'
>;

export type MediaDeviceSettingsRenderProps = Readonly<
  Omit<MediaDeviceSettings, 'availableCameras'> & {
    availableCameras: ReadonlyArray<AvailableCamerasRenderProps>;
  }
>;

export type ChangeIODevicePayloadType =
  | { type: CallingDeviceType.CAMERA; selectedDevice: string }
  | { type: CallingDeviceType.MICROPHONE; selectedDevice: AudioDevicePref }
  | { type: CallingDeviceType.SPEAKER; selectedDevice: AudioDevicePref };

export type CallingConversationType =
  | ConversationType
  | CallLinkConversationType;

export enum ScreenShareStatus {
  Connected = 'Connected',
  Reconnecting = 'Reconnecting',
  Disconnected = 'Disconnected',
}

export type IceServerType = {
  username?: string;
  password?: string;
  hostname?: string;
  urls: Array<string>;
};

export type IceServerCacheType = {
  iceServers: Array<IceServerType>;
  expirationTimestamp: number;
};

export type RemoveClientType = ReadonlyDeep<{
  demuxId: number;
}>;

export type AudioDevicePref = DefaultPref | SpecificDevicePref;

export type DefaultPref = {
  type: 'nonWindowsDefault' | 'windowsConsole' | 'windowsCommunications';
};

// Wrap this to prevent type confusion (e.g. returning an AudioDevice to
// something that wants an AudioDevicePref)
export type SpecificDevicePref = {
  type: 'specificDevice';
  device: AudioDevice;
};

export function audioDevicePrefToId(pref: AudioDevicePref): string {
  if (pref.type === 'specificDevice') {
    return pref.device.uniqueId;
  }
  return pref.type;
}

export function audioDevicePrefStrToAudioDevicePref(
  pref: string,
  availableDevices: AudioDeviceList
): AudioDevicePref | undefined {
  if (
    pref === 'nonWindowsDefault' ||
    pref === 'windowsConsole' ||
    pref === 'windowsCommunications'
  ) {
    return { type: pref };
  }
  const device = availableDevices.devices.find(d => d.uniqueId === pref);
  if (!device) {
    return device;
  }
  return { type: 'specificDevice', device };
}

export function getEmptyAudioDeviceList(isWindows: boolean): AudioDeviceList {
  let defaults: WindowsDefaultAudioDevices | NonWindowsDefaultAudioDevice;
  if (isWindows) {
    defaults = {
      isWindows: true,
      communicationsDevice: undefined,
      consoleDevice: undefined,
    };
  } else {
    defaults = {
      isWindows: false,
      device: undefined,
    };
  }

  return {
    devices: [],
    defaults,
  };
}

export function getDefaultAudioPreference(isWindows: boolean): AudioDevicePref {
  if (isWindows) {
    return { type: 'windowsCommunications' };
  }
  return { type: 'nonWindowsDefault' };
}
