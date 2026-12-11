// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';

import { action } from '@storybook/addon-actions';
import type { PropsType } from './YouLinkedDeviceMegaphone.dom.tsx';
import { YouLinkedDeviceMegaphone } from './YouLinkedDeviceMegaphone.dom.tsx';
import { type ComponentMeta } from '../storybook/types.std.ts';
import { HOUR } from '../util/durations/constants.std.ts';

const { i18n } = window.SignalContext;

export default {
  title: 'Components/YouLinkedDeviceMegaphone',
  component: YouLinkedDeviceMegaphone,
  argTypes: {
    isFullSize: {
      control: { type: 'boolean' },
    },
  },
  args: {
    i18n,
    isFullSize: true,
    createdAt: Date.now() - 10 * HOUR,
    onClickNarrowMegaphone: action('onClickNarrowMegaphone'),
    onDismiss: action('onDismiss'),
    onViewDevice: action('onViewDevice'),
  },
} satisfies ComponentMeta<PropsType>;

export function Defaults(args: PropsType): JSX.Element {
  return <YouLinkedDeviceMegaphone {...args} />;
}
