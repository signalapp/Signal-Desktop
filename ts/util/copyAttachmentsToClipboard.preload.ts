// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ipcRenderer } from 'electron';
import { basename } from 'node:path';
import PQueue from 'p-queue';

import { createLogger } from '../logging/log.std.ts';
import type { ReadonlyMessageAttributesType } from '../model-types.std.ts';
import { isTapToView } from '../state/selectors/message.preload.ts';
import type { AttachmentType } from '../types/Attachment.std.ts';
import * as Errors from '../types/errors.std.ts';
import { IMAGE_PNG } from '../types/MIME.std.ts';
import { saveAttachment } from './attachments.preload.ts';
import { convertImageToPng } from './convertImageToPng.dom.ts';
import { getCopyAttachmentKind } from './getCopyAttachmentKind.std.ts';
import { hasDangerousAttachment } from './hasDangerousAttachment.std.ts';
import { readAttachmentData } from './migrations.preload.ts';
import { strictAssert } from './assert.std.ts';

const log = createLogger('copyAttachmentsToClipboard');

// Every copy empties the shared clipboard folder, so an overlapping copy
// could delete files mid-write or let a stale write-files win.
const clipboardQueue = new PQueue({ concurrency: 1 });

/** Resolves true only if the user agreed to a plaintext copy on disk. */
export type ConfirmFileCopyType = (fileCount: number) => Promise<boolean>;

export type CopyAttachmentsResultType = 'copied' | 'cancelled' | 'dangerous';

async function copyImage(attachment: AttachmentType): Promise<void> {
  const bytes = await readAttachmentData(attachment);
  const png = await convertImageToPng(
    new Blob([bytes], { type: attachment.contentType })
  );
  await navigator.clipboard.write([new ClipboardItem({ [IMAGE_PNG]: png })]);
  // After the write, so a failure leaves the previous clipboard's files intact.
  try {
    await ipcRenderer.invoke('attachment-clipboard:prepare');
  } catch (error) {
    // The image is already on the clipboard; only stale files remain.
    log.warn('copyImage: cleanup failed', Errors.toLogFormat(error));
  }
}

async function copyFiles(
  attachments: ReadonlyArray<AttachmentType>,
  timestamp: number
): Promise<void> {
  const clipboardDir: string = await ipcRenderer.invoke(
    'attachment-clipboard:prepare'
  );
  try {
    const fileNames: Array<string> = [];
    for (const [index, attachment] of attachments.entries()) {
      // oxlint-disable-next-line no-await-in-loop -- sequential keeps names unique
      const fullPath = await saveAttachment({
        attachment,
        timestamp,
        index: attachments.length > 1 ? index + 1 : undefined,
        baseDir: clipboardDir,
      });
      if (!fullPath) {
        throw new Error('copyFiles: attachment was not saved');
      }
      fileNames.push(basename(fullPath));
    }
    await ipcRenderer.invoke('attachment-clipboard:write-files', fileNames);
  } catch (error) {
    // Delete any plaintext already written before reporting the failure.
    try {
      await ipcRenderer.invoke('attachment-clipboard:prepare');
    } catch (cleanupError) {
      log.warn('copyFiles: cleanup failed', Errors.toLogFormat(cleanupError));
    }
    throw error;
  }
}

/** Copies a message's attachments, unless refused or cancelled by the user. */
export async function copyAttachmentsToClipboard(
  message: ReadonlyMessageAttributesType,
  confirmFileCopy: ConfirmFileCopyType
): Promise<CopyAttachmentsResultType> {
  const attachments = message.attachments ?? [];
  const sticker = message.sticker?.data;
  // The message-request gate is a visibility rule enforced by the selector.
  const kind = getCopyAttachmentKind({
    attachments,
    sticker,
    isViewOnce: isTapToView(message),
    isDeletedForEveryone: Boolean(message.deletedForEveryone),
    isBlockedByMessageRequest: false,
  });
  if (kind == null) {
    throw new Error('copyAttachmentsToClipboard: nothing to copy');
  }
  if (kind === 'image') {
    const image = sticker ?? attachments[0];
    strictAssert(image, 'copyAttachmentsToClipboard: missing image');
    await clipboardQueue.add(() => copyImage(image));
    return 'copied';
  }
  // Same refusal as saving, before any plaintext is written or modal shown.
  if (hasDangerousAttachment(attachments)) {
    return 'dangerous';
  }
  if (!(await confirmFileCopy(attachments.length))) {
    return 'cancelled';
  }
  await clipboardQueue.add(() => copyFiles(attachments, message.sent_at));
  return 'copied';
}
