// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AttachmentType } from '../types/Attachment.std.ts';
import { APPLICATION_OCTET_STREAM } from '../types/MIME.std.ts';
import { getSuggestedFilename } from './Attachment.std.ts';
import { getLocalAttachmentUrl } from './getLocalAttachmentUrl.std.ts';
import { isFileDangerous } from './isFileDangerous.std.ts';

// Only macOS writes the dropped file straight to the destination (file
// promise). Chromium on Windows downloads it to %TEMP% first and deletes it
// only after a reboot; Linux has no download drag.
const DOWNLOAD_DRAG_PLATFORM = 'darwin';

function canServe(attachment: AttachmentType): boolean {
  if (attachment.path == null) {
    return false;
  }
  // The attachment:// handler needs the local key and size to decrypt v2.
  return (
    attachment.version !== 2 ||
    (attachment.localKey != null && attachment.size != null)
  );
}

/**
 * Value for dataTransfer.setData('DownloadURL', …): `<mime>:<name>:<url>`.
 * The drop target makes Chromium fetch the URL, so Signal decrypts on demand
 * and never writes plaintext itself. Null when the attachment can't be
 * dragged out.
 */
export function getAttachmentDownloadUrl({
  attachment,
  timestamp,
  platform,
}: Readonly<{
  attachment: AttachmentType;
  timestamp: number;
  platform: string;
}>): string | null {
  if (platform !== DOWNLOAD_DRAG_PLATFORM || !canServe(attachment)) {
    return null;
  }
  const fileName = getSuggestedFilename({ attachment, timestamp });
  if (isFileDangerous(fileName)) {
    return null;
  }
  const safeName = fileName.replaceAll(':', '_');
  // Not attachment.contentType: it comes from the sender unvalidated, so a
  // ':' in it could rewrite the name and URL fields, and Chromium appends the
  // MIME type's extension to an extensionless name, which could turn
  // "Invoice" into "Invoice.exe" after the isFileDangerous check.
  return `${APPLICATION_OCTET_STREAM}:${safeName}:${getLocalAttachmentUrl(attachment)}`;
}
