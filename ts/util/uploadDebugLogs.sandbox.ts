// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ipcRenderer } from 'electron';

import { toLogFormat } from '../types/errors.std.ts';
import { createLogger } from '../logging/log.std.ts';

const log = createLogger('uploadDebugLogs');

export async function uploadDebugLogs(): Promise<string | null> {
  try {
    const logData = await ipcRenderer.invoke('fetch-log');
    const logs: string = await ipcRenderer.invoke(
      'DebugLogs.getLogs',
      logData,
      window.navigator.userAgent
    );
    const debugLogUrl = await ipcRenderer.invoke('DebugLogs.upload', logs);
    return debugLogUrl;
  } catch (error) {
    log.error('Failed to upload', toLogFormat(error));
    return null;
  }
}
