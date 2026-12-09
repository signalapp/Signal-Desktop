// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { AttachmentType } from '../types/Attachment.std.ts';
import type { LoggerType } from '../types/Logging.std.ts';
import { getLocalAttachmentUrl } from './getLocalAttachmentUrl.std.ts';
import { toLogFormat } from '../types/errors.std.ts';
import { isValidDuration } from './isValidDuration.std.ts';

export async function captureAudioDuration(
  attachment: AttachmentType,
  {
    logger,
  }: {
    logger: LoggerType;
  }
): Promise<AttachmentType> {
  if (attachment.duration) {
    return attachment;
  }

  const audio = new window.Audio();
  audio.muted = true;
  audio.src = getLocalAttachmentUrl(attachment);

  try {
    await new Promise<void>((resolve, reject) => {
      audio.addEventListener('loadedmetadata', () => {
        resolve();
      });

      audio.addEventListener('error', event => {
        const error = new Error(
          `Failed to load audio from due to error: ${event.type}`
        );
        reject(error);
      });
    });
  } catch (error) {
    logger.warn(`captureAudioDuration failed ${toLogFormat(error)}`);
    return attachment;
  }

  if (isValidDuration(audio.duration)) {
    return {
      ...attachment,
      duration: audio.duration,
    };
  }

  return attachment;
}
