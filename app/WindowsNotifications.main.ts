// Copyright 2017 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { join } from 'node:path';
import { app, ipcMain as ipc } from 'electron';
import type { IpcMainInvokeEvent } from 'electron';

import {
  Notifier,
  sendDummyKeystroke,
} from '@indutny/simple-windows-notifications';

import { createLogger } from '../ts/logging/log.std.ts';
import { isPathInside } from '../ts/util/isPathInside.node.ts';
import { getTempPath } from './attachments.node.ts';
import { AUMID } from './startup_config.main.ts';
import type { WindowsNotificationData } from '../ts/services/notifications.dom.ts';
import OS from '../ts/util/os/osMain.node.ts';
import { renderWindowsToast } from './renderWindowsToast.std.tsx';

export { sendDummyKeystroke };

const log = createLogger('WindowsNotifications');

if (OS.isWindows()) {
  const notifier = new Notifier(AUMID);

  const NOTIFICATION_ID = {
    group: 'group',
    tag: 'tag',
  };

  ipc.handle(
    'windows-notifications:show',
    (_event: IpcMainInvokeEvent, data: WindowsNotificationData) => {
      try {
        // First, clear all previous notifications - we want just one
        // notification at a time
        notifier.remove(NOTIFICATION_ID);
        let avatarPath: string | undefined;
        if (data.avatarPath != null) {
          const tempDir = getTempPath(app.getPath('userData'));
          const absolute = join(tempDir, data.avatarPath);
          avatarPath = isPathInside(absolute, tempDir) ? absolute : undefined;
        }
        notifier.show(
          renderWindowsToast({ ...data, avatarPath }),
          NOTIFICATION_ID
        );
      } catch (error) {
        log.error(
          `Windows Notifications: Failed to show notification: ${error.stack}`
        );
      }
    }
  );

  ipc.handle('windows-notifications:clear-all', () => {
    try {
      notifier.remove(NOTIFICATION_ID);
    } catch (error) {
      log.error(
        `Windows Notifications: Failed to clear notifications: ${error.stack}`
      );
    }
  });
}
