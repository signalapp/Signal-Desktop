// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from '../logging/log.std.ts';

import { explodePromise } from '../util/explodePromise.std.ts';

import { saveNewMessageBatcher } from '../util/messageBatcher.preload.ts';
import { handleAttachmentDownloadsForNewMessage } from '../util/queueAttachmentDownloads.preload.ts';
import {
  modifyTargetMessage,
  ModifyTargetMessageResult,
} from '../util/modifyTargetMessage.preload.ts';
import { isStory } from './helpers.std.ts';
import { drop } from '../util/drop.std.ts';

import type { ConversationModel } from '../models/conversations.preload.ts';
import type { MessageModel } from '../models/messages.dom.ts';
import { maybeNotify } from './maybeNotify.preload.ts';

const log = createLogger('saveAndNotify');

export async function saveAndNotify(
  message: MessageModel,
  conversation: ConversationModel,
  confirm: () => void
): Promise<void> {
  const { resolve, promise } = explodePromise<void>();
  try {
    conversation.addSavePromise(promise);

    await saveNewMessageBatcher.add(message.attributes);

    log.info('Message saved', message.get('sent_at'));

    // Once the message is saved to DB, we queue attachment downloads
    await handleAttachmentDownloadsForNewMessage(message, conversation);

    // We'd like to check for deletions before scheduling downloads, but if an edit
    //   comes in, we want to have kicked off attachment downloads for the original
    //   message.
    const result = await modifyTargetMessage(message, conversation, {
      isFirstRun: false,
      skipEdits: false,
    });
    if (result === ModifyTargetMessageResult.Deleted) {
      confirm();
      return;
    }

    drop(conversation.onNewMessage(message));

    drop(
      maybeNotify({
        kind: 'normalMessage',
        message: message.attributes,
        conversation,
      })
    );

    // Increment the sent message count if this is an outgoing message
    if (message.get('type') === 'outgoing') {
      conversation.incrementSentMessageCount();
    }

    window.Whisper.events.emit('incrementProgress');
    confirm();

    if (!isStory(message.attributes)) {
      conversation.throttledUpdateUnread();
    }
  } finally {
    resolve();
    conversation.removeSavePromise(promise);
  }
}
