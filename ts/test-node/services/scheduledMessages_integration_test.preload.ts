// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';

import type { WritableDB } from '../../sql/Interface.std.ts';
import {
  DataReader as ServerDataReader,
  DataWriter as ServerDataWriter,
  setupTests,
} from '../../sql/Server.node.ts';
import { createDB } from '../sql/helpers.node.ts';
import {
  createScheduledMessagesManager,
  type ScheduledMessagesManagerDeps,
} from '../../services/scheduledMessagesManager.preload.ts';
import {
  deleteScheduledMessage,
  getScheduledMessagesDueBefore,
  getSoonestScheduledSendAt,
  sendScheduledMessageNow,
} from '../../services/scheduledMessages.preload.ts';
import { ToastType } from '../../types/Toast.std.ts';

const originalWindow = global.window;

function buildConversation(id: string, options: { blocked?: boolean } = {}) {
  return {
    id,
    attributes: {},
    get: sinon
      .stub()
      .callsFake((key: string) => (key === 'revision' ? 1 : undefined)),
    isBlocked: sinon.stub().returns(Boolean(options.blocked)),
    idForLogging: () => id,
    beforeScheduledMessageSend: sinon.stub(),
    restoreContact: sinon.stub().resolves(),
    addSingleMessage: sinon.stub().resolves(),
    debouncedUpdateLastMessage: sinon.stub(),
  };
}

describe('scheduledMessages integration', () => {
  let db: WritableDB;
  let sandbox: sinon.SinonSandbox;
  let clock: sinon.SinonFakeTimers;
  let conversation: ReturnType<typeof buildConversation> | undefined;
  let showToast: sinon.SinonStub;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    clock = sandbox.useFakeTimers();
    db = createDB();
    setupTests(db, { userDataPath: process.cwd() });

    conversation = undefined;
    showToast = sandbox.stub();

    const model = { set: sandbox.stub() };
    global.window = Object.assign(Object.create(originalWindow), {
      IPC: {
        ...originalWindow.IPC,
        sqlChannels: {
          ipcInvoke: async (
            kind: 'read' | 'write',
            name: string,
            args: ReadonlyArray<unknown>
          ) => {
            const server =
              kind === 'read' ? ServerDataReader : ServerDataWriter;
            const fn = (server as unknown as Record<string, unknown>)[name];
            if (typeof fn !== 'function') {
              throw new Error(`Unknown SQL method ${kind}/${name}`);
            }
            return (fn as (...fnArgs: ReadonlyArray<unknown>) => unknown)(
              db,
              ...args
            );
          },
        },
      },
      MessageCache: {
        getById: () => model,
        register: () => model,
        unregister: sandbox.stub(),
        saveMessage: sandbox.stub().resolves(),
      },
      ConversationController: {
        get: sandbox.stub().callsFake(() => conversation),
      },
      reduxActions: {
        conversations: { messageDeleted: sandbox.stub() },
        composer: { restoreDraft: sandbox.stub().resolves() },
        toast: { showToast },
      },
    } as unknown as typeof window);
  });

  afterEach(() => {
    db.close();
    global.window = originalWindow;
    sandbox.restore();
  });

  function insertScheduledMessage({
    id,
    conversationId = 'conv-1',
    scheduledSendAt,
  }: {
    id: string;
    conversationId?: string;
    scheduledSendAt: number;
  }): void {
    db.prepare(
      `
      INSERT INTO messages
        (id, conversationId, json, body, sent_at, received_at, timestamp, type,
         scheduled_send_at)
      VALUES
        ($id, $conversationId, $json, 'scheduled', $scheduledSendAt,
         $scheduledSendAt, $scheduledSendAt, 'outgoing', $scheduledSendAt);
      `
    ).run({
      id,
      conversationId,
      json: '{}',
      scheduledSendAt,
    });
  }

  function getScheduledAt(id: string): number | null {
    return (
      db
        .prepare('SELECT scheduled_send_at FROM messages WHERE id = $id;', {
          pluck: true,
        })
        .get<number | null>({ id }) ?? null
    );
  }

  function countJobs(): number {
    return (
      db
        .prepare(
          "SELECT count(1) FROM jobs WHERE queueType = 'conversation';",
          { pluck: true }
        )
        .get<number>() ?? 0
    );
  }

  function createManager(): ReturnType<typeof createScheduledMessagesManager> {
    const deps: ScheduledMessagesManagerDeps = {
      now: () => Date.now(),
      getScheduledMessagesDueBefore,
      getSoonestScheduledSendAt,
      deleteScheduledMessage,
      // `received_at` is normally taken from the in-memory message counter,
      // which isn't initialized in node tests.
      sendScheduledMessageNow: messageId =>
        sendScheduledMessageNow(messageId, Date.now()),
      conversationExists: async () => true,
    };
    return createScheduledMessagesManager(deps);
  }

  it('sends messages that became due while the app was closed', async () => {
    conversation = buildConversation('conv-1');
    insertScheduledMessage({
      id: 'm1',
      scheduledSendAt: Date.now() - 60000,
    });
    const manager = createManager();

    await manager.start();
    await manager.stop();

    assert.isNull(getScheduledAt('m1'));
    assert.strictEqual(countJobs(), 1);
    assert.isTrue(
      showToast.calledWith({
        toastType: ToastType.ScheduledMessagesSent,
        parameters: { count: 1 },
      })
    );
  });

  it('waits for a future message and sends it when due', async () => {
    conversation = buildConversation('conv-1');
    insertScheduledMessage({
      id: 'm1',
      scheduledSendAt: Date.now() + 120000,
    });
    const manager = createManager();

    await manager.start();
    assert.strictEqual(getScheduledAt('m1'), Date.now() + 120000);

    await clock.tickAsync(60000);
    assert.strictEqual(countJobs(), 0);

    await clock.tickAsync(60000);
    assert.isNull(getScheduledAt('m1'));
    assert.strictEqual(countJobs(), 1);

    await manager.stop();
  });

  it('does not send after the manager is stopped', async () => {
    conversation = buildConversation('conv-1');
    const scheduledSendAt = Date.now() + 120000;
    insertScheduledMessage({ id: 'm1', scheduledSendAt });
    const manager = createManager();

    await manager.start();
    await manager.stop();
    await clock.tickAsync(180000);

    assert.strictEqual(getScheduledAt('m1'), scheduledSendAt);
    assert.strictEqual(countJobs(), 0);
  });
});
