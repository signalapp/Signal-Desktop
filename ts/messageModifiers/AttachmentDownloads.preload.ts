// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import lodash from 'lodash';
import { createLogger } from '../logging/log.std.ts';
import * as Bytes from '../Bytes.std.ts';
import type { MessageAttachmentType } from '../types/AttachmentDownload.std.ts';

import type { AttachmentType } from '../types/Attachment.std.ts';
import {
  doAttachmentsOnSameMessageMatch,
  isDownloaded,
} from '../util/Attachment.std.ts';
import {
  readAttachmentData,
  maybeDeleteAttachmentFile,
} from '../util/migrations.preload.ts';
import { getMessageById } from '../messages/getMessageById.dom.ts';
import { isStory } from '../messages/helpers.std.ts';
import { trimMessageWhitespace } from '../types/BodyRange.std.ts';
import type { LinkPreviewType } from '../types/message/LinkPreviews.std.ts';
import { getValidLinkPreviews } from '../util/getValidLinkPreviews.node.ts';

const { omit } = lodash;

const log = createLogger('AttachmentDownloads');

export async function markAttachmentAsCorrupted(
  messageId: string,
  attachment: AttachmentType
): Promise<void> {
  const message = await getMessageById(messageId);

  if (!message) {
    return;
  }

  if (!attachment.path) {
    throw new Error(
      "Attachment can't be marked as corrupted because it wasn't loaded"
    );
  }

  // We intentionally don't check in quotes/stickers/contacts/... here,
  // because this function should be called only for something that can
  // be displayed as a generic attachment.
  const attachments: ReadonlyArray<AttachmentType> =
    message.get('attachments') || [];

  let changed = false;
  const newAttachments = attachments.map(existing => {
    if (existing.path !== attachment.path) {
      return existing;
    }
    changed = true;

    return {
      ...existing,
      isCorrupted: true,
    };
  });

  if (!changed) {
    throw new Error(
      "Attachment can't be marked as corrupted because it wasn't found"
    );
  }

  log.info('markAttachmentAsCorrupted: marking an attachment as corrupted');

  message.set({
    attachments: newAttachments,
  });
}

export class AttachmentNotNeededForMessageError extends Error {
  public readonly attachment: AttachmentType;

  constructor(attachment: AttachmentType) {
    super('AttachmentNotNeededForMessageError');
    this.attachment = attachment;
  }
}

// Receive-time validation only saw the truncated body
function getValidLinkPreviewsForFullBody(
  previews: ReadonlyArray<LinkPreviewType> | undefined,
  body: string | undefined,
  options: { isStory: boolean; logId: string }
): ReadonlyArray<LinkPreviewType> | undefined {
  if (previews == null) {
    return undefined;
  }

  const validPreviews = getValidLinkPreviews(previews, body, {
    isStory: options.isStory,
  });

  const eliminatedCount = previews.length - validPreviews.length;
  if (eliminatedCount > 0) {
    log.warn(
      `${options.logId}: Eliminated ${eliminatedCount} previews with invalid urls`
    );
  }

  return validPreviews;
}

export async function addAttachmentToMessage(
  messageId: string,
  attachment: AttachmentType,
  jobLogId: string,
  { type }: { type: MessageAttachmentType }
): Promise<void> {
  const logPrefix = `${jobLogId}/addAttachmentToMessage`;
  const message = await getMessageById(messageId);

  if (!message) {
    return;
  }

  if (type === 'long-message') {
    let handledAnywhere = false;
    let attachmentData: Uint8Array<ArrayBuffer> | undefined;

    try {
      if (attachment.path) {
        attachmentData = await readAttachmentData(attachment);
      }

      const editHistory = message.get('editHistory');
      if (editHistory) {
        let handledInEditHistory = false;

        const newEditHistory = editHistory.map(edit => {
          if (!edit.bodyAttachment) {
            return edit;
          }
          if (isDownloaded(edit.bodyAttachment)) {
            return edit;
          }
          // This attachment isn't destined for this edit
          if (
            !doAttachmentsOnSameMessageMatch(edit.bodyAttachment, attachment)
          ) {
            return edit;
          }

          handledInEditHistory = true;
          handledAnywhere = true;

          // Attachment wasn't downloaded yet.
          if (!attachmentData) {
            return {
              ...edit,
              bodyAttachment: attachment,
            };
          }

          const editBody = trimMessageWhitespace({
            body: Bytes.toString(attachmentData),
            bodyRanges: edit.bodyRanges,
          });
          const preview = getValidLinkPreviewsForFullBody(
            edit.preview,
            editBody.body,
            { isStory: false, logId: logPrefix }
          );

          return {
            ...edit,
            ...editBody,
            bodyAttachment: attachment,
            preview,
          };
        });

        if (handledInEditHistory) {
          message.set({ editHistory: newEditHistory });
        }
      }

      const existingBodyAttachment = message.get('bodyAttachment');
      // A bodyAttachment download might apply only to an edit, and not the top-level
      if (!existingBodyAttachment) {
        return;
      }
      if (isDownloaded(existingBodyAttachment)) {
        return;
      }
      if (
        !doAttachmentsOnSameMessageMatch(existingBodyAttachment, attachment)
      ) {
        return;
      }

      handledAnywhere = true;

      // Attachment wasn't downloaded yet.
      if (!attachmentData) {
        message.set({
          bodyAttachment: attachment,
        });
        return;
      }

      const messageBody = trimMessageWhitespace({
        body: Bytes.toString(attachmentData),
        bodyRanges: message.get('bodyRanges'),
      });
      const preview = getValidLinkPreviewsForFullBody(
        message.get('preview'),
        messageBody.body,
        { isStory: isStory(message.attributes), logId: logPrefix }
      );

      message.set({
        bodyAttachment: attachment,
        ...messageBody,
        preview,
      });
    } finally {
      if (attachment.path) {
        await maybeDeleteAttachmentFile(attachment.path);
      }
      if (!handledAnywhere) {
        // oxlint-disable-next-line no-unsafe-finally
        throw new AttachmentNotNeededForMessageError(attachment);
      }
    }
    return;
  }

  let foundPlaceForAttachment = false;

  const maybeReplaceAttachment = (existing: AttachmentType): AttachmentType => {
    if (isDownloaded(existing)) {
      return existing;
    }

    if (!doAttachmentsOnSameMessageMatch(existing, attachment)) {
      return existing;
    }

    foundPlaceForAttachment = true;
    return attachment;
  };

  if (type === 'attachment') {
    const attachments = message.get('attachments');

    let handledInEditHistory = false;

    const editHistory = message.get('editHistory');
    if (editHistory) {
      const newEditHistory = editHistory.map(edit => {
        if (!edit.attachments) {
          return edit;
        }

        return {
          ...edit,
          // Loop through all the attachments to find the attachment we intend
          // to replace.
          attachments: edit.attachments.map(item => {
            const newItem = maybeReplaceAttachment(item);
            handledInEditHistory ||= item !== newItem;
            return newItem;
          }),
        };
      });

      if (handledInEditHistory) {
        message.set({ editHistory: newEditHistory });
      }
    }

    if (attachments) {
      message.set({
        attachments: attachments.map(maybeReplaceAttachment),
      });
    }

    if (!foundPlaceForAttachment) {
      throw new AttachmentNotNeededForMessageError(attachment);
    }

    return;
  }

  if (type === 'preview') {
    const preview = message.get('preview');

    let handledInEditHistory = false;

    const editHistory = message.get('editHistory');
    if (editHistory) {
      const newEditHistory = editHistory.map(edit => {
        if (!edit.preview) {
          return edit;
        }

        return {
          ...edit,
          preview: edit.preview.map(item => {
            if (!item.image) {
              return item;
            }

            const newImage = maybeReplaceAttachment(item.image);
            handledInEditHistory ||= item.image !== newImage;
            return { ...item, image: newImage };
          }),
        };
      });

      if (handledInEditHistory) {
        message.set({ editHistory: newEditHistory });
      }
    }

    if (preview) {
      message.set({
        preview: preview.map(item => {
          if (!item.image) {
            return item;
          }
          return {
            ...item,
            image: maybeReplaceAttachment(item.image),
          };
        }),
      });
    }

    if (!foundPlaceForAttachment) {
      throw new AttachmentNotNeededForMessageError(attachment);
    }

    return;
  }

  if (type === 'contact') {
    const contacts = message.get('contact');
    if (!contacts?.length) {
      throw new Error(`${logPrefix}: no contacts, cannot add attachment!`);
    }

    const newContacts = contacts.map(contact => {
      if (!contact.avatar?.avatar) {
        return contact;
      }

      const existingAttachment = contact.avatar.avatar;

      const newAttachment = maybeReplaceAttachment(existingAttachment);
      if (existingAttachment !== newAttachment) {
        return {
          ...contact,
          avatar: { ...contact.avatar, avatar: newAttachment },
        };
      }
      return contact;
    });

    if (!foundPlaceForAttachment) {
      throw new AttachmentNotNeededForMessageError(attachment);
    }

    message.set({ contact: newContacts });
    return;
  }

  if (type === 'quote') {
    const quote = message.get('quote');
    const editHistory = message.get('editHistory');
    let handledInEditHistory = false;
    if (editHistory) {
      const newEditHistory = editHistory.map(edit => {
        if (!edit.quote) {
          return edit;
        }

        return {
          ...edit,
          quote: {
            ...edit.quote,
            attachments: edit.quote.attachments.map(item => {
              const { thumbnail } = item;
              if (!thumbnail) {
                return item;
              }

              const newThumbnail = maybeReplaceAttachment(thumbnail);
              if (thumbnail !== newThumbnail) {
                handledInEditHistory = true;
              }
              return { ...item, thumbnail: omit(newThumbnail, 'thumbnail') };
            }),
          },
        };
      });

      if (handledInEditHistory) {
        message.set({ editHistory: newEditHistory });
      }
    }

    if (quote) {
      const newQuote = {
        ...quote,
        attachments: quote.attachments.map(item => {
          const { thumbnail } = item;
          if (!thumbnail) {
            return item;
          }

          return {
            ...item,
            thumbnail: maybeReplaceAttachment(omit(thumbnail, 'thumbnail')),
          };
        }),
      };

      message.set({ quote: newQuote });
    }

    if (!foundPlaceForAttachment) {
      throw new AttachmentNotNeededForMessageError(attachment);
    }

    return;
  }

  if (type === 'sticker') {
    const sticker = message.get('sticker');
    if (!sticker) {
      throw new Error(`${logPrefix}: sticker didn't exist`);
    }

    message.set({
      sticker: {
        ...sticker,
        data: sticker.data ? maybeReplaceAttachment(sticker.data) : attachment,
      },
    });

    if (!foundPlaceForAttachment) {
      throw new AttachmentNotNeededForMessageError(attachment);
    }

    return;
  }

  throw new Error(`${logPrefix}: Unknown job type ${type}`);
}
