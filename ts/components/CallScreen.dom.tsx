// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  ReactNode,
  RefObject,
  ComponentProps,
  FocusEvent,
  JSX,
  MouseEvent,
} from 'react';
import {
  useState,
  useRef,
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
  useEffectEvent,
} from 'react';
import lodash from 'lodash';
import { AxoIconButton } from '@signalapp/axo/AxoIconButton';
import { tw } from '@signalapp/axo/tw';
import classNames from 'classnames';
import type { VideoFrameSource } from '@signalapp/ringrtc';
import { tinykeys } from 'tinykeys';
import type {
  BatchUserActionPayloadType,
  PendingUserActionPayloadType,
  SendGroupCallRaiseHandType,
  SendGroupCallReactionType,
  SetLocalAudioType,
  SetLocalVideoType,
  SetRendererCanvasType,
} from '../state/ducks/calling.preload.ts';
import { Avatar, AvatarSize } from './Avatar.dom.tsx';
import { CallingHeader, getCallViewModeIcon } from './CallingHeader.dom.tsx';
import { CallingPreCallInfo, RingMode } from './CallingPreCallInfo.dom.tsx';
import { CallingButton, CallingButtonType } from './CallingButton.dom.tsx';
import { Button, ButtonVariant } from './Button.dom.tsx';
import { CallBackgroundBlur } from './CallBackgroundBlur.dom.tsx';
import type {
  ActiveCallType,
  ActiveCallReactionsType,
  ConversationsByDemuxIdType,
  GroupCallVideoRequest,
} from '../types/Calling.std.ts';
import {
  CALLING_REACTIONS_LIFETIME,
  CallViewMode,
  CallState,
  GroupCallConnectionState,
  GroupCallJoinState,
} from '../types/Calling.std.ts';
import { CallMode } from '../types/CallDisposition.std.ts';
import type { ServiceIdString } from '../types/ServiceId.std.ts';
import { AvatarColors } from '../types/Avatar.std.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import {
  CallingButtonToastsContainer,
  useScreenSharingStoppedToast,
} from './CallingToastManager.dom.tsx';
import { DirectCallRemoteParticipant } from './DirectCallRemoteParticipant.dom.tsx';
import { GroupCallRemoteParticipants } from './GroupCallRemoteParticipants.dom.tsx';
import { CallParticipantCount } from './CallParticipantCount.dom.tsx';
import type { LocalizerType } from '../types/Util.std.ts';
import { NeedsScreenRecordingPermissionsModal } from './NeedsScreenRecordingPermissionsModal.dom.tsx';
import { missingCaseError } from '../util/missingCaseError.std.ts';
import {
  usePresenter,
  useActivateSpeakerViewOnPresenting,
} from '../hooks/useActivateSpeakerViewOnPresenting.std.ts';
import {
  CallingAudioIndicator,
  SPEAKING_LINGER_MS,
} from './CallingAudioIndicator.dom.tsx';
import { getControlOrAltKey } from '../hooks/useKeyboardShortcuts.dom.tsx';
import { useValueAtFixedRate } from '../hooks/useValueAtFixedRate.std.ts';
import { isReconnecting as callingIsReconnecting } from '../util/callingIsReconnecting.std.ts';
import { usePreviousDeprecated } from '../hooks/usePrevious.std.ts';
import {
  CallingToastProvider,
  PersistentCallingToast,
  useCallingToasts,
} from './CallingToast.dom.tsx';
import { Dialog } from 'radix-ui';
import { Spinner } from './Spinner.dom.tsx';
import type { SmartReactionPicker } from '../state/smart/ReactionPicker.dom.tsx';
import {
  CallingRaisedHandsList,
  CallingRaisedHandsListButton,
} from './CallingRaisedHandsList.dom.tsx';
import type { CallReactionBurstType } from './CallReactionBurst.dom.tsx';
import {
  CallReactionBurstProvider,
  useCallReactionBursts,
} from './CallReactionBurst.dom.tsx';
import { isGroupOrAdhocActiveCall } from '../util/isGroupOrAdhocCall.std.ts';
import { assertDev } from '../util/assert.std.ts';
import { CallingPendingParticipants } from './CallingPendingParticipants.dom.tsx';
import type { CallingImageDataCache } from './CallManager.dom.tsx';
import { FunStaticEmoji } from './fun/FunEmoji.dom.tsx';
import {
  BeforeNavigateResponse,
  beforeNavigateService,
} from '../services/BeforeNavigate.std.ts';
import { createLogger } from '../logging/log.std.ts';
import type { SetLocalPreviewContainerType } from '../services/calling.preload.ts';
import type { SizeCallbackType } from '../calling/VideoSupport.preload.ts';
import {
  PIP_MAXIMUM_LOCAL_VIDEO_HEIGHT_MULTIPLIER,
  PIP_MINIMUM_LOCAL_VIDEO_HEIGHT_MULTIPLIER,
} from './CallingPip.dom.tsx';
import type { PropsType as SmartCallingParticipantMenuProps } from '../state/smart/CallingParticipantMenu.preload.tsx';
import { Emoji } from '@signalapp/emoji';
import { CallingStatusIndicatorHandRaised } from './CallingStatusIndicatorHandRaised.dom.tsx';
import { AxoSymbol } from '@signalapp/axo/AxoSymbol';

const { isEqual, noop } = lodash;

const log = createLogger('CallScreen');

export type PropsType = {
  activeCall: ActiveCallType;
  approveUser: (payload: PendingUserActionPayloadType) => void;
  batchUserAction: (payload: BatchUserActionPayloadType) => void;
  cancelPresenting: () => void;
  denyUser: (payload: PendingUserActionPayloadType) => void;
  getGroupCallVideoFrameSource: (demuxId: number) => VideoFrameSource;
  getPresentingSources: () => void;
  groupMembers?: Array<Pick<ConversationType, 'id' | 'firstName' | 'title'>>;
  hangUpActiveCall: (reason: string) => void;
  i18n: LocalizerType;
  imageDataCache: RefObject<CallingImageDataCache | null>;
  isCallLinkAdmin: boolean;
  logBookmark?: () => void;
  me: ConversationType;
  openSystemPreferencesAction: () => unknown;
  readonly renderCallingParticipantMenu: (
    props: SmartCallingParticipantMenuProps
  ) => JSX.Element;
  renderReactionPicker: (
    props: ComponentProps<typeof SmartReactionPicker>
  ) => JSX.Element;
  sendGroupCallRaiseHand: (payload: SendGroupCallRaiseHandType) => void;
  sendGroupCallReaction: (payload: SendGroupCallReactionType) => void;
  setGroupCallVideoRequest: (
    _: Array<GroupCallVideoRequest>,
    speakerHeight: number
  ) => void;
  setLocalAudio: SetLocalAudioType;
  setLocalVideo: SetLocalVideoType;
  setLocalPreviewContainer: (options: SetLocalPreviewContainerType) => void;
  setRendererCanvas: (_: SetRendererCanvasType) => void;
  stickyControls: boolean;
  switchToPresentationView: () => void;
  switchFromPresentationView: () => void;
  toggleCallLinkPendingParticipantModal: (contactId: string) => void;
  toggleParticipants: () => void;
  togglePip: () => void;
  toggleScreenRecordingPermissionsDialog: (open: boolean) => void;
  toggleSelfViewExpanded: () => void;
  toggleSettings: (open: boolean) => void;
  changeCallView: (mode: CallViewMode) => void;
};

const REACTIONS_TOASTS_TRANSITION_FROM = {
  opacity: 0,
};

// How many reactions of the same emoji must occur before a burst.
const REACTIONS_BURST_THRESHOLD = 3;

// Timeframe in which multiple of the same emoji must occur before a burst.
const REACTIONS_BURST_WINDOW = 4000;

// Timeframe after a burst where new reactions of the same emoji are ignored for
// bursting. They are considered part of the recent burst.
const REACTIONS_BURST_TRAILING_WINDOW = 2000;

// Max number of bursts in a short timeframe to avoid overwhelming the user.
const REACTIONS_BURST_MAX_IN_SHORT_WINDOW = 3;
const REACTIONS_BURST_SHORT_WINDOW = 4000;

const LOCAL_PREVIEW_HEIGHT_NORMAL = 80;
const LOCAL_PREVIEW_WIDTH_NORMAL = 106.67;
const LOCAL_PREVIEW_HEIGHT_LARGE = 234;
const LOCAL_PREVIEW_WIDTH_LARGE = 312;

function CallDuration({
  joinedAt,
}: {
  joinedAt: number | null;
}): JSX.Element | null {
  const [acceptedDuration, setAcceptedDuration] = useState<
    number | undefined
  >();

  useEffect(() => {
    if (joinedAt == null) {
      return noop;
    }
    // It's really jumpy with a value of 500ms.
    const interval = setInterval(() => {
      setAcceptedDuration(Date.now() - joinedAt);
    }, 100);
    return clearInterval.bind(null, interval);
  }, [joinedAt]);

  if (acceptedDuration) {
    return <>{renderDuration(acceptedDuration)}</>;
  }
  return null;
}

export function CallScreen({
  activeCall,
  approveUser,
  batchUserAction,
  cancelPresenting,
  changeCallView,
  denyUser,
  getGroupCallVideoFrameSource,
  getPresentingSources,
  groupMembers,
  hangUpActiveCall,
  i18n,
  imageDataCache,
  isCallLinkAdmin,
  logBookmark,
  me,
  openSystemPreferencesAction,
  renderCallingParticipantMenu,
  renderReactionPicker,
  setGroupCallVideoRequest,
  sendGroupCallRaiseHand,
  sendGroupCallReaction,
  setLocalAudio,
  setLocalVideo,
  setLocalPreviewContainer,
  setRendererCanvas,
  stickyControls,
  switchToPresentationView,
  switchFromPresentationView,
  toggleCallLinkPendingParticipantModal,
  toggleParticipants,
  togglePip,
  toggleScreenRecordingPermissionsDialog,
  toggleSelfViewExpanded,
  toggleSettings,
}: PropsType): JSX.Element {
  const {
    conversation,
    hasLocalAudio,
    hasLocalVideo,
    localAudioLevel,
    presentingSource,
    remoteParticipants,
    showNeedsScreenRecordingPermissionsWarning,
    reactions,
  } = activeCall;

  const isSpeaking = useValueAtFixedRate(
    localAudioLevel > 0,
    SPEAKING_LINGER_MS
  );

  useActivateSpeakerViewOnPresenting({
    remoteParticipants,
    switchToPresentationView,
    switchFromPresentationView,
  });

  const toggleAudio = useCallback(() => {
    setLocalAudio({
      enabled: !hasLocalAudio,
    });
  }, [setLocalAudio, hasLocalAudio]);

  const toggleVideo = useCallback(() => {
    setLocalVideo({
      enabled: !hasLocalVideo,
    });
  }, [setLocalVideo, hasLocalVideo]);

  const togglePresenting = useCallback(() => {
    if (presentingSource) {
      cancelPresenting();
    } else {
      getPresentingSources();
    }
  }, [getPresentingSources, presentingSource, cancelPresenting]);

  const hangUp = useCallback(() => {
    hangUpActiveCall('button click');
  }, [hangUpActiveCall]);

  const { showToast: showCallingToast } = useCallingToasts();
  const handleLogBookmark = useMemo(() => {
    if (!logBookmark) {
      return undefined;
    }
    return () => {
      logBookmark();
      showCallingToast({
        key: 'log-bookmark',
        content: 'Marked a problem happening now in logs',
        autoClose: true,
      });
    };
  }, [logBookmark, showCallingToast]);

  const localPreviewRef = useRef<HTMLDivElement | null>(null);
  const lonelyCallPreviewRef = useRef<HTMLDivElement | null>(null);

  const [localPreviewHeight, setLocalPreviewHeight] = useState(
    activeCall.selfViewExpanded
      ? LOCAL_PREVIEW_HEIGHT_LARGE
      : LOCAL_PREVIEW_HEIGHT_NORMAL
  );
  const [localPreviewWidth, setLocalPreviewWidth] = useState(
    activeCall.selfViewExpanded
      ? LOCAL_PREVIEW_WIDTH_LARGE
      : LOCAL_PREVIEW_WIDTH_NORMAL
  );

  const reactButtonRef = useRef<null | HTMLDivElement>(null);
  const reactionPickerRef = useRef<null | HTMLDivElement>(null);
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const toggleReactionPicker = useCallback(() => {
    setShowReactionPicker(prevValue => !prevValue);
  }, [setShowReactionPicker]);

  const [showRaisedHandsList, setShowRaisedHandsList] = useState(false);
  const toggleRaisedHandsList = useCallback(() => {
    setShowRaisedHandsList(prevValue => !prevValue);
  }, []);

  const [controlsHover, setControlsHover] = useState(false);
  const onControlsMouseEnter = useCallback(() => {
    setControlsHover(true);
  }, [setControlsHover]);

  const onControlsMouseLeave = useCallback(() => {
    setControlsHover(false);
  }, [setControlsHover]);

  const [controlsKeyboardFocus, setControlsKeyboardFocus] = useState(false);
  const onControlsFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    setControlsKeyboardFocus(event.target.matches(':focus-visible'));
  }, []);

  const onControlsBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget)
    ) {
      return;
    }
    setControlsKeyboardFocus(false);
  }, []);

  const [showControls, setShowControls] = useState(true);
  useEffect(() => {
    if (
      !showControls ||
      showReactionPicker ||
      stickyControls ||
      controlsHover ||
      controlsKeyboardFocus
    ) {
      return noop;
    }
    const timer = setTimeout(() => {
      setShowControls(false);
    }, 5000);
    return clearTimeout.bind(null, timer);
  }, [
    showControls,
    showReactionPicker,
    stickyControls,
    controlsHover,
    controlsKeyboardFocus,
  ]);
  useEffect(() => {
    const name = 'CallScreen';
    const callback = async () => {
      togglePip();
      return BeforeNavigateResponse.MadeChanges;
    };
    beforeNavigateService.registerCallback({
      callback,
      name,
    });
    return () => {
      beforeNavigateService.unregisterCallback({
        callback,
        name,
      });
    };
  }, [togglePip]);

  const [selfViewHover, setSelfViewHover] = useState(false);
  const onSelfViewMouseEnter = useCallback(() => {
    setSelfViewHover(true);
  }, [setSelfViewHover]);

  const onSelfViewMouseLeave = useCallback(() => {
    setSelfViewHover(false);
  }, [setSelfViewHover]);

  const [showSelfViewControls, setShowSelfViewControls] = useState(false);
  useEffect(() => {
    if (selfViewHover) {
      // oxlint-disable-next-line react/set-state-in-effect
      setShowSelfViewControls(true);
      return;
    }

    const timer = setTimeout(() => {
      setShowSelfViewControls(false);
    }, 2000);
    return clearTimeout.bind(null, timer);
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    showSelfViewControls,
    setShowSelfViewControls,
    selfViewHover,
  ]);

  // Let the react button toggle the picker instead of Radix closing it first
  const handleReactionPickerPointerDownOutside = useCallback((event: Event) => {
    const { target } = event;
    if (target instanceof Node && reactButtonRef.current?.contains(target)) {
      event.preventDefault();
    }
  }, []);

  useScreenSharingStoppedToast({ activeCall, i18n });
  useViewModeChangedToast({ activeCall, i18n });

  const currentPresenter = remoteParticipants.find(
    participant => participant.presenting
  );

  const hasRemoteVideo = remoteParticipants.some(
    remoteParticipant => remoteParticipant.hasRemoteVideo
  );

  const isSendingVideo = hasLocalVideo || presentingSource;
  const isReconnecting: boolean = callingIsReconnecting(activeCall);

  let isRinging: boolean;
  let hasCallStarted: boolean;
  let isConnecting: boolean;
  let isConnected: boolean;
  let participantCount: number;
  let conversationsByDemuxId: ConversationsByDemuxIdType;
  let localDemuxId: number | undefined;

  switch (activeCall.callMode) {
    case CallMode.Direct: {
      isConnecting = activeCall.callState === CallState.Prering;
      isRinging = activeCall.callState === CallState.Ringing;
      hasCallStarted =
        activeCall.callState !== CallState.Prering &&
        activeCall.callState !== CallState.Ringing;
      isConnected = activeCall.callState === CallState.Accepted;
      participantCount = isConnected ? 2 : 0;
      conversationsByDemuxId = new Map();
      break;
    }
    case CallMode.Group:
    case CallMode.Adhoc:
      isRinging =
        activeCall.outgoingRing &&
        !activeCall.remoteParticipants.length &&
        // oxlint-disable-next-line typescript/no-non-null-assertion
        !(groupMembers?.length === 1 && groupMembers[0]!.id === me.id);
      hasCallStarted = activeCall.joinState !== GroupCallJoinState.NotJoined;
      participantCount = activeCall.remoteParticipants.length + 1;
      conversationsByDemuxId = activeCall.conversationsByDemuxId;
      localDemuxId = activeCall.localDemuxId;

      isConnected =
        activeCall.connectionState === GroupCallConnectionState.Connected;
      isConnecting =
        activeCall.connectionState === GroupCallConnectionState.Connecting;
      break;
    default:
      throw missingCaseError(activeCall);
  }

  const pendingParticipants =
    activeCall.callMode === CallMode.Adhoc && isCallLinkAdmin
      ? activeCall.pendingParticipants
      : [];

  let lonelyInCallNode: ReactNode;
  let localPreviewNode: ReactNode;

  const raisedHands = isGroupOrAdhocActiveCall(activeCall)
    ? activeCall.raisedHands
    : undefined;

  // This is the value of our hand raised as seen by remote clients. We should prefer
  // to use it in UI so the user understands what remote clients see.
  const syncedLocalHandRaised = isHandRaised(raisedHands, localDemuxId);

  const isOnlyHandRaisedMine = Boolean(
    syncedLocalHandRaised && raisedHands && raisedHands.size === 1
  );
  const myRaisedHandOrder =
    syncedLocalHandRaised && localDemuxId !== undefined && raisedHands
      ? [...raisedHands.values()].indexOf(localDemuxId)
      : undefined;

  const isLonelyInCall = !activeCall.remoteParticipants.length;
  const isAudioOnly = !hasLocalVideo && !hasRemoteVideo;

  const controlsFadedOut = !showControls && !isAudioOnly && isConnected;
  const controlsFadeClass = classNames({
    'module-ongoing-call__controls': true,
    'module-ongoing-call__controls--fadeIn':
      (showControls || isAudioOnly) && !isConnected,
    'module-ongoing-call__controls--fadeOut': controlsFadedOut,
  });

  const handlePreviewClick = useCallback(
    (event?: MouseEvent) => {
      event?.preventDefault();
      event?.stopPropagation();

      toggleSelfViewExpanded();
    },
    [toggleSelfViewExpanded]
  );

  const handleSize = useCallback(
    (size: Parameters<SizeCallbackType>[0]) => {
      const ratio = size.width / size.height;

      const newLocalPreviewWidth = localPreviewHeight * ratio;
      if (
        newLocalPreviewWidth !== localPreviewWidth &&
        ratio >= PIP_MINIMUM_LOCAL_VIDEO_HEIGHT_MULTIPLIER &&
        ratio <= PIP_MAXIMUM_LOCAL_VIDEO_HEIGHT_MULTIPLIER
      ) {
        setLocalPreviewWidth(newLocalPreviewWidth);
      }
    },
    [localPreviewHeight, localPreviewWidth, setLocalPreviewWidth]
  );

  useLayoutEffect(() => {
    if (!isSendingVideo) {
      return;
    }
    if (isLonelyInCall && !lonelyCallPreviewRef.current) {
      return;
    }
    if (!isLonelyInCall && !localPreviewRef.current) {
      return;
    }

    if (lonelyCallPreviewRef.current) {
      setLocalPreviewContainer({
        container: lonelyCallPreviewRef.current,
        sizeCallback: undefined,
      });
    }
    if (localPreviewRef.current) {
      setLocalPreviewContainer({
        container: localPreviewRef.current,
        sizeCallback: handleSize,
      });
    }
  }, [isSendingVideo, handleSize, isLonelyInCall, setLocalPreviewContainer]);

  const { selfViewExpanded } = activeCall;
  const previousSelfViewExpanded = usePreviousDeprecated(
    selfViewExpanded,
    selfViewExpanded
  );
  useLayoutEffect(() => {
    if (selfViewExpanded === previousSelfViewExpanded) {
      return;
    }

    const existingAspectRatio = localPreviewWidth / localPreviewHeight;
    if (selfViewExpanded) {
      // oxlint-disable-next-line react/set-state-in-effect
      setLocalPreviewHeight(LOCAL_PREVIEW_HEIGHT_LARGE);
      setLocalPreviewWidth(LOCAL_PREVIEW_HEIGHT_LARGE * existingAspectRatio);
    } else {
      setLocalPreviewHeight(LOCAL_PREVIEW_HEIGHT_NORMAL);
      setLocalPreviewWidth(LOCAL_PREVIEW_HEIGHT_NORMAL * existingAspectRatio);
    }
  }, [
    localPreviewHeight,
    localPreviewWidth,
    previousSelfViewExpanded,
    selfViewExpanded,
    setLocalPreviewHeight,
    setLocalPreviewWidth,
  ]);

  if (isLonelyInCall) {
    lonelyInCallNode = (
      <div
        className={classNames(
          'module-ongoing-call__local-preview-fullsize',
          presentingSource &&
            'module-ongoing-call__local-preview-fullsize--presenting'
        )}
      >
        {isSendingVideo ? (
          <div
            className="module-ongoing-call__local-preview-container"
            ref={lonelyCallPreviewRef}
          />
        ) : (
          <CallBackgroundBlur avatarUrl={me.avatarUrl}>
            <div className="module-calling__spacer module-calling__camera-is-off-spacer" />
            <div className="module-calling__camera-is-off">
              {i18n('icu:calling__your-video-is-off')}
            </div>
          </CallBackgroundBlur>
        )}
      </div>
    );
  } else {
    const innerPreviewNode = isSendingVideo ? (
      <div
        className={classNames(
          'module-ongoing-call__local-preview__video',
          presentingSource &&
            'module-ongoing-call__local-preview__video--presenting'
        )}
        ref={localPreviewRef}
      />
    ) : (
      <CallBackgroundBlur
        className="module-ongoing-call__local-preview__background"
        avatarUrl={me.avatarUrl}
      >
        <Avatar
          avatarPlaceholderGradient={me.avatarPlaceholderGradient}
          avatarUrl={me.avatarUrl}
          badge={undefined}
          color={me.color || AvatarColors[0]}
          hasAvatar={me.hasAvatar}
          noteToSelf={false}
          conversationType="direct"
          i18n={i18n}
          phoneNumber={me.phoneNumber}
          profileName={me.profileName}
          title={me.title}
          size={AvatarSize.FORTY}
        />
      </CallBackgroundBlur>
    );
    localPreviewNode = (
      // Keyboard shortcuts are available for this gesture, no need for keyboard support
      // oxlint-disable-next-line jsx-a11y/no-static-element-interactions, jsx-a11y/click-events-have-key-events
      <div
        className={classNames(
          'module-ongoing-call__local-preview',
          'module-ongoing-call__local-preview--active',
          activeCall.selfViewExpanded
            ? 'module-ongoing-call__local-preview--expanded'
            : undefined,
          controlsFadedOut
            ? 'module-ongoing-call__local-preview--controls-hidden'
            : undefined
        )}
        style={{
          height: `${localPreviewHeight}px`,
          width: `${localPreviewWidth}px`,
        }}
        onMouseEnter={onSelfViewMouseEnter}
        onMouseLeave={onSelfViewMouseLeave}
        onClick={handlePreviewClick}
      >
        {innerPreviewNode}
        {!isSendingVideo && (
          <div
            className={classNames(
              'CallingStatusIndicator',
              'CallingStatusIndicator--NoVideo',
              !showSelfViewControls
                ? 'module-ongoing-call__controls--fadeIn'
                : undefined,
              showSelfViewControls
                ? 'module-ongoing-call__controls--fadeOut'
                : undefined
            )}
          >
            <AxoSymbol.Icon
              size={16}
              symbol="videocamera-slash-fill"
              label={null}
            />
          </div>
        )}
        {!isConnecting && (
          <CallingAudioIndicator
            hasAudio={hasLocalAudio}
            audioLevel={localAudioLevel}
            shouldShowSpeaking={isSpeaking}
          />
        )}
        <div
          className={classNames(
            'CallingButton__Button--self-view',
            showSelfViewControls
              ? 'module-ongoing-call__controls--fadeIn'
              : undefined,
            !showSelfViewControls
              ? 'module-ongoing-call__controls--fadeOut'
              : undefined,
            !activeCall.selfViewExpanded
              ? 'CallingButton__Button--self-view-normal'
              : undefined
          )}
        >
          <CallingButton
            buttonType={
              activeCall.selfViewExpanded
                ? CallingButtonType.MINIMIZE
                : CallingButtonType.MAXIMIZE
            }
            i18n={i18n}
            onClick={handlePreviewClick}
            tooltipSide="bottom"
          />
        </div>
        {myRaisedHandOrder !== undefined && (
          <CallingStatusIndicatorHandRaised
            isOnlyHandRaised={isOnlyHandRaisedMine}
            raisedHandOrder={myRaisedHandOrder}
          />
        )}
      </div>
    );
  }

  let videoButtonType: CallingButtonType;
  if (presentingSource) {
    videoButtonType = CallingButtonType.VIDEO_DISABLED;
  } else if (hasLocalVideo) {
    videoButtonType = CallingButtonType.VIDEO_ON;
  } else {
    videoButtonType = CallingButtonType.VIDEO_OFF;
  }

  const audioButtonType = hasLocalAudio
    ? CallingButtonType.AUDIO_ON
    : CallingButtonType.AUDIO_OFF;

  const isGroupCall = isGroupOrAdhocActiveCall(activeCall);

  let presentingButtonType: CallingButtonType;
  if (presentingSource) {
    presentingButtonType = CallingButtonType.PRESENTING_ON;
  } else if (currentPresenter) {
    presentingButtonType = CallingButtonType.PRESENTING_DISABLED;
  } else {
    presentingButtonType = CallingButtonType.PRESENTING_OFF;
  }

  // Don't call setLocalHandRaised because it only sets local state. Instead call
  // toggleRaiseHand() which will set ringrtc state and call setLocalHandRaised.
  const [localHandRaised, setLocalHandRaised] = useState<boolean>(
    syncedLocalHandRaised
  );
  const previousLocalHandRaised = usePreviousDeprecated(
    localHandRaised,
    localHandRaised
  );
  const toggleRaiseHand = useCallback(
    (raise?: boolean) => {
      const nextValue = raise ?? !localHandRaised;
      if (nextValue === previousLocalHandRaised) {
        return;
      }

      setLocalHandRaised(nextValue);
      // It's possible that the ringrtc call can fail due to flaky network connection.
      // In that case, local and remote state (localHandRaised and raisedHands) can
      // get out of sync. The user might need to manually toggle raise hand to get to
      // a coherent state. It would be nice if this returned a Promise (but it doesn't)
      sendGroupCallRaiseHand({
        conversationId: conversation.id,
        raise: nextValue,
      });
    },
    [
      localHandRaised,
      previousLocalHandRaised,
      conversation.id,
      sendGroupCallRaiseHand,
    ]
  );

  let raiseHandButtonType: CallingButtonType | undefined;
  let reactButtonType: CallingButtonType | undefined;
  if (isGroupCall) {
    raiseHandButtonType = localHandRaised
      ? CallingButtonType.RAISE_HAND_ON
      : CallingButtonType.RAISE_HAND_OFF;
    reactButtonType = showReactionPicker
      ? CallingButtonType.REACT_ON
      : CallingButtonType.REACT_OFF;
  }

  const renderRaisedHandsToast = useCallback(
    (demuxIds: Array<number>) => {
      const names: Array<string> = [];
      let isYourHandRaised = false;
      for (const demuxId of demuxIds) {
        if (demuxId === localDemuxId) {
          isYourHandRaised = true;
          continue;
        }

        const handConversation = conversationsByDemuxId.get(demuxId);
        if (!handConversation) {
          continue;
        }

        names.push(handConversation.title);
      }

      const count = names.length;
      const name = names[0] ?? '';
      const otherName = names[1] ?? '';

      let message: string;
      let buttonOverride: JSX.Element | undefined;
      switch (count) {
        case 0:
          return undefined;
        case 1:
          if (isYourHandRaised) {
            message = i18n('icu:CallControls__RaiseHandsToast--you');
            buttonOverride = (
              <button
                className="CallingRaisedHandsToasts__Link"
                onClick={() => toggleRaiseHand(false)}
                type="button"
              >
                {i18n('icu:CallControls__RaiseHands--lower')}
              </button>
            );
          } else {
            message = i18n('icu:CallControls__RaiseHandsToast--one', {
              name,
            });
          }
          break;
        case 2:
          if (isYourHandRaised) {
            message = i18n('icu:CallControls__RaiseHandsToast--you-and-one', {
              otherName,
            });
          } else {
            message = i18n('icu:CallControls__RaiseHandsToast--two', {
              name,
              otherName,
            });
          }
          break;
        default: {
          const overflowCount = count - 2;
          if (isYourHandRaised) {
            message = i18n('icu:CallControls__RaiseHandsToast--you-and-more', {
              otherName,
              overflowCount,
            });
          } else {
            message = i18n('icu:CallControls__RaiseHandsToast--more', {
              name: names[0] ?? '',
              otherName,
              overflowCount,
            });
          }
        }
      }
      return (
        <div className="CallingRaisedHandsToast__Content">
          <span className="CallingRaisedHandsToast__HandIcon" />
          {message}
          {buttonOverride || (
            <button
              className="CallingRaisedHandsToasts__Link"
              onClick={() => setShowRaisedHandsList(true)}
              type="button"
            >
              {i18n('icu:CallControls__RaiseHands--open-queue')}
            </button>
          )}
        </div>
      );
    },
    [i18n, localDemuxId, conversationsByDemuxId, toggleRaiseHand]
  );

  const raisedHandsCount: number = raisedHands?.size ?? 0;

  const callStatus: ReactNode | string = useMemo(() => {
    if (isConnecting) {
      return i18n('icu:outgoingCallConnecting');
    }
    if (isRinging) {
      return i18n('icu:outgoingCallRinging');
    }
    if (isReconnecting) {
      return i18n('icu:callReconnecting');
    }
    if (isGroupCall) {
      return (
        <CallParticipantCount
          callMode={activeCall.callMode}
          i18n={i18n}
          participantCount={participantCount}
          toggleParticipants={toggleParticipants}
        />
      );
    }
    if (isConnected && activeCall.callMode === CallMode.Direct) {
      return <CallDuration joinedAt={activeCall.joinedAt} />;
    }
    if (hasLocalVideo) {
      return i18n('icu:ContactListItem__menu__video-call');
    }
    if (hasLocalAudio) {
      return i18n('icu:CallControls__InfoDisplay--audio-call');
    }
    return null;
  }, [
    i18n,
    isConnecting,
    isRinging,
    isConnected,
    activeCall.callMode,
    activeCall.joinedAt,
    isReconnecting,
    isGroupCall,
    participantCount,
    hasLocalVideo,
    hasLocalAudio,
    toggleParticipants,
  ]);

  const onHangUpActiveCallShortcut = useEffectEvent((event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    hangUpActiveCall('Keyboard shortcut');
  });

  const onToggleVideoShortcut = useEffectEvent((event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    toggleVideo();
    setShowControls(true);
  });

  const onToggleAudioShortcut = useEffectEvent((event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    toggleAudio();
    setShowControls(true);
  });

  const onToggleRaiseHandShortcut = useEffectEvent((event: KeyboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    toggleRaiseHand();
    setShowControls(true);
  });

  const onToggleSelfViewExpandedShortcut = useEffectEvent(
    (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      toggleSelfViewExpanded();
    }
  );

  useEffect(() => {
    const ControlOrAlt = getControlOrAltKey();
    return tinykeys(window, {
      [`${ControlOrAlt}+Shift+E`]: onHangUpActiveCallShortcut,
      'Shift+V': onToggleVideoShortcut,
      'Shift+M': onToggleAudioShortcut,
      'Shift+H': onToggleRaiseHandShortcut,
      'Shift+P': onToggleSelfViewExpandedShortcut,
    });
  }, []);

  let remoteParticipantsElement: ReactNode;
  switch (activeCall.callMode) {
    case CallMode.Direct: {
      assertDev(
        conversation.type === 'direct',
        'direct call must have direct conversation'
      );
      remoteParticipantsElement = hasCallStarted ? (
        <>
          <CallBackgroundBlur avatarUrl={conversation.avatarUrl} darken>
            <div>
              <Avatar
                avatarPlaceholderGradient={
                  conversation.avatarPlaceholderGradient
                }
                avatarUrl={conversation.avatarUrl}
                badge={undefined}
                color={conversation.color || AvatarColors[0]}
                noteToSelf={false}
                conversationType={conversation.type}
                i18n={i18n}
                phoneNumber={conversation.phoneNumber}
                profileName={conversation.profileName}
                title={conversation.title}
                size={AvatarSize.EIGHTY}
              />
            </div>
          </CallBackgroundBlur>
          <DirectCallRemoteParticipant
            conversation={conversation}
            hasRemoteVideo={hasRemoteVideo}
            handleSize={noop}
            i18n={i18n}
            isReconnecting={isReconnecting}
            setRendererCanvas={setRendererCanvas}
          />
        </>
      ) : (
        <div className="module-ongoing-call__direct-call-ringing-spacer">
          <CallBackgroundBlur avatarUrl={conversation.avatarUrl} darken />
        </div>
      );
      break;
    }
    case CallMode.Group:
    case CallMode.Adhoc:
      remoteParticipantsElement = (
        <GroupCallRemoteParticipants
          callConversationId={conversation.id}
          callViewMode={activeCall.viewMode}
          getGroupCallVideoFrameSource={getGroupCallVideoFrameSource}
          imageDataCache={imageDataCache}
          i18n={i18n}
          joinedAt={activeCall.joinedAt}
          remoteParticipants={activeCall.remoteParticipants}
          setGroupCallVideoRequest={setGroupCallVideoRequest}
          remoteAudioLevels={activeCall.remoteAudioLevels}
          renderCallingParticipantMenu={renderCallingParticipantMenu}
          isCallReconnecting={isReconnecting}
          onClickRaisedHand={
            raisedHandsCount > 0
              ? () => setShowRaisedHandsList(true)
              : undefined
          }
        />
      );
      break;
    default:
      throw missingCaseError(activeCall);
  }

  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      className={classNames(
        'module-calling__container',
        activeCall.callMode === CallMode.Direct &&
          'module-ongoing-call__container--direct',
        !hasCallStarted && 'module-ongoing-call__container--call-not-started',
        { 'module-ongoing-call__container--hide-controls': !showControls },
        'dark-theme'
      )}
      onFocus={() => {
        setShowControls(true);
      }}
      onMouseMove={() => {
        setShowControls(true);
      }}
      role="group"
    >
      {isReconnecting ? (
        <PersistentCallingToast>
          <span className="CallingToast__reconnecting">
            <Spinner svgSize="small" size="16px" />
            {i18n('icu:callReconnecting')}
          </span>
        </PersistentCallingToast>
      ) : null}

      {isLonelyInCall && !isRinging ? (
        <PersistentCallingToast>
          {i18n('icu:calling__in-this-call--zero')}
        </PersistentCallingToast>
      ) : null}

      {currentPresenter ? (
        <PersistentCallingToast>
          {i18n('icu:calling__presenting--person-ongoing', {
            name: currentPresenter.title,
          })}
        </PersistentCallingToast>
      ) : null}

      {showNeedsScreenRecordingPermissionsWarning ? (
        <NeedsScreenRecordingPermissionsModal
          toggleScreenRecordingPermissionsDialog={
            toggleScreenRecordingPermissionsDialog
          }
          i18n={i18n}
          openSystemPreferencesAction={openSystemPreferencesAction}
        />
      ) : null}
      <div
        className={controlsFadeClass}
        onMouseEnter={onControlsMouseEnter}
        onMouseLeave={onControlsMouseLeave}
        onFocus={onControlsFocus}
        onBlur={onControlsBlur}
      >
        <CallingHeader
          callViewMode={activeCall.viewMode}
          changeCallView={changeCallView}
          i18n={i18n}
          isGroupCall={isGroupCall}
          isTooltipDisabled={controlsFadedOut}
          participantCount={participantCount}
          togglePip={togglePip}
          toggleSettings={toggleSettings}
        />
      </div>
      {handleLogBookmark && (
        <div
          className={classNames(
            controlsFadeClass,
            tw('absolute inset-s-4 bottom-4', '[&_button]:text-placeholder')
          )}
          onMouseEnter={onControlsMouseEnter}
          onMouseLeave={onControlsMouseLeave}
          onFocus={onControlsFocus}
          onBlur={onControlsBlur}
        >
          <AxoIconButton.Root
            variant="implied-secondary"
            size="sm"
            symbol="error-circle"
            label="Mark call problem in logs (internal)"
            tooltip={{ disabled: controlsFadedOut }}
            onClick={handleLogBookmark}
          />
        </div>
      )}
      {(isConnecting || isRinging) && (
        <>
          <div className="module-CallingPreCallInfo-spacer" />
          <CallingPreCallInfo
            conversation={conversation}
            groupMembers={groupMembers}
            i18n={i18n}
            isConnecting={isConnecting}
            me={me}
            ringMode={RingMode.IsRinging}
          />
        </>
      )}
      {remoteParticipantsElement}
      {lonelyInCallNode}
      {raisedHands && (
        <>
          <CallingRaisedHandsListButton
            i18n={i18n}
            syncedLocalHandRaised={syncedLocalHandRaised}
            raisedHandsCount={raisedHandsCount}
            onClick={toggleRaisedHandsList}
          />
          {showRaisedHandsList && raisedHandsCount > 0 && (
            <CallingRaisedHandsList
              i18n={i18n}
              onClose={() => setShowRaisedHandsList(false)}
              onLowerMyHand={() => {
                toggleRaiseHand(false);
                setShowRaisedHandsList(false);
              }}
              localDemuxId={localDemuxId}
              conversationsByDemuxId={conversationsByDemuxId}
              raisedHands={raisedHands}
              localHandRaised={syncedLocalHandRaised}
            />
          )}
        </>
      )}
      <CallingReactionsToastsContainer
        reactions={reactions}
        conversationsByDemuxId={conversationsByDemuxId}
        localDemuxId={localDemuxId}
        i18n={i18n}
      />
      <CallingButtonToastsContainer
        hasLocalAudio={hasLocalAudio}
        outgoingRing={undefined}
        raisedHands={raisedHands}
        renderRaisedHandsToast={renderRaisedHandsToast}
        handleLowerHand={() => toggleRaiseHand(false)}
        suggestLowerHand={
          isGroupOrAdhocActiveCall(activeCall)
            ? activeCall.suggestLowerHand
            : false
        }
        isHandRaised={localHandRaised}
        mutedBy={
          isGroupOrAdhocActiveCall(activeCall) ? activeCall.mutedBy : undefined
        }
        observedRemoteMute={
          isGroupOrAdhocActiveCall(activeCall)
            ? activeCall.observedRemoteMute
            : undefined
        }
        conversationsByDemuxId={conversationsByDemuxId}
        i18n={i18n}
      />
      {isCallLinkAdmin ? (
        <CallingPendingParticipants
          i18n={i18n}
          participants={pendingParticipants}
          approveUser={approveUser}
          batchUserAction={batchUserAction}
          denyUser={denyUser}
          toggleCallLinkPendingParticipantModal={
            toggleCallLinkPendingParticipantModal
          }
        />
      ) : null}
      {activeCall.callMode === CallMode.Direct && (
        <div
          className={classNames(
            'module-ongoing-call__direct-call-speaking-indicator',
            activeCall.selfViewExpanded
              ? 'module-ongoing-call__direct-call-speaking-indicator--self-view-expanded'
              : undefined,
            activeCall.selfViewExpanded && controlsFadedOut
              ? 'module-ongoing-call__direct-call-speaking-indicator--expanded-no-controls'
              : undefined
          )}
        >
          <CallingAudioIndicator
            hasAudio={activeCall.hasRemoteAudio}
            audioLevel={activeCall.remoteAudioLevel}
            shouldShowSpeaking={activeCall.remoteAudioLevel > 0}
          />
        </div>
      )}
      {localPreviewNode}
      {/* We set flex direction to row-reverse to render outward from local preview */}
      <div className="module-ongoing-call__footer">
        <div className="module-calling__spacer CallControls__OuterSpacer" />
        <div
          className={classNames(
            'CallControls',
            'module-ongoing-call__footer__actions',
            controlsFadeClass
          )}
          onFocus={onControlsFocus}
          onBlur={onControlsBlur}
        >
          <div className="CallControls__InfoDisplay">
            <div className="CallControls__CallTitle">{conversation.title}</div>
            <div className="CallControls__Status">{callStatus}</div>
          </div>

          <Dialog.Root
            open={showReactionPicker}
            onOpenChange={setShowReactionPicker}
            modal={false}
          >
            {/* No portal: the container is positioned by CallScreen's CSS */}
            <Dialog.Content
              asChild
              aria-describedby={undefined}
              // ReactionPicker manages its own focus
              onOpenAutoFocus={event => event.preventDefault()}
              onCloseAutoFocus={event => event.preventDefault()}
              onFocusOutside={event => event.preventDefault()}
              onPointerDownOutside={handleReactionPickerPointerDownOutside}
            >
              <div className="CallControls__ReactionPickerContainer">
                <Dialog.Title className={tw('sr-only')}>
                  {i18n('icu:calling__button--react')}
                </Dialog.Title>
                {renderReactionPicker({
                  ref: reactionPickerRef,
                  onClose: () => setShowReactionPicker(false),
                  onPick: emoji => {
                    setShowReactionPicker(false);
                    sendGroupCallReaction({
                      callMode: activeCall.callMode,
                      conversationId: conversation.id,
                      value: emoji,
                    });
                  },
                })}
              </div>
            </Dialog.Content>
          </Dialog.Root>

          <div className="CallControls__ButtonContainer">
            <CallingButton
              buttonType={videoButtonType}
              i18n={i18n}
              isTooltipDisabled={controlsFadedOut}
              onMouseEnter={onControlsMouseEnter}
              onMouseLeave={onControlsMouseLeave}
              onClick={toggleVideo}
            />
            <CallingButton
              buttonType={audioButtonType}
              i18n={i18n}
              isTooltipDisabled={controlsFadedOut}
              onMouseEnter={onControlsMouseEnter}
              onMouseLeave={onControlsMouseLeave}
              onClick={toggleAudio}
            />
            {raiseHandButtonType && (
              <CallingButton
                buttonType={raiseHandButtonType}
                i18n={i18n}
                isTooltipDisabled={controlsFadedOut}
                onMouseEnter={onControlsMouseEnter}
                onMouseLeave={onControlsMouseLeave}
                onClick={() => toggleRaiseHand()}
              />
            )}
            <CallingButton
              buttonType={presentingButtonType}
              i18n={i18n}
              isTooltipDisabled={controlsFadedOut}
              onMouseEnter={onControlsMouseEnter}
              onMouseLeave={onControlsMouseLeave}
              onClick={togglePresenting}
            />
            {reactButtonType && (
              <div ref={reactButtonRef}>
                <CallingButton
                  buttonType={reactButtonType}
                  i18n={i18n}
                  isTooltipDisabled={controlsFadedOut}
                  onMouseEnter={onControlsMouseEnter}
                  onMouseLeave={onControlsMouseLeave}
                  onClick={toggleReactionPicker}
                />
              </div>
            )}
          </div>
          <div
            className="CallControls__JoinLeaveButtonContainer"
            onMouseEnter={onControlsMouseEnter}
            onMouseLeave={onControlsMouseLeave}
          >
            <Button
              className="CallControls__JoinLeaveButton CallControls__JoinLeaveButton--hangup"
              onClick={hangUp}
              variant={ButtonVariant.Destructive}
            >
              {isGroupCall
                ? i18n('icu:CallControls__JoinLeaveButton--hangup-group')
                : i18n('icu:CallControls__JoinLeaveButton--hangup-1-1')}
            </Button>
          </div>
        </div>
        <div className="module-calling__spacer CallControls__OuterSpacer" />
      </div>
    </div>
  );
}

function renderDuration(ms: number): string {
  const secs = Math.floor((ms / 1000) % 60)
    .toString()
    .padStart(2, '0');
  const mins = Math.floor((ms / 60000) % 60)
    .toString()
    .padStart(2, '0');
  const hours = Math.floor(ms / 3600000);
  if (hours > 0) {
    return `${hours}:${mins}:${secs}`;
  }
  return `${mins}:${secs}`;
}

function useViewModeChangedToast({
  activeCall,
  i18n,
}: {
  activeCall: ActiveCallType;
  i18n: LocalizerType;
}): void {
  const { viewMode } = activeCall;
  const previousViewMode = usePreviousDeprecated(viewMode, viewMode);
  const presenterAci = usePresenter(activeCall.remoteParticipants);

  const VIEW_MODE_CHANGED_TOAST_KEY = 'view-mode-changed';
  const { showToast, hideToast } = useCallingToasts();

  useEffect(() => {
    if (viewMode !== previousViewMode) {
      if (
        // If this is an automated change to presentation mode, don't show toast
        viewMode === CallViewMode.Presentation ||
        // if this is an automated change away from presentation mode, don't show toast
        (previousViewMode === CallViewMode.Presentation && !presenterAci)
      ) {
        return;
      }

      hideToast(VIEW_MODE_CHANGED_TOAST_KEY);
      showToast({
        key: VIEW_MODE_CHANGED_TOAST_KEY,
        content: (
          <div>
            <AxoSymbol.InlineGlyph
              symbol={getCallViewModeIcon(viewMode)}
              label={null}
            />
            &nbsp;&nbsp;
            {i18n('icu:calling__view_mode--updated')}
          </div>
        ),
        autoClose: true,
      });
    }
  }, [
    showToast,
    hideToast,
    i18n,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    activeCall,
    viewMode,
    previousViewMode,
    presenterAci,
  ]);
}

type CallingReactionsToastsType = {
  reactions: ActiveCallReactionsType | undefined;
  conversationsByDemuxId: Map<number, ConversationType>;
  localDemuxId: number | undefined;
  i18n: LocalizerType;
};

type UseReactionsToastType = CallingReactionsToastsType & {
  showBurst: (toast: CallReactionBurstType) => string;
};

function useReactionsToast(props: UseReactionsToastType): void {
  const { reactions, conversationsByDemuxId, localDemuxId, i18n, showBurst } =
    props;
  const ourServiceId: ServiceIdString | undefined = localDemuxId
    ? conversationsByDemuxId.get(localDemuxId)?.serviceId
    : undefined;

  const [previousReactions, setPreviousReactions] = useState<
    ActiveCallReactionsType | undefined
  >(undefined);
  const reactionsShown = useRef<
    Map<
      string,
      {
        value: Emoji;
        originalValue: Emoji;
        isBursted: boolean;
        expireAt: number;
        demuxId: number;
      }
    >
  >(new Map());
  const burstsShown = useRef<Map<Emoji | Emoji.Variant, number>>(new Map());
  const { showToast } = useCallingToasts();

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect react/no-deriving-state-in-effects
    setPreviousReactions(reactions);
  }, [reactions]);

  useEffect(() => {
    if (!reactions || isEqual(reactions, previousReactions)) {
      return;
    }

    const time = Date.now();
    let anyReactionWasShown = false;
    reactions.forEach(({ timestamp, demuxId, value }) => {
      const conversation = conversationsByDemuxId.get(demuxId);
      if (!conversation) {
        return;
      }

      const key = `reactions-${timestamp}-${demuxId}`;

      if (!Emoji.isEmoji(value)) {
        log.error(
          `Expected a valid emoji value, got ${Emoji.getDebugLabel(value)}`
        );
        return;
      }

      showToast({
        key,
        onlyShowOnce: true,
        autoClose: true,
        content: (
          <span className="CallingReactionsToasts__reaction">
            <FunStaticEmoji
              role="img"
              aria-label={Emoji.getDisplayLabel(value)}
              size={28}
              emoji={Emoji.ignorePreferredSkinTone(value)}
            />
            {demuxId === localDemuxId ||
            (ourServiceId && conversation?.serviceId === ourServiceId)
              ? i18n('icu:CallingReactions--me')
              : conversation?.title}
          </span>
        ),
      });

      // Track shown reactions for burst purposes. Skip if it's already tracked.
      if (reactionsShown.current.has(key)) {
        return;
      }

      // If there's a recent burst for this emoji, treat it as part of that burst.
      const recentBurstTime = burstsShown.current.get(value);
      const isBursted = !!(
        recentBurstTime &&
        recentBurstTime + REACTIONS_BURST_TRAILING_WINDOW > time
      );
      // Normalize skin tone emoji to calculate burst threshold, but save original
      // value to show in the burst animation
      const emojiParent = Emoji.getParent(value);
      reactionsShown.current.set(key, {
        value: emojiParent,
        originalValue: value,
        isBursted,
        expireAt: timestamp + REACTIONS_BURST_WINDOW,
        demuxId,
      });
      anyReactionWasShown = true;
    });

    if (!anyReactionWasShown) {
      return;
    }

    const unburstedEmojis = new Map<Emoji, Set<string>>();
    const unburstedEmojisReactorIds = new Map<
      Emoji,
      Set<ServiceIdString | number>
    >();
    reactionsShown.current.forEach(
      ({ value, isBursted, expireAt, demuxId }, key) => {
        if (expireAt < time) {
          reactionsShown.current.delete(key);
          return;
        }

        if (isBursted) {
          return;
        }

        if (!Emoji.isEmoji(value)) {
          return;
        }

        const reactionKeys = unburstedEmojis.get(value) ?? new Set();
        reactionKeys.add(key);
        unburstedEmojis.set(value, reactionKeys);

        // Only burst when enough unique people react.
        const conversation = conversationsByDemuxId.get(demuxId);
        const reactorId = conversation?.serviceId || demuxId;
        const reactorIdSet = unburstedEmojisReactorIds.get(value) ?? new Set();
        reactorIdSet.add(reactorId);
        unburstedEmojisReactorIds.set(value, reactorIdSet);
      }
    );

    burstsShown.current.forEach((timestamp, value) => {
      if (timestamp < time - REACTIONS_BURST_SHORT_WINDOW) {
        burstsShown.current.delete(value);
      }
    });

    if (burstsShown.current.size >= REACTIONS_BURST_MAX_IN_SHORT_WINDOW) {
      return;
    }

    for (const [value, reactorIds] of unburstedEmojisReactorIds.entries()) {
      if (reactorIds.size < REACTIONS_BURST_THRESHOLD) {
        continue;
      }

      const reactionKeys = unburstedEmojis.get(value);
      if (!reactionKeys) {
        unburstedEmojisReactorIds.delete(value);
        continue;
      }

      burstsShown.current.set(value, time);
      const values: Array<Emoji> = [];
      reactionKeys.forEach(key => {
        const reactionShown = reactionsShown.current.get(key);
        if (!reactionShown) {
          return;
        }

        reactionShown.isBursted = true;
        values.push(reactionShown.originalValue);
      });
      showBurst({ values });

      if (burstsShown.current.size >= REACTIONS_BURST_MAX_IN_SHORT_WINDOW) {
        break;
      }
    }
  }, [
    reactions,
    previousReactions,
    showBurst,
    showToast,
    conversationsByDemuxId,
    localDemuxId,
    i18n,
    ourServiceId,
  ]);
}

function CallingReactionsToastsContainer(
  props: CallingReactionsToastsType
): JSX.Element {
  const { i18n } = props;
  const toastRegionRef = useRef<HTMLDivElement>(null);
  const burstRegionRef = useRef<HTMLDivElement>(null);

  return (
    <CallingToastProvider
      i18n={i18n}
      maxNonPersistentToasts={5}
      region={toastRegionRef}
      lifetime={CALLING_REACTIONS_LIFETIME}
      transitionFrom={REACTIONS_TOASTS_TRANSITION_FROM}
    >
      <CallReactionBurstProvider region={burstRegionRef}>
        <div className="CallingReactionsToasts" ref={toastRegionRef} />
        <div className="CallingReactionsBurstToasts" ref={burstRegionRef} />
        <CallingReactionsToasts {...props} />
      </CallReactionBurstProvider>
    </CallingToastProvider>
  );
}

function CallingReactionsToasts(props: CallingReactionsToastsType) {
  const { showBurst } = useCallReactionBursts();
  useReactionsToast({ ...props, showBurst });
  return null;
}

function isHandRaised(
  raisedHands: Set<number> | undefined,
  demuxId: number | undefined
): boolean {
  if (raisedHands === undefined || demuxId === undefined) {
    return false;
  }

  return raisedHands.has(demuxId);
}
