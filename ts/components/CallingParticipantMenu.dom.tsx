// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX, type ReactNode } from 'react';
import {
  Slider,
  SliderOutput,
  SliderThumb,
  SliderTrack,
} from 'react-aria-components';
import type { LocalizerType } from '../types/I18N.std.ts';
import { AxoMenuBuilder } from '../axo/menus/AxoMenuBuilder.dom.tsx';
import { AxoSymbol } from '../axo/AxoSymbol.dom.tsx';
import { AxoTheme } from '../axo/AxoTheme.dom.tsx';
import { tw } from '../axo/tw.dom.tsx';
import { strictAssert } from '../util/assert.std.ts';
import { AxoConfirmDialog } from '../axo/dialogs/AxoConfirmDialog.dom.tsx';

// Volume is a multiple of the original: 1 is 100%. RingRTC allows up to 2.
const MAX_VOLUME = 2;
const VOLUME_STEP = 0.05;

export type CallingParticipantMenuProps = Readonly<{
  align?: AxoMenuBuilder.Align;
  side?: AxoMenuBuilder.Side;
  i18n: LocalizerType;
  renderer: AxoMenuBuilder.Renderer;
  isMuteAudioDisabled: boolean;
  participantTitle: string | undefined;
  volume: number | null;
  onBlockFromCall: (() => void) | null;
  onMuteAudio: (() => void) | null;
  onUnmuteAudio: (() => void) | null;
  onMuteForMe: (() => void) | null;
  onUnmuteForMe: (() => void) | null;
  onVolumeChange: ((volume: number) => void) | null;
  onViewProfile: (() => void) | null;
  onGoToChat: (() => void) | null;
  onRemoveFromCall: (() => void) | null;
  children: ReactNode;
}>;

export function CallingParticipantMenu({
  align,
  side,
  i18n,
  renderer,
  isMuteAudioDisabled,
  onBlockFromCall,
  onMuteAudio,
  onUnmuteAudio,
  onMuteForMe,
  onUnmuteForMe,
  onVolumeChange,
  onViewProfile,
  onGoToChat,
  onRemoveFromCall,
  participantTitle,
  volume,
  children,
}: CallingParticipantMenuProps): JSX.Element {
  const [removeFromCallModalVisible, setRemoveFromCallModalVisible] =
    useState(false);

  return (
    <AxoTheme.Override theme="force-dark">
      <AxoMenuBuilder.Root
        // Workaround for bug where multiple menus stay open when clicking Trigger components
        // from other dropdown menus
        // https://github.com/radix-ui/primitives/issues/1836#issuecomment-1547607143
        modal={false}
        renderer={renderer}
      >
        <AxoMenuBuilder.Trigger>{children}</AxoMenuBuilder.Trigger>
        <AxoMenuBuilder.Content align={align} side={side}>
          {volume != null && onVolumeChange && (
            <VolumeSlider
              i18n={i18n}
              volume={volume}
              onVolumeChange={onVolumeChange}
            />
          )}
          {onMuteForMe && (
            <AxoMenuBuilder.Item symbol="speaker-slash" onSelect={onMuteForMe}>
              {i18n('icu:CallingParticipantMenu__MuteForMe')}
            </AxoMenuBuilder.Item>
          )}
          {onUnmuteForMe && (
            <AxoMenuBuilder.Item symbol="speaker" onSelect={onUnmuteForMe}>
              {i18n('icu:CallingParticipantMenu__UnmuteForMe')}
            </AxoMenuBuilder.Item>
          )}
          {onMuteAudio && (
            <AxoMenuBuilder.Item
              symbol="mic-slash"
              onSelect={onMuteAudio}
              disabled={isMuteAudioDisabled}
            >
              {i18n('icu:CallingParticipantMenu__MuteAudio')}
            </AxoMenuBuilder.Item>
          )}
          {onUnmuteAudio && (
            <AxoMenuBuilder.Item symbol="mic-slash" onSelect={onUnmuteAudio}>
              {i18n('icu:CallingParticipantMenu__UnmuteAudio')}
            </AxoMenuBuilder.Item>
          )}
          {onViewProfile && (
            <AxoMenuBuilder.Item
              symbol="person-circle"
              onSelect={onViewProfile}
            >
              {i18n('icu:CallingParticipantMenu__ViewProfile')}
            </AxoMenuBuilder.Item>
          )}
          {onGoToChat && (
            <AxoMenuBuilder.Item
              symbol="arrow-square-up[end]"
              onSelect={onGoToChat}
            >
              {i18n('icu:CallingParticipantMenu__GoToChat')}
            </AxoMenuBuilder.Item>
          )}
          {onBlockFromCall && onRemoveFromCall && (
            <AxoMenuBuilder.Item
              symbol="minus-circle"
              onSelect={() => setRemoveFromCallModalVisible(true)}
            >
              {i18n('icu:CallingParticipantMenu__RemoveFromCall')}
            </AxoMenuBuilder.Item>
          )}
        </AxoMenuBuilder.Content>
      </AxoMenuBuilder.Root>
      <AxoConfirmDialog.Root
        open={removeFromCallModalVisible}
        onOpenChange={setRemoveFromCallModalVisible}
        // @ts-expect-error ConfirmationDialog migration: Needs title
        title={null}
        description={i18n('icu:CallingAdhocCallInfo__RemoveClientDialogBody', {
          name: participantTitle ?? '',
        })}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => {
            strictAssert(onBlockFromCall, 'onBlockFromCall prop is required');
            onBlockFromCall();
          }}
        >
          {i18n('icu:CallingAdhocCallInfo__RemoveClientDialogButton--block')}
        </AxoConfirmDialog.Action>
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => {
            strictAssert(onRemoveFromCall, 'onRemoveFromCall prop is required');
            onRemoveFromCall();
          }}
        >
          {i18n('icu:CallingAdhocCallInfo__RemoveClientDialogButton--remove')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    </AxoTheme.Override>
  );
}

function VolumeSlider({
  i18n,
  volume,
  onVolumeChange,
}: Readonly<{
  i18n: LocalizerType;
  volume: number;
  onVolumeChange: (volume: number) => void;
}>): JSX.Element {
  const label = i18n('icu:CallingParticipantMenu__Volume');

  return (
    <Slider
      aria-label={label}
      minValue={0}
      maxValue={MAX_VOLUME}
      step={VOLUME_STEP}
      value={volume}
      onChange={onVolumeChange}
      formatOptions={{ style: 'percent', maximumFractionDigits: 0 }}
      className={tw('col-span-full grid grid-cols-subgrid items-center p-1.5')}
    >
      <span
        className={tw('col-start-1 col-end-1 me-1.5 flex items-center')}
        title={label}
      >
        <AxoSymbol.Icon
          size={16}
          symbol={volume === 0 ? 'speaker-slash' : 'speaker'}
          label={null}
        />
      </span>
      <span
        className={tw('col-start-2 col-end-2 flex items-center gap-2')}
        // Menu items act on pointer up, even when the press started
        // elsewhere, so keep a drag from ending on one of them.
        onPointerDownCapture={event => {
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
      >
        <SliderTrack className={tw('relative h-5 min-w-28 flex-1')}>
          {({ state }) => (
            <>
              <span
                aria-hidden
                className={tw(
                  'absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-secondary'
                )}
              />
              <span
                aria-hidden
                className={tw(
                  'absolute inset-s-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-accent'
                )}
                style={{ width: `${state.getThumbPercent(0) * 100}%` }}
              />
              <SliderThumb
                className={tw(
                  'top-1/2 size-4 rounded-full bg-white shadow-elevation-0',
                  'data-focus-visible:axo-focus-ring'
                )}
              />
            </>
          )}
        </SliderTrack>
        <SliderOutput
          className={tw(
            'w-10 text-end type-body-small text-secondary tabular-nums'
          )}
        />
      </span>
    </Slider>
  );
}
