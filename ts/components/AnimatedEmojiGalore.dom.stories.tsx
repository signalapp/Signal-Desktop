// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';

import { action } from '@storybook/addon-actions';

import type { Meta } from '@storybook/react';
import type { PropsType } from './AnimatedEmojiGalore.dom.tsx';
import { AnimatedEmojiGalore } from './AnimatedEmojiGalore.dom.tsx';
import { FakeEmoji } from '../test-helpers/fakeEmoji.std.ts';

export default {
  title: 'Components/AnimatedEmojiGalore',
} satisfies Meta<PropsType>;

function getDefaultProps(): PropsType {
  return {
    emoji: FakeEmoji.HEART,
    onAnimationEnd: action('onAnimationEnd'),
  };
}

export function Hearts(): JSX.Element {
  return <AnimatedEmojiGalore {...getDefaultProps()} />;
}
