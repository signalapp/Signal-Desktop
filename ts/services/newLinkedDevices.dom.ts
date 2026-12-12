// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { orderBy } from 'lodash';

import { itemStorage } from '../textsecure/Storage.dom.ts';
import { isInFuture } from '../util/timestamp.std.ts';
import { MegaphoneType } from '../types/Megaphone.std.ts';
import {
  NotificationSetting,
  notificationService,
} from './notifications.dom.ts';
import { NotificationType } from '../types/notifications.std.ts';
import { formatTimeForLinkedDeviceNotification } from '../util/formatTimestamp.dom.ts';
import { safeSetTimeout } from '../util/timeout.std.ts';
import { clearTimeoutIfNecessary } from '../util/clearTimeoutIfNecessary.std.ts';
import { drop } from '../util/drop.std.ts';

const { i18n } = window.SignalContext;

let timeout: NodeJS.Timeout | null = null;

export function update(): void {
  clearTimeoutIfNecessary(timeout);
  timeout = null;

  const currentMegaphone =
    window.reduxStore?.getState().linkedDevices?.newLinkedDeviceMegaphone;

  if (currentMegaphone) {
    return;
  }

  const allNewLinkedDevices = itemStorage.get('newLinkedDevices', []);
  const devices = window.reduxStore?.getState().linkedDevices?.devices;
  const newLinkedDevices = devices
    ? allNewLinkedDevices.filter(entry =>
        devices.some(
          device =>
            device.id === entry.deviceId &&
            (device.createdAt == null || device.createdAt === entry.createdAt)
        )
      )
    : allNewLinkedDevices;

  if (newLinkedDevices.length !== allNewLinkedDevices.length) {
    drop(itemStorage.put('newLinkedDevices', newLinkedDevices));
  }

  const nextToShow = orderBy(newLinkedDevices, 'shouldDisplayAfter', 'asc')[0];

  if (!nextToShow) {
    return;
  }

  const { shouldDisplayAfter } = nextToShow;
  if (isInFuture(shouldDisplayAfter)) {
    const delta = shouldDisplayAfter - Date.now();
    timeout = safeSetTimeout(() => update(), delta, { clampToMax: true });
    return;
  }

  window.reduxActions.linkedDevices.addNewLinkedDeviceMegaphone({
    createdAt: nextToShow.createdAt,
    deviceId: nextToShow.deviceId,
    type: MegaphoneType.YouLinkedDevice,
  });

  if (
    notificationService.getNotificationSetting() === NotificationSetting.Off
  ) {
    return;
  }

  notificationService.rawNotify({
    type: NotificationType.LinkedDevice,
    conversationId: 'unused',
    title: i18n('icu:notification--YouLinkedDevice--title'),
    body: i18n('icu:notification--YouLinkedDevice--body', {
      time: formatTimeForLinkedDeviceNotification(nextToShow.createdAt),
    }),
    iconUrl: null,
    iconTempPath: null,
    silent: !itemStorage.get('audio-notification', false),
    deviceId: nextToShow.deviceId,
    createdAt: nextToShow.createdAt,
  });
}
