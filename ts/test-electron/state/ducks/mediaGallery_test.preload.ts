// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { v4 as generateUuid } from 'uuid';

import type { MessageAttributesType } from '../../../model-types.std.ts';
import { DataWriter } from '../../../sql/Client.dom.ts';
import { createStore } from '../../../state/createStore.preload.ts';
import { actions } from '../../../state/ducks/mediaGallery.preload.ts';
import { noopAction } from '../../../state/ducks/noop.std.ts';
import { reducer as rootReducer } from '../../../state/reducer.preload.ts';
import { generateAci } from '../../../test-helpers/serviceIdUtils.std.ts';
import type { MIMEType } from '../../../types/MIME.std.ts';
import {
  APPLICATION_OCTET_STREAM,
  IMAGE_JPEG,
} from '../../../types/MIME.std.ts';
import { postSaveUpdates } from '../../../util/cleanup.preload.ts';

describe('state/ducks/mediaGallery', () => {
  beforeEach(async () => {
    await DataWriter.removeAll();
  });

  afterEach(async () => {
    await DataWriter.removeAll();
  });

  describe('loadMore', () => {
    it('only updates whether we have the oldest item for the loaded tab', async () => {
      const conversationId = generateUuid();

      const getMessage = (
        contentType: MIMEType,
        timestamp: number
      ): MessageAttributesType => ({
        id: generateUuid(),
        type: 'incoming',
        conversationId,
        sourceServiceId: generateAci(),
        sent_at: timestamp,
        received_at: timestamp,
        received_at_ms: timestamp,
        timestamp,
        attachments: [{ contentType, size: 128, path: 'ab/abcdef' }],
      });

      await DataWriter.saveMessages(
        [getMessage(IMAGE_JPEG, 1), getMessage(APPLICATION_OCTET_STREAM, 2)],
        { forceSave: true, ourAci: generateAci(), postSaveUpdates }
      );

      const { dispatch, getState } = createStore(
        rootReducer(undefined, noopAction('test'))
      );

      await actions.initialLoad(conversationId)(dispatch, getState, undefined);
      assert.lengthOf(getState().mediaGallery.media, 1);
      assert.lengthOf(getState().mediaGallery.documents, 1);
      assert.isFalse(getState().mediaGallery.haveOldestMedia);
      assert.isFalse(getState().mediaGallery.haveOldestDocument);

      await actions.loadMore(conversationId, 'media')(
        dispatch,
        getState,
        undefined
      );
      assert.isTrue(getState().mediaGallery.haveOldestMedia);
      assert.isFalse(getState().mediaGallery.haveOldestDocument);

      await actions.loadMore(conversationId, 'documents')(
        dispatch,
        getState,
        undefined
      );
      assert.isTrue(getState().mediaGallery.haveOldestMedia);
      assert.isTrue(getState().mediaGallery.haveOldestDocument);
    });
  });
});
