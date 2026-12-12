// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import type { LocalizerType } from '../types/Util.std.ts';
import type { YouLinkedDeviceActionableMegaphoneType } from '../types/Megaphone.std.ts';
import { Megaphone } from './Megaphone.dom.tsx';
import { formatTimeForLinkedDeviceNotification } from '../util/formatTimestamp.dom.ts';

export type PropsType = {
  i18n: LocalizerType;
  isFullSize: boolean;
  onClickNarrowMegaphone: () => void;
} & Pick<
  YouLinkedDeviceActionableMegaphoneType,
  'createdAt' | 'onDismiss' | 'onViewDevice'
>;

export function YouLinkedDeviceMegaphone({
  createdAt,
  i18n,
  isFullSize,
  onClickNarrowMegaphone,
  onDismiss,
  onViewDevice,
}: PropsType): JSX.Element {
  return (
    <Megaphone
      i18n={i18n}
      title={i18n('icu:notification--YouLinkedDevice--title')}
      body={i18n('icu:megaphone--YouLinkedDevice--body', {
        time: formatTimeForLinkedDeviceNotification(createdAt),
      })}
      imagePath="images/linked-device-reminder.svg"
      isFullSize={isFullSize}
      primaryCtaText={i18n('icu:ok')}
      secondaryCtaText={i18n('icu:notification--YouLinkedDevice--view-button')}
      testId="YouLinkedDeviceMegaphone"
      onClickNarrowMegaphone={onClickNarrowMegaphone}
      onClickPrimaryCta={onDismiss}
      onClickSecondaryCta={onViewDevice}
    />
  );
}
