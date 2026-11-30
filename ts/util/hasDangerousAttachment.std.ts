// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AttachmentType } from '../types/Attachment.std.ts';
import { getSuggestedFilename } from './Attachment.std.ts';
import { isFileDangerous } from './isFileDangerous.std.ts';

/** Same rule as the save actions in ducks/conversations. */
export function hasDangerousAttachment(
  attachments: ReadonlyArray<AttachmentType>
): boolean {
  return attachments.some(attachment =>
    isFileDangerous(
      attachment.fileName ||
        getSuggestedFilename({ attachment, scenario: 'saving-locally' })
    )
  );
}
