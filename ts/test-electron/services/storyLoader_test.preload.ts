// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v7 as generateUuid } from 'uuid';

import {
  getStoriesForRedux,
  loadStories,
} from '../../services/storyLoader.preload.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';
import { IMAGE_PNG } from '../../types/MIME.std.ts';
import { postSaveUpdates } from '../../util/cleanup.preload.ts';
import { DurationInSeconds } from '../../util/durations/index.std.ts';
import type { MessageAttributesType } from '../../model-types.std.ts';

describe('storyLoader', () => {
  beforeEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.user.setAciAndDeviceId(generateAci(), 1);
    await window.ConversationController.load();
  });

  afterEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.fetch({ DataReader, DataWriter });
  });

  function createImageStory(
    overrides: Partial<MessageAttributesType> = {}
  ): MessageAttributesType {
    const now = Date.now();
    return {
      id: generateUuid(),
      type: 'story',
      conversationId: 'conversationId',
      sourceServiceId: generateAci(),
      sourceDevice: 1,
      sent_at: now,
      timestamp: now,
      received_at: now,
      received_at_ms: now,
      expirationStartTimestamp: now,
      expireTimer: DurationInSeconds.fromDays(1),
      attachments: [{ contentType: IMAGE_PNG, size: 128 }],
      ...overrides,
    };
  }

  describe('getStoriesForRedux', () => {
    it('skips a story that cannot be loaded', async () => {
      const story = createImageStory();
      // Only text stories can have a link preview
      const malformed = createImageStory({
        preview: [{ url: 'https://signal.org' }],
      });

      await DataWriter.saveMessages([story, malformed], {
        forceSave: true,
        ourAci: itemStorage.user.getCheckedAci(),
        postSaveUpdates,
      });

      await loadStories();

      assert.deepEqual(
        getStoriesForRedux().map(item => item.messageId),
        [story.id]
      );
    });
  });
});
