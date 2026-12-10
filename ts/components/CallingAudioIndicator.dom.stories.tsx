// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, useEffect, type JSX } from 'react';
import type { Meta } from '@storybook/react';
import type { Props } from './CallingAudioIndicator.dom.tsx';
import {
  CallingAudioIndicator,
  SPEAKING_LINGER_MS,
} from './CallingAudioIndicator.dom.tsx';
import { AUDIO_LEVEL_INTERVAL_MS } from '../calling/constants.std.ts';
import { useValueAtFixedRate } from '../hooks/useValueAtFixedRate.std.ts';

export default {
  title: 'Components/CallingAudioIndicator',
  component: CallingAudioIndicator,
  argTypes: {
    hasAudio: {
      control: { type: 'boolean' },
    },
  },
  args: {
    hasAudio: true,
  },
} satisfies Meta<Props>;

export function Extreme(args: Props): JSX.Element {
  const [audioLevel, setAudioLevel] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setAudioLevel(1 - audioLevel);
    }, 2 * AUDIO_LEVEL_INTERVAL_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [audioLevel, setAudioLevel]);

  const isSpeaking = useValueAtFixedRate(audioLevel > 0, SPEAKING_LINGER_MS);

  return (
    <CallingAudioIndicator
      hasAudio={args.hasAudio}
      audioLevel={audioLevel}
      shouldShowSpeaking={isSpeaking}
    />
  );
}

export function Random(args: Props): JSX.Element {
  const [audioLevel, setAudioLevel] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setAudioLevel(Math.random());
    }, AUDIO_LEVEL_INTERVAL_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    audioLevel,
    setAudioLevel,
  ]);

  const isSpeaking = useValueAtFixedRate(audioLevel > 0, SPEAKING_LINGER_MS);

  return (
    <CallingAudioIndicator
      hasAudio={args.hasAudio}
      audioLevel={audioLevel}
      shouldShowSpeaking={isSpeaking}
    />
  );
}

export function MutedForMe(args: Props): JSX.Element {
  return (
    <CallingAudioIndicator
      hasAudio={args.hasAudio}
      audioLevel={0}
      shouldShowSpeaking={false}
      isMutedLocally
      mutedLocallyLabel="Muted for you"
    />
  );
}

export function MutedForMeAndSelfMuted(): JSX.Element {
  return (
    <CallingAudioIndicator
      hasAudio={false}
      audioLevel={0}
      shouldShowSpeaking={false}
      isMutedLocally
      mutedLocallyLabel="Muted for you"
    />
  );
}

export function MutedForMeTalking(args: Props): JSX.Element {
  const [isTalking, setIsTalking] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsTalking(!isTalking);
    }, 1500);

    return () => {
      clearTimeout(timer);
    };
  }, [isTalking, setIsTalking]);

  const audioLevel = isTalking ? 0.75 : 0;
  const isSpeaking = useValueAtFixedRate(audioLevel > 0, SPEAKING_LINGER_MS);

  return (
    <CallingAudioIndicator
      hasAudio={args.hasAudio}
      audioLevel={audioLevel}
      shouldShowSpeaking={isSpeaking}
      isMutedLocally
      mutedLocallyLabel={
        isSpeaking ? 'Muted for you (talking)' : 'Muted for you'
      }
    />
  );
}
