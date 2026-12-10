// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { JSX } from 'react';

import type { Meta } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import { tw } from '../axo/tw.dom.tsx';
import {
  CallingParticipantMenu,
  type CallingParticipantMenuProps,
} from './CallingParticipantMenu.dom.tsx';
import { AxoButton } from '../axo/AxoButton.dom.tsx';

const { i18n } = window.SignalContext;

export default {
  title: 'Components/CallingParticipantMenu',
  excludeStories: ['renderCallingParticipantMenu'],
} satisfies Meta;

const defaultProps: CallingParticipantMenuProps = {
  align: 'center',
  side: 'bottom',
  i18n,
  renderer: 'AxoContextMenu',
  isMuteAudioDisabled: false,
  onBlockFromCall: action('on-block-from-call'),
  onMuteAudio: action('on-mute-audio'),
  onUnmuteAudio: null,
  onMuteForMe: action('on-mute-for-me'),
  onUnmuteForMe: null,
  onVolumeChange: action('on-volume-change'),
  onViewProfile: action('on-view-profile'),
  onGoToChat: action('on-go-to-chat'),
  onRemoveFromCall: action('on-remove-from-call'),
  participantTitle: 'Participant Name',
  volume: 1,
  children: <div>Menu</div>,
};

export function renderCallingParticipantMenu(
  overrideProps: Partial<CallingParticipantMenuProps>
): JSX.Element {
  return <CallingParticipantMenu {...defaultProps} {...overrideProps} />;
}

export function Basic(): JSX.Element {
  return (
    <div className={tw('flex h-96 w-full items-center justify-center gap-8')}>
      {renderCallingParticipantMenu({
        renderer: 'AxoDropdownMenu',
        children: (
          <AxoButton.Root variant="strong-secondary" size="md">
            Open Dropdown Menu
          </AxoButton.Root>
        ),
      })}
      {renderCallingParticipantMenu({
        renderer: 'AxoContextMenu',
        children: (
          <div className={tw('bg-primary p-12 text-accent')}>Right-Click</div>
        ),
      })}
    </div>
  );
}
