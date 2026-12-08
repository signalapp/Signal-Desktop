// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { MessageModel } from '../models/messages.dom.ts';

import { getMessageIdForLogging } from './idForLogging.dom.ts';

import { createLogger } from '../logging/log.std.ts';
import { isQuoteAMatch } from '../messages/quotes.dom.ts';
import { shouldTryToCopyFromQuotedMessage } from '../messages/helpers.std.ts';
import { copyQuoteContentFromOriginal } from '../messages/copyQuote.preload.ts';
import { maybeDeleteAttachmentFile } from './migrations.preload.ts';

const log = createLogger('doubleCheckMissingQuoteReference');

export async function doubleCheckMissingQuoteReference(
  message: MessageModel
): Promise<void> {
  const logId = getMessageIdForLogging(message.attributes);

  const quote = message.get('quote');
  if (!quote) {
    log.warn(`${logId}: Missing quote!`);
    return;
  }

  const { authorAci, author, id: sentAt, referencedMessageNotFound } = quote;
  const contact = window.ConversationController.get(authorAci || author);

  // Is the quote really without a reference? Check with our in memory store
  // first to make sure it's not there.
  if (
    contact &&
    shouldTryToCopyFromQuotedMessage({
      referencedMessageNotFound,
      quoteAttachment: quote.attachments.at(0),
    })
  ) {
    const matchingMessage = await window.MessageCache.findBySentAt(
      Number(sentAt),
      model =>
        isQuoteAMatch({
          candidateQuotedMessage: model.attributes,
          quotingConversationId: message.get('conversationId'),
          quotingMessageType: message.attributes.type,
          quote,
        })
    );

    if (!matchingMessage) {
      log.info(`${logId}: No match for ${sentAt}.`);
      return;
    }

    if (matchingMessage.get('deletedForEveryone')) {
      log.info(`${logId}: Match for ${sentAt} was deleted for everyone.`);
      return;
    }

    const existingThumbnailPath = quote.attachments[0]?.thumbnail?.path;

    message.set({
      quote: {
        ...quote,
        referencedMessageNotFound: false,
      },
    });

    log.info(`${logId}: Found match for ${sentAt}, updating.`);

    await copyQuoteContentFromOriginal(matchingMessage, quote);
    message.set({
      quote: {
        ...quote,
        referencedMessageNotFound: false,
      },
    });

    await window.MessageCache.saveMessage(message.attributes);

    if (existingThumbnailPath) {
      await maybeDeleteAttachmentFile(existingThumbnailPath);
    }
  }
}
