// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo } from 'react';
import type { ReactNode } from 'react';
import { useSelector } from 'react-redux';
import { getItems } from '../selectors/items.dom.ts';
import { getIntl, getVersion } from '../selectors/user.std.ts';
import {
  getActiveCall,
  getActiveCallState,
  getCallLinkSelector,
} from '../selectors/calling.std.ts';
import { getConversationSelector } from '../selectors/conversations.dom.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';
import { useCallingActions } from '../ducks/calling.preload.ts';
import { CallMode } from '../../types/CallDisposition.std.ts';
import { isCallLinkAdmin } from '../../types/CallLink.std.ts';
import { isFeaturedEnabledSelector } from '../../util/isFeatureEnabled.dom.ts';
import { getMe } from '../selectors/conversations.dom.ts';
import { CallingParticipantMenu } from '../../components/CallingParticipantMenu.dom.tsx';
import { calling } from '../../services/calling.preload.ts';
import type { AxoMenuBuilder } from '../../axo/menus/AxoMenuBuilder.dom.tsx';

export type PropsType = {
  callConversationId?: string;
  participantConversationId?: string;
  demuxId?: number;
  hasAudio: boolean;
  align?: AxoMenuBuilder.Align;
  side?: AxoMenuBuilder.Side;
  renderer: AxoMenuBuilder.Renderer;
  children: ReactNode;
};

export const SmartCallingParticipantMenu = memo(
  function SmartCallingParticipantMenu({
    callConversationId,
    participantConversationId,
    demuxId,
    hasAudio,
    align,
    side,
    renderer,
    children,
  }: PropsType) {
    const i18n = useSelector(getIntl);
    const version = useSelector(getVersion);
    const items = useSelector(getItems);
    const isRemoteMuteSendEnabled = isFeaturedEnabledSelector({
      betaKey: 'desktop.remoteMute.send.beta',
      currentVersion: version,
      remoteConfig: items.remoteConfig,
      prodKey: 'desktop.remoteMute.send.prod',
    });

    const callLinkSelector = useSelector(getCallLinkSelector);
    const activeCallState = useSelector(getActiveCallState);
    const activeCall = useSelector(getActiveCall);
    const localDemuxId =
      activeCall && 'localDemuxId' in activeCall
        ? activeCall.localDemuxId
        : undefined;

    const conversationSelector = useSelector(getConversationSelector);
    const participantConversation = conversationSelector(
      participantConversationId
    );
    const me = useSelector(getMe);
    const isMe = Boolean(
      me.serviceId && me.serviceId === participantConversation.serviceId
    );
    const isMeOnAnotherDevice = isMe && demuxId !== localDemuxId;

    const { showContactModal } = useGlobalModalActions();
    const { showConversation } = useConversationsActions();
    const {
      blockClient,
      setLocalAudio,
      removeClient,
      sendRemoteMute,
      setParticipantAudioMutedLocally,
      setParticipantAudioVolumeLocally,
    } = useCallingActions();

    let participantTitle: string | undefined;
    let onMuteAudio: (() => void) | null;
    let onUnmuteAudio: (() => void) | null;
    let onViewProfile: (() => void) | null;
    let onGoToChat: (() => void) | null;

    if (isMe) {
      if (isMeOnAnotherDevice) {
        onMuteAudio =
          isRemoteMuteSendEnabled && demuxId
            ? () => sendRemoteMute(demuxId)
            : null;
        onUnmuteAudio = null;
      } else {
        onMuteAudio = hasAudio ? () => setLocalAudio({ enabled: false }) : null;
        onUnmuteAudio = hasAudio
          ? null
          : () => setLocalAudio({ enabled: true });
      }

      onGoToChat = null;
      onViewProfile = null;
    } else {
      onMuteAudio =
        isRemoteMuteSendEnabled && demuxId
          ? () => sendRemoteMute(demuxId)
          : null;
      onUnmuteAudio = null;

      if (participantConversation) {
        onGoToChat = () =>
          showConversation({ conversationId: participantConversation.id });
        onViewProfile = () =>
          showContactModal({
            activeCallDemuxId: demuxId,
            contactId: participantConversation.id,
            conversationId: callConversationId,
          });
        participantTitle = participantConversation.title;
      } else {
        onGoToChat = null;
        onViewProfile = null;
      }
    }

    // "Mute for me" silences a participant and the volume slider makes them
    // louder or quieter, on this device only. Each needs a RingRTC build with
    // support for it.
    let onMuteForMe: (() => void) | null = null;
    let onUnmuteForMe: (() => void) | null = null;
    let volume: number | null = null;
    let onVolumeChange: ((newVolume: number) => void) | null = null;
    const remoteParticipant =
      activeCall &&
      'localDemuxId' in activeCall &&
      demuxId !== undefined &&
      demuxId !== localDemuxId
        ? activeCall.remoteParticipants.find(
            participant => participant.demuxId === demuxId
          )
        : undefined;
    if (remoteParticipant && calling.isLocalAudioMuteSupported()) {
      const { aci } = remoteParticipant;
      const isMutedForMe =
        activeCallState?.locallyMutedAcis?.includes(aci) ?? false;
      if (isMutedForMe) {
        onUnmuteForMe = () =>
          setParticipantAudioMutedLocally({ aci, muted: false });
      } else {
        onMuteForMe = () =>
          setParticipantAudioMutedLocally({ aci, muted: true });
      }
    }
    if (remoteParticipant && calling.isLocalAudioVolumeSupported()) {
      const { aci } = remoteParticipant;
      volume = activeCallState?.localAudioVolumes?.[aci] ?? 1;
      onVolumeChange = newVolume =>
        setParticipantAudioVolumeLocally({ aci, volume: newVolume });
    }

    let onBlockFromCall: (() => void) | null = null;
    let onRemoveFromCall: (() => void) | null = null;
    if (activeCallState?.callMode === CallMode.Adhoc) {
      const callLink = callLinkSelector(activeCallState.conversationId);
      if (
        callLink &&
        isCallLinkAdmin(callLink) &&
        demuxId !== undefined &&
        demuxId !== localDemuxId
      ) {
        onBlockFromCall = () => blockClient({ demuxId });
        onRemoveFromCall = () => removeClient({ demuxId });
      }
    }

    return (
      <CallingParticipantMenu
        align={align}
        side={side}
        renderer={renderer}
        i18n={i18n}
        isMuteAudioDisabled={!hasAudio}
        participantTitle={participantTitle}
        volume={volume}
        onBlockFromCall={onBlockFromCall}
        onMuteAudio={onMuteAudio}
        onUnmuteAudio={onUnmuteAudio}
        onMuteForMe={onMuteForMe}
        onUnmuteForMe={onUnmuteForMe}
        onVolumeChange={onVolumeChange}
        onGoToChat={onGoToChat}
        onRemoveFromCall={onRemoveFromCall}
        onViewProfile={onViewProfile}
      >
        {children}
      </CallingParticipantMenu>
    );
  }
);
