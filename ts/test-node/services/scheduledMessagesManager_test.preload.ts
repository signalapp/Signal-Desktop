// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';
import { v4 as uuid } from 'uuid';

import {
  createScheduledMessagesManager,
  type ScheduledMessagesManagerDeps,
} from '../../services/scheduledMessagesManager.preload.ts';
import type { ScheduledMessageInfo } from '../../services/scheduledMessages.preload.ts';
import type { MessageAttributesType } from '../../model-types.std.ts';
import { ToastType } from '../../types/Toast.std.ts';

const originalWindow = global.window;

function buildConversation(
  id: string,
  options: { blocked?: boolean; left?: boolean } = {}
) {
  return {
    id,
    get: sinon
      .stub()
      .callsFake((key: string) =>
        key === 'left' ? Boolean(options.left) : false
      ),
    isBlocked: sinon.stub().returns(Boolean(options.blocked)),
    idForLogging: () => id,
  };
}

function buildDueMessage(
  conversationId: string,
  id = uuid(),
  scheduledSendAt = Date.now() - 30000
): ScheduledMessageInfo {
  return {
    conversationId,
    scheduledSendAt,
    messageAttributes: {
      id,
      conversationId,
      body: 'Test message',
      scheduledSendAt,
    } as unknown as MessageAttributesType,
  };
}

describe('scheduledMessagesManager', () => {
  let sandbox: sinon.SinonSandbox;
  let clock: sinon.SinonFakeTimers;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers();
  });

  afterEach(() => {
    global.window = originalWindow;
    sandbox.restore();
  });

  function setWindow(conversation: unknown) {
    const showToast = sandbox.stub();
    global.window = Object.assign(Object.create(originalWindow), {
      ConversationController: {
        get: sandbox.stub().returns(conversation),
      },
      reduxActions: {
        toast: {
          showToast,
        },
      },
    } as unknown as typeof window);
    return showToast;
  }

  function createDeps(
    initialDueMessages: ReadonlyArray<ScheduledMessageInfo> = []
  ): {
    deps: ScheduledMessagesManagerDeps;
    dueMessages: Array<ScheduledMessageInfo>;
    sendStub: sinon.SinonStub;
    deleteStub: sinon.SinonStub;
    conversationExistsStub: sinon.SinonStub;
  } {
    const dueMessages = [...initialDueMessages];
    const sendStub = sandbox.stub().callsFake(async (messageId: string) => {
      const index = dueMessages.findIndex(
        info => info.messageAttributes.id === messageId
      );
      if (index !== -1) {
        dueMessages.splice(index, 1);
      }
      return true;
    });
    const deleteStub = sandbox.stub().callsFake(async (messageId: string) => {
      const index = dueMessages.findIndex(
        info => info.messageAttributes.id === messageId
      );
      if (index !== -1) {
        dueMessages.splice(index, 1);
      }
      return true;
    });

    const conversationExistsStub = sandbox.stub().resolves(true);

    const deps: ScheduledMessagesManagerDeps = {
      now: () => Date.now(),
      getScheduledMessagesDueBefore: async timestamp =>
        dueMessages.filter(info => info.scheduledSendAt <= timestamp),
      getSoonestScheduledSendAt: async excludeIds => {
        const excluded = new Set(excludeIds);
        let soonest: number | undefined;
        for (const info of dueMessages) {
          if (excluded.has(info.messageAttributes.id)) {
            continue;
          }
          if (soonest == null || info.scheduledSendAt < soonest) {
            soonest = info.scheduledSendAt;
          }
        }
        return soonest;
      },
      deleteScheduledMessage: deleteStub,
      sendScheduledMessageNow: sendStub,
      conversationExists: conversationExistsStub,
    };

    return {
      deps,
      dueMessages,
      sendStub,
      deleteStub,
      conversationExistsStub,
    };
  }

  describe('start', () => {
    it('sends due messages immediately on start', async () => {
      const conversationId = uuid();
      const message = buildDueMessage(conversationId);
      const { deps, sendStub } = createDeps([message]);
      setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();

      assert.isTrue(sendStub.calledOnceWith(message.messageAttributes.id));
    });

    it('does not start multiple managers', async () => {
      const conversationId = uuid();
      const message = buildDueMessage(conversationId);
      const { deps, sendStub } = createDeps([message]);
      setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.start();
      await manager.start();
      await manager.stop();

      assert.strictEqual(sendStub.callCount, 1);
    });

    it('deletes scheduled messages for blocked conversations', async () => {
      const conversationId = uuid();
      const message = buildDueMessage(conversationId);
      const { deps, sendStub, deleteStub } = createDeps([message]);
      setWindow(buildConversation(conversationId, { blocked: true }));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();

      assert.isFalse(sendStub.called);
      assert.isTrue(deleteStub.calledOnceWith(message.messageAttributes.id));
    });

    it('deletes scheduled messages after leaving a group', async () => {
      const conversationId = uuid();
      const message = buildDueMessage(conversationId);
      const { deps, sendStub, deleteStub } = createDeps([message]);
      setWindow(buildConversation(conversationId, { left: true }));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();

      assert.isFalse(sendStub.called);
      assert.isTrue(deleteStub.calledOnceWith(message.messageAttributes.id));
    });

    it('deletes scheduled messages for missing conversations', async () => {
      const conversationId = uuid();
      const message = buildDueMessage(conversationId);
      const { deps, sendStub, deleteStub, conversationExistsStub } = createDeps(
        [message]
      );
      conversationExistsStub.resolves(false);
      setWindow(undefined);
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();

      assert.isFalse(sendStub.called);
      assert.isTrue(deleteStub.calledOnceWith(message.messageAttributes.id));
    });

    it('retries instead of deleting when the conversation is not loaded yet', async () => {
      const conversationId = uuid();
      const message = buildDueMessage(conversationId);
      const { deps, sendStub, deleteStub } = createDeps([message]);
      setWindow(undefined);
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();

      assert.isFalse(sendStub.called);
      assert.isFalse(deleteStub.called);
    });

    it('shows a toast for startup sends', async () => {
      const conversationId = uuid();
      const messages = [
        buildDueMessage(conversationId),
        buildDueMessage(conversationId),
      ];
      const { deps } = createDeps(messages);
      const showToast = setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();

      assert.isTrue(showToast.calledOnce);
      assert.isTrue(
        showToast.calledWith({
          toastType: ToastType.ScheduledMessagesSent,
          parameters: { count: 2 },
        })
      );
    });
  });

  describe('timer', () => {
    it('waits until the scheduled time before sending', async () => {
      const conversationId = uuid();
      const scheduledSendAt = Date.now() + 120000;
      const message = buildDueMessage(conversationId, uuid(), scheduledSendAt);
      const { deps, sendStub } = createDeps([message]);
      setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      assert.isFalse(sendStub.called);

      await clock.tickAsync(60000);
      assert.isFalse(sendStub.called);

      await clock.tickAsync(60000);
      assert.isTrue(sendStub.calledOnceWith(message.messageAttributes.id));

      await manager.stop();
    });

    it('re-arms for a sooner message when notified', async () => {
      const conversationId = uuid();
      const { deps, dueMessages, sendStub } = createDeps([
        buildDueMessage(conversationId, uuid(), Date.now() + 120000),
      ]);
      setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();

      const sooner = buildDueMessage(
        conversationId,
        uuid(),
        Date.now() + 10000
      );
      dueMessages.push(sooner);
      manager.notify();

      await clock.tickAsync(10000);
      assert.isTrue(sendStub.calledOnceWith(sooner.messageAttributes.id));

      await manager.stop();
    });

    it('stops the timer', async () => {
      const conversationId = uuid();
      const message = buildDueMessage(
        conversationId,
        uuid(),
        Date.now() + 120000
      );
      const { deps, sendStub } = createDeps([message]);
      setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();
      await clock.tickAsync(120000);

      assert.isFalse(sendStub.called);
    });

    it('retries failures with backoff', async () => {
      const conversationId = uuid();
      const scheduledSendAt = Date.now() + 1000;
      const message = buildDueMessage(conversationId, uuid(), scheduledSendAt);
      const { deps, sendStub } = createDeps([message]);
      sendStub.onFirstCall().rejects(new Error('Send failed'));
      setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();

      // First attempt at t+1s.
      await clock.tickAsync(1000);
      assert.strictEqual(sendStub.callCount, 1);

      // Retry is scheduled for t+6s (5s backoff); don't retry before then.
      await clock.tickAsync(4000);
      assert.strictEqual(sendStub.callCount, 1);

      await clock.tickAsync(1000);
      assert.strictEqual(sendStub.callCount, 2);

      await manager.stop();
    });
  });

  describe('stop and notify', () => {
    it('can be stopped and restarted safely', async () => {
      const conversationId = uuid();
      const { deps } = createDeps();
      setWindow(buildConversation(conversationId));
      const manager = createScheduledMessagesManager(deps);

      await manager.start();
      await manager.stop();
      await manager.stop();
      await manager.start();
      await manager.stop();
    });

    it('notify without start does not arm a timer', async () => {
      const { deps, sendStub } = createDeps();
      setWindow(undefined);
      const manager = createScheduledMessagesManager(deps);

      manager.notify();
      await clock.tickAsync(120000);

      assert.isFalse(sendStub.called);
    });
  });
});
