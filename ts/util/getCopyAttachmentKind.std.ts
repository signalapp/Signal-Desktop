// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AttachmentType } from '../types/Attachment.std.ts';
import * as MIME from '../types/MIME.std.ts';
import {
  isGIF,
  isImageAttachment,
  isVideoAttachment,
} from './Attachment.std.ts';

export type CopyAttachmentKind = 'image' | 'gif' | 'video' | 'file' | 'files';

export type CopyAttachmentInput = Readonly<{
  attachments: ReadonlyArray<AttachmentType>;
  sticker: AttachmentType | undefined;
  isViewOnce: boolean;
  isDeletedForEveryone: boolean;
  isBlockedByMessageRequest: boolean;
}>;

function isHidden(input: CopyAttachmentInput): boolean {
  return (
    input.isViewOnce ||
    input.isDeletedForEveryone ||
    input.isBlockedByMessageRequest
  );
}

function getSingleAttachmentKind(
  attachment: AttachmentType
): CopyAttachmentKind {
  if (isGIF(attachment) || MIME.isGif(attachment.contentType)) {
    return 'gif';
  }
  if (isImageAttachment(attachment)) {
    return 'image';
  }
  if (isVideoAttachment(attachment, 'transcodable')) {
    return 'video';
  }
  return 'file';
}

/** Decides whether "Copy …" is offered for a message, and with which label. */
export function getCopyAttachmentKind(
  input: CopyAttachmentInput
): CopyAttachmentKind | null {
  if (isHidden(input)) {
    return null;
  }
  if (input.sticker) {
    return input.sticker.path ? 'image' : null;
  }
  const { attachments } = input;
  const [first] = attachments;
  if (!first || !attachments.every(attachment => Boolean(attachment.path))) {
    return null;
  }
  return attachments.length > 1 ? 'files' : getSingleAttachmentKind(first);
}
