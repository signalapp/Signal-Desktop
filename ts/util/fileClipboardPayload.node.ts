// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Control characters anywhere, or a trailing '.' or ' ' (which Windows strips,
// so the name on disk would differ from the one checked; this also rejects '.'
// and '..').
const UNSAFE_FILE_NAME = /[\u0000-\u001f]|[. ]$/;

function isPlainFileName(name: string): boolean {
  return name !== '' && basename(name) === name && !UNSAFE_FILE_NAME.test(name);
}

/**
 * The renderer sends only file names, and the main process builds the paths,
 * so clipboard file references always point inside its own clipboard folder.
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
