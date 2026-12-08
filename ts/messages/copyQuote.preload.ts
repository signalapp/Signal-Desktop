// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from '../logging/log.std.ts';
import type {
  MessageAttributesType,
  QuotedMessageType,
} from '../model-types.std.ts';
import { SignalService } from '../protobuf/index.std.ts';
import {
  isGiftBadge,
  isTapToView,
} from '../state/selectors/message.preload.ts';
import type { ProcessedQuote } from '../textsecure/Types.d.ts';
import { IMAGE_JPEG } from '../types/MIME.std.ts';
import { VERSION_NEEDED_FOR_DISPLAY } from '../types/Message2.dom.ts';
import { strictAssert } from '../util/assert.std.ts';
import { getQuoteBodyText } from '../util/getQuoteBodyText.std.ts';
import { isQuoteAMatch } from './quotes.dom.ts';
import { messageHasPaymentEvent } from './payments.std.ts';
import * as Errors from '../types/errors.std.ts';
import type { MessageModel } from '../models/messages.dom.ts';
import { backupsService } from '../services/backups/index.preload.ts';
import { isDownloadable } from '../util/Attachment.std.ts';

const log = createLogger('copyQuote');
const { i18n } = window.SignalContext;

export type MinimalMessageCache = Readonly<{
  findBySentAt: (
    sentAt: number,
    predicate: (attributes: MessageModel) => boolean
  ) => Promise<MessageModel | undefined>;
  upgradeSchema: (
    message: MessageModel,
    minSchemaVersion: number
  ) => Promise<void>;
  register: (message: MessageModel) => MessageModel;
}>;

export type CopyQuoteOptionsType = Readonly<{
  messageCache?: MinimalMessageCache;
}>;

export const copyFromQuotedMessage = async (
  quote: ProcessedQuote,
  conversationId: string,
  quotingMessageType: MessageAttributesType['type'],
  options: CopyQuoteOptionsType = {}
): Promise<QuotedMessageType> => {
  const { messageCache = window.MessageCache } = options;
  const { id } = quote;
  strictAssert(id, 'Quote must have an id');

  const result: QuotedMessageType = {
    id,
    authorAci: quote.authorAci,
    groupId: quote.groupId ?? undefined,
    text: quote.text,
    attachments: quote.attachments.slice(),
    bodyRanges: quote.bodyRanges?.slice(),

    // Just placeholder values for the fields
    referencedMessageNotFound: false,
    isGiftBadge: quote.type === SignalService.DataMessage.Quote.Type.GIFT_BADGE,
    isViewOnce: false,
  };

  const queryMessage = await messageCache.findBySentAt(
    id,
    (message: MessageModel) => {
      return isQuoteAMatch({
        candidateQuotedMessage: message.attributes,
        quotingConversationId: conversationId,
        quotingMessageType,
        quote: result,
      });
    }
  );

  if (queryMessage == null) {
    result.referencedMessageNotFound = true;
    return result;
  }

  if (queryMessage) {
    await copyQuoteContentFromOriginal(queryMessage, result, options);
  }

  return result;
};

export const copyQuoteContentFromOriginal = async (
  message: MessageModel,
  quote: QuotedMessageType,
  { messageCache = window.MessageCache }: CopyQuoteOptionsType = {}
): Promise<void> => {
  const { attachments } = quote;
  const quoteAttachment = attachments ? attachments[0] : undefined;

  if (isTapToView(message.attributes, true)) {
    // oxlint-disable-next-line no-param-reassign
    quote.text = undefined;
    // oxlint-disable-next-line no-param-reassign
    quote.attachments = [
      {
        contentType: IMAGE_JPEG,
      },
    ];
    // oxlint-disable-next-line no-param-reassign
    quote.isViewOnce = true;

    return;
  }

  // oxlint-disable-next-line no-param-reassign
  quote.isViewOnce = false;

  // We should copy things that contribute to the type of message,
  // but not copy any of the contents of the message.
  if (message.attributes.deletedForEveryone) {
    // oxlint-disable-next-line no-param-reassign
    quote.referencedMessageNotFound = true;
    return;
  }

  const isMessageAGiftBadge = isGiftBadge(message.attributes);
  if (isMessageAGiftBadge !== quote.isGiftBadge) {
    log.warn(
      `copyQuoteContentFromOriginal: Quote.isGiftBadge: ${quote.isGiftBadge}, isGiftBadge(message): ${isMessageAGiftBadge}`
    );
    // oxlint-disable-next-line no-param-reassign
    quote.isGiftBadge = isMessageAGiftBadge;
  }
  if (isMessageAGiftBadge) {
    // oxlint-disable-next-line no-param-reassign
    quote.text = undefined;
    // oxlint-disable-next-line no-param-reassign
    quote.attachments = [];

    return;
  }

  if (messageHasPaymentEvent(message.attributes)) {
    // oxlint-disable-next-line no-param-reassign
    quote.payment = message.get('payment');
  }

  // oxlint-disable-next-line no-param-reassign
  quote.text = getQuoteBodyText({
    messageAttributes: message.attributes,
    id: quote.id,
    i18n,
  });
  // oxlint-disable-next-line no-param-reassign
  quote.bodyRanges = message.attributes.bodyRanges;

  if (!quoteAttachment || !quoteAttachment.contentType) {
    return;
  }

  try {
    await messageCache.upgradeSchema(message, VERSION_NEEDED_FOR_DISPLAY);
  } catch (error) {
    log.error(
      'Problem upgrading message quoted message from database',
      Errors.toLogFormat(error)
    );
    return;
  }

  const {
    attachments: queryAttachments = [],
    preview: queryPreview = [],
    sticker,
  } = message.attributes;

  if (queryAttachments.length > 0) {
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const queryFirst = queryAttachments[0]!;
    const { thumbnail: quotedThumbnail } = queryFirst;
    const hasMediaBackups = backupsService.hasMediaBackups();

    if (quotedThumbnail && quotedThumbnail.path) {
      quoteAttachment.thumbnail = {
        ...quotedThumbnail,
        copied: true,
      };
    } else if (
      !quoteAttachment.thumbnail ||
      !isDownloadable(queryFirst, { hasMediaBackups })
    ) {
      quoteAttachment.contentType = queryFirst.contentType;
      quoteAttachment.fileName = queryFirst.fileName;
      quoteAttachment.thumbnail = undefined;
    } else {
      // there is a thumbnail, but the original message attachment has not been
      // downloaded yet, so we leave the quote attachment as is for now
    }
  }

  if (queryPreview.length > 0) {
    // oxlint-disable-next-line typescript/no-non-null-assertion
    const { image: quotedPreviewImage } = queryPreview[0]!;
    if (quotedPreviewImage && quotedPreviewImage.path) {
      quoteAttachment.thumbnail = {
        ...quotedPreviewImage,
        copied: true,
      };
    }
  }

  if (sticker && sticker.data && sticker.data.path) {
    quoteAttachment.thumbnail = {
      ...sticker.data,
      copied: true,
    };
  }
};
