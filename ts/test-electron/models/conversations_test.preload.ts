// Copyright 2014 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import * as sinon from 'sinon';
import { assert } from 'chai';
import { v7 as generateUuid } from 'uuid';

import * as Bytes from '../../Bytes.std.ts';
import { actions as storyActions } from '../../state/ducks/stories.preload.ts';
import { noopAction } from '../../state/ducks/noop.std.ts';
import { reducer as rootReducer } from '../../state/reducer.preload.ts';
import { getFakeStoryView } from '../../test-helpers/getFakeStory.dom.tsx';
import { enqueuePollCreateForSend } from '../../util/enqueuePollCreateForSend.dom.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { SendStatus } from '../../messages/MessageSendState.std.ts';
import { IMAGE_PNG } from '../../types/MIME.std.ts';
import { MessageModel } from '../../models/messages.dom.ts';
import { DurationInSeconds } from '../../util/durations/index.std.ts';
import { ConversationModel } from '../../models/conversations.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { strictAssert } from '../../util/assert.std.ts';
import {
  generateAci,
  generatePni,
} from '../../test-helpers/serviceIdUtils.std.ts';

describe('Conversations', () => {
  async function resetConversationController(): Promise<void> {
    window.ConversationController.reset();
    await window.ConversationController.load();
  }

  after(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
  });

  beforeEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.user.setCredentials({
      number: '+15550000000',
      aci: generateAci(),
      pni: generatePni(),
      deviceId: 2,
      deviceName: 'my device',
      password: 'password',
    });
    await resetConversationController();
  });

  it('preserves the chat draft when sending a poll', async () => {
    const conversation = await window.ConversationController.getOrCreateAndWait(
      Bytes.toBase64(new Uint8Array(32).fill(7)),
      'group',
      {
        groupVersion: 2,
        masterKey: Bytes.toBase64(new Uint8Array(32).fill(8)),
        name: 'Test group',
      }
    );
    const send = sinon.stub(conversation, 'enqueueMessageForSend').resolves();
    try {
      await enqueuePollCreateForSend(conversation, {
        question: 'Which day?',
        options: ['Monday', 'Tuesday'],
        allowMultiple: false,
      });
      assert.isTrue(send.firstCall.args[1]?.dontClearDraft);
    } finally {
      send.restore();
    }
  });

  it('preserves the chat draft when replying to a story', async () => {
    const conversation = await window.ConversationController.getOrCreateAndWait(
      generateAci(),
      'private'
    );
    const story = getFakeStoryView();
    const state = rootReducer(undefined, noopAction('test'));
    const send = sinon.stub(conversation, 'enqueueMessageForSend').resolves();
    try {
      await storyActions.replyToStory(
        conversation.id,
        'Reply',
        [],
        Date.now(),
        story
      )(sinon.spy(), () => ({
        ...state,
        stories: {
          ...state.stories,
          stories: [
            {
              conversationId: conversation.id,
              messageId: story.messageId,
              timestamp: story.timestamp,
              type: 'story',
              sourceDevice: 1,
              expirationStartTimestamp: story.timestamp,
              expireTimer: DurationInSeconds.DAY,
            },
          ],
        },
      }));
      assert.isTrue(send.firstCall.args[1]?.dontClearDraft);
    } finally {
      send.restore();
    }
  });

  it('updates lastMessage even in race conditions with db', async () => {
    // Creating a fake conversation
    const conversation = new ConversationModel({
      avatars: [],
      id: generateUuid(),
      e164: '+15551234567',
      serviceId: generateAci(),
      type: 'private',
      inbox_position: 0,
      isPinned: false,
      markedUnread: false,
      lastMessageDeletedForEveryone: false,
      messageCount: 0,
      sentMessageCount: 0,
      profileSharing: true,
      version: 0,
      expireTimerVersion: 1,
      lastMessage: 'starting value',
    });

    await window.ConversationController.load();
    await window.ConversationController.getOrCreateAndWait(
      conversation.attributes.e164 ?? null,
      conversation.attributes.type,
      conversation.attributes
    );

    // Creating a fake message
    const now = Date.now();
    let message = new MessageModel({
      attachments: [],
      body: 'bananas',
      conversationId: conversation.id,
      expirationStartTimestamp: now,
      id: generateUuid(),
      received_at: now,
      sent_at: now,
      timestamp: now,
      type: 'outgoing',
      sendStateByConversationId: {
        [conversation.id]: {
          status: SendStatus.Sent,
          updatedAt: now,
        },
      },
    });

    // Saving to db and updating the convo's last message
    await window.MessageCache.saveMessage(message.attributes, {
      forceSave: true,
    });
    message = window.MessageCache.register(message);
    await DataWriter.updateConversation(conversation.attributes);
    await conversation.updateLastMessage();

    // Should be set to bananas because that's the last message sent.
    assert.strictEqual(conversation.get('lastMessage'), 'bananas');

    // Erasing message contents (DOE)
    message.set({
      isErased: true,
      body: '',
      bodyRanges: undefined,
      attachments: [],
      quote: undefined,
      contact: [],
      sticker: undefined,
      preview: [],
    });

    // Not saving the message to db on purpose
    // to simulate that a save hasn't taken place yet.

    // Updating convo's last message, should pick it up from memory
    await conversation.updateLastMessage();

    assert.strictEqual(conversation.get('lastMessage'), '');
  });

  it('only produces attachments on a quote with an image', async () => {
    // Creating a fake conversation
    const conversation = new ConversationModel({
      avatars: [],
      id: generateUuid(),
      e164: '+15551234567',
      serviceId: generateAci(),
      type: 'private',
      inbox_position: 0,
      isPinned: false,
      markedUnread: false,
      lastMessageDeletedForEveryone: false,
      messageCount: 0,
      sentMessageCount: 0,
      profileSharing: true,
      version: 0,
      expireTimerVersion: 1,
    });

    const resultNoImage = await conversation.getQuoteAttachment(
      [],
      [
        {
          url: 'https://sometest.signal.org/',
          isCallLink: false,
        },
      ]
    );

    assert.deepEqual(resultNoImage, []);

    const [resultWithImage] = await conversation.getQuoteAttachment(
      [],
      [
        {
          url: 'https://sometest.signal.org/',
          image: {
            contentType: IMAGE_PNG,
            size: 100,
          },
          isCallLink: false,
        },
      ]
    );

    assert.equal(resultWithImage?.contentType, 'image/png');
    assert.equal(resultWithImage?.fileName, null);
  });

  describe('updateExpirationTimer', () => {
    it('always updates if `isInitialSync` is true', async () => {
      const conversation =
        await window.ConversationController.getOrCreateAndWait(
          generateUuid(),
          'private',
          {
            expireTimerVersion: 42,
            expireTimer: DurationInSeconds.WEEK,
          }
        );

      // Without isInitialSync, ignores
      await conversation.updateExpirationTimer(DurationInSeconds.DAY, {
        reason: 'test',
        source: 'test',
        version: 3,
      });

      assert.equal(conversation.getExpireTimerVersion(), 42);
      assert.equal(conversation.get('expireTimer'), DurationInSeconds.WEEK);

      // With isInitialSync, overwrites
      await conversation.updateExpirationTimer(DurationInSeconds.DAY, {
        reason: 'test',
        source: 'test',
        version: 3,
        isInitialSync: true,
      });

      assert.equal(conversation.getExpireTimerVersion(), 3);
      assert.equal(conversation.get('expireTimer'), DurationInSeconds.DAY);
    });
  });

  it('setting a duplicate username clears it from existing conversations', async () => {
    const alice = await window.ConversationController.getOrCreateAndWait(
      generateAci(),
      'private',
      { active_at: 10 }
    );
    const bob = await window.ConversationController.getOrCreateAndWait(
      generateAci(),
      'private',
      { active_at: 1 }
    );

    await alice.updateUsername('username.12');
    await bob.updateUsername('username.12');

    assert.strictEqual(alice.get('username'), undefined);
    assert.strictEqual(bob.get('username'), 'username.12');

    await DataWriter.flushUpdateConversationBatcher();

    const aliceInDb = await DataReader.getConversationById(alice.attributes.id);
    const bobInDb = await DataReader.getConversationById(bob.attributes.id);

    strictAssert(aliceInDb, 'must exist');
    strictAssert(bobInDb, 'must exist');

    assert.strictEqual(aliceInDb.username, undefined);
    assert.strictEqual(bobInDb.username, 'username.12');
  });
});
