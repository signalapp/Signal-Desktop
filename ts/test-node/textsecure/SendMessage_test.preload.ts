// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { SignalService as Proto } from '../../protobuf/index.std.ts';
import {
  messageSender,
  type MessageOptionsType,
} from '../../textsecure/SendMessage.preload.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

const { ProtocolVersion } = Proto.DataMessage;

describe('MessageSender', () => {
  describe('getContentMessage', () => {
    async function getRequiredProtocolVersion(
      options: Partial<MessageOptionsType>
    ): Promise<number | null | undefined> {
      const contentMessage = await messageSender.getContentMessage({
        recipients: [generateAci()],
        timestamp: Date.now(),
        ...options,
      });
      const { content } = contentMessage;
      const dataMessage = content?.dataMessage;
      assert.isDefined(dataMessage);
      return dataMessage?.requiredProtocolVersion;
    }

    it('requires VIEW_ONCE_VIDEO for view-once messages', async () => {
      assert.strictEqual(
        await getRequiredProtocolVersion({ isViewOnce: true }),
        ProtocolVersion.VIEW_ONCE_VIDEO
      );
    });

    it('does not raise the version for non-view-once messages', async () => {
      assert.strictEqual(
        await getRequiredProtocolVersion({ isViewOnce: false }),
        0
      );
      assert.strictEqual(await getRequiredProtocolVersion({}), 0);
    });
  });
});
