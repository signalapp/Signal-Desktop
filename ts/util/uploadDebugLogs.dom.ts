// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { toLogFormat } from '../types/errors.std.ts';
import { createLogger } from '../logging/log.std.ts';

const log = createLogger('uploadDebugLogs');

export async function uploadDebugLogs(): Promise<string | null> {
  try {
    return await window.IPC.shareDebugLog();
  } catch (error) {
    log.error('Failed to upload', toLogFormat(error));
    return null;
  }
}
