// Copyright 2018 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { join, normalize, basename, parse as pathParse } from 'node:path';
import { existsSync } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { v4 as getGuid } from 'uuid';

import { isPathInside } from '../../util/isPathInside.node.ts';
import { writeWindowsZoneIdentifier } from '../../util/windowsZoneIdentifier.node.ts';
import OS from '../../util/os/osPreload.dom.ts';
import { replaceLeadingDotsInFileName } from '../../util/replaceLeadingDotsInFileName.std.ts';
import { toHex } from '../../Bytes.std.ts';
import { getRandomBytes } from '../../Crypto.node.ts';
import { createLogger } from '../../logging/log.std.ts';

const log = createLogger('attachments');

const GET_UNUSED_FILENAME_MAX_ATTEMPTS = 100;

export const createAbsolutePathGetter =
  (rootPath: string) =>
  (relativePath: string): string => {
    const absolutePath = join(rootPath, relativePath);
    const normalized = normalize(absolutePath);
    if (!isPathInside(normalized, rootPath)) {
      throw new Error('Invalid relative path');
    }
    return normalized;
  };

async function openForWriting(target: string): Promise<FileHandle> {
  try {
    return await open(target, 'w');
  } catch (error) {
    // The original error message has the full path
    throw new Error(`Failed to open file for writing: ${error.code}`);
  }
}

async function writeWithAttributes(
  target: string,
  data: Readable
): Promise<void> {
  // Open before piping so the error doesn't destroy `data` with the path in it
  const fileHandle = await openForWriting(target);

  try {
    await using outStream = fileHandle.createWriteStream();
    await pipeline(data, outStream);
  } catch (error) {
    log.error('Failed to write data to disk, unlinking');
    try {
      await unlink(target);
    } catch {
      // Ignore
    }
    throw error;
  }

  if (process.platform === 'darwin') {
    const xattr = await import('fs-xattr');

    // kLSQuarantineTypeInstantMessageAttachment
    const type = '0003';

    // Hexadecimal seconds since epoch
    const timestamp = Math.trunc(Date.now() / 1000).toString(16);

    const appName = 'Signal';
    const guid = getGuid();

    // https://ilostmynotes.blogspot.com/2012/06/gatekeeper-xprotect-and-quarantine.html
    const attrValue = `${type};${timestamp};${appName};${guid}`;

    await xattr.setAttribute(target, 'com.apple.quarantine', attrValue);
  } else if (OS.isWindows()) {
    // This operation may fail (see the function's comments), which is not a show-stopper.
    try {
      await writeWindowsZoneIdentifier(target);
    } catch (err) {
      log.error('Failed to write Windows Zone.Identifier file; continuing');
    }
  }
}

export const saveAttachmentToDisk = async ({
  data,
  name,
  baseDir,
}: {
  data:
    | {
        type: 'bytes';
        bytes: Iterable<Uint8Array<ArrayBuffer>>;
      }
    | {
        type: 'stream';
        stream: Readable;
      };
  name: string;
  /**
   * Base directory for saving the attachment.
   * If omitted, a dialog will be opened to let the user choose a directory
   */
  baseDir?: string;
}): Promise<null | { fullPath: string; name: string }> => {
  let filePath;

  await using stream =
    data.type === 'bytes' ? Readable.from(data.bytes) : data.stream;

  if (!baseDir) {
    const { canceled, filePath: dialogFilePath } =
      await window.IPC.showSaveDialog(name);
    if (canceled) {
      return null;
    }
    if (!dialogFilePath) {
      throw new Error(
        "saveAttachmentToDisk: Dialog wasn't canceled, but returned path to attachment is null!"
      );
    }
    filePath = dialogFilePath;
  } else {
    filePath = join(baseDir, basename(name));

    if (!isPathInside(filePath, baseDir)) {
      throw new Error('Invalid attachment path');
    }
  }

  await writeWithAttributes(filePath, stream);

  const fileBasename = basename(filePath);

  return {
    fullPath: filePath,
    name: fileBasename,
  };
};

export const getUnusedFilename = ({
  filename,
  baseDir,
}: {
  filename: string;
  baseDir?: string;
}): string => {
  let visibleFilename = filename;
  if (baseDir != null) {
    visibleFilename = replaceLeadingDotsInFileName(pathParse(filename).base);
  }
  const { ext, name: mainFilename, base } = pathParse(visibleFilename);

  if (baseDir == null || !existsSync(join(baseDir, base))) {
    return base;
  }

  for (let n = 1; n < GET_UNUSED_FILENAME_MAX_ATTEMPTS; n += 1) {
    const nextFilename = `${mainFilename}-${n}${ext}`;
    if (!existsSync(join(baseDir, nextFilename))) {
      return nextFilename;
    }
  }

  const randomSuffix = toHex(getRandomBytes(4));
  const randomNextFilename = `${mainFilename}-${randomSuffix}${ext}`;
  if (!existsSync(join(baseDir, randomNextFilename))) {
    return randomNextFilename;
  }

  throw new Error(
    'getUnusedFilename() failed to get next unused filename after max attempts'
  );
};
