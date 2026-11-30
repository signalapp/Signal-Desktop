// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

function isPlainFileName(name: string): boolean {
  return (
    name !== '' && name !== '.' && name !== '..' && basename(name) === name
  );
}

/**
 * The renderer sends only file names; the main process builds the paths, so a
 * renderer can never put an arbitrary path on the clipboard.
 */
export function resolveClipboardFilePaths(
  clipboardDir: string,
  fileNames: ReadonlyArray<string>
): Array<string> {
  if (fileNames.length === 0) {
    throw new Error('resolveClipboardFilePaths: no files');
  }
  return fileNames.map(name => {
    if (!isPlainFileName(name)) {
      throw new Error('resolveClipboardFilePaths: invalid file name');
    }
    return join(clipboardDir, name);
  });
}

function toFileUris(paths: ReadonlyArray<string>): Array<string> {
  return paths.map(path => pathToFileURL(path).href);
}

/** RFC 2483 list; Electron maps it to CF_HDROP / NSFilenamesPboardType / uri-list. */
export function buildFileUriList(paths: ReadonlyArray<string>): string {
  return toFileUris(paths).join('\r\n');
}

/** Format Nautilus reads for pasted files. */
export function buildGnomeCopiedFiles(paths: ReadonlyArray<string>): string {
  return ['copy', ...toFileUris(paths)].join('\n');
}
