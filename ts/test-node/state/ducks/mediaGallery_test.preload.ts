// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v4 as generateUuid } from 'uuid';

import { actions as conversationsActions } from '../../../state/ducks/conversations.preload.ts';
import {
  getEmptyState,
  reducer,
} from '../../../state/ducks/mediaGallery.preload.ts';
import type { MediaGalleryStateType } from '../../../state/ducks/mediaGallery.preload.ts';
import type { ReadonlyMessageAttributesType } from '../../../model-types.std.ts';
import { IMAGE_JPEG } from '../../../types/MIME.std.ts';
import { generateAci } from '../../../test-helpers/serviceIdUtils.std.ts';

describe('both/state/ducks/mediaGallery', () => {
  const conversationId = generateUuid();

  function getLoadedState(): MediaGalleryStateType {
    return {
      ...getEmptyState(),
      loading: false,
      conversationId,
      haveOldestMedia: true,
      haveOldestAudio: true,
      haveOldestLink: true,
      haveOldestDocument: true,
    };
  }

  function getMessage(
    overrides: Partial<ReadonlyMessageAttributesType> = {}
  ): ReadonlyMessageAttributesType {
    const now = Date.now();

    return {
      id: generateUuid(),
      type: 'incoming',
      conversationId,
      sourceServiceId: generateAci(),
      sent_at: now,
      received_at: now,
      received_at_ms: now,
      timestamp: now,
      attachments: [
        {
          contentType: IMAGE_JPEG,
          size: 128,
          path: 'ab/abcdef',
        },
      ],
      ...overrides,
    };
  }

  describe('MESSAGE_CHANGED', () => {
    const { messageChanged } = conversationsActions;

    it('adds media of a changed message', () => {
      const message = getMessage();
      const nextState = reducer(
        getLoadedState(),
        messageChanged(message.id, conversationId, message)
      );

      assert.lengthOf(nextState.media, 1);
      assert.strictEqual(nextState.media[0]?.message.id, message.id);
    });

    it('does not add media of a view-once message', () => {
      const state = getLoadedState();
      const message = getMessage({ isViewOnce: true });
      const nextState = reducer(
        state,
        messageChanged(message.id, conversationId, message)
      );

      assert.strictEqual(nextState, state);
    });
  });
});
