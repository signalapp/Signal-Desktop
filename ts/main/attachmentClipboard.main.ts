// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ClipboardItem, app, clipboard, ipcMain } from 'electron';
import { join } from 'node:path';
import fsExtra from 'fs-extra';

import { getTempPath } from '../../app/attachments.node.ts';
import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import OS from '../util/os/osMain.node.ts';
import {
  buildFileUriList,
  buildGnomeCopiedFiles,
  resolveClipboardFilePaths,
} from '../util/fileClipboardPayload.node.ts';

const log = createLogger('attachmentClipboard');

const CLIPBOARD_FOLDER_NAME = 'clipboard';
const GNOME_COPIED_FILES_KEY =
  'electron application/osclipboard;format="x-special/gnome-copied-files"';

function getClipboardDir(): string {
  return join(getTempPath(app.getPath('userData')), CLIPBOARD_FOLDER_NAME);
}

ipcMain.handle('attachment-clipboard:prepare', async (): Promise<string> => {
  const clipboardDir = getClipboardDir();
  await fsExtra.emptyDir(clipboardDir);
  return clipboardDir;
});

ipcMain.handle(
  'attachment-clipboard:write-files',
  async (_event, fileNames: ReadonlyArray<string>): Promise<void> => {
    const paths = resolveClipboardFilePaths(getClipboardDir(), fileNames);
    const items: Record<string, string> = {
      'text/uri-list': buildFileUriList(paths),
    };
    if (OS.isLinux()) {
      items[GNOME_COPIED_FILES_KEY] = buildGnomeCopiedFiles(paths);
    }
    await clipboard.write([new ClipboardItem(items)]);
  }
);

app.on('will-quit', () => {
  try {
    fsExtra.removeSync(getClipboardDir());
  } catch (error) {
    log.warn('Failed to remove clipboard folder', Errors.toLogFormat(error));
  }
});
