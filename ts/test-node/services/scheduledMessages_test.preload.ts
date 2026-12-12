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
  deleteScheduledMessage,
  getScheduledMessagesDueBefore,
  getScheduledMessagesForConversation,
  sendScheduledMessageNow,
  unscheduleScheduledMessage,
  updateScheduledMessageBody,
  updateScheduledSendTime,
} from '../../services/scheduledMessages.preload.ts';

const originalWindow = global.window;

type FakeConversationType = {
  id: string;
  attributes: Record<string, unknown>;
  get: sinon.SinonStub;
  isBlocked: sinon.SinonStub;
  idForLogging: () => string;
  beforeScheduledMessageSend: sinon.SinonStub;
  restoreContact: sinon.SinonStub;
  addSingleMessage: sinon.SinonStub;
  debouncedUpdateLastMessage: sinon.SinonStub;
};

function buildConversation(
  id: string,
  overrides: { blocked?: boolean; left?: boolean; draft?: string } = {}
): FakeConversationType {
  const attributes: Record<string, unknown> = {
    draft: overrides.draft,
    draftAttachments: [],
  };
  return {
    id,
    attributes,
    get: sinon.stub().callsFake((key: string) => {
      if (key === 'left') {
        return Boolean(overrides.left);
      }
      if (key === 'revision') {
        return 1;
      }
      return attributes[key];
    }),
    isBlocked: sinon.stub().returns(Boolean(overrides.blocked)),
    idForLogging: () => id,
    beforeScheduledMessageSend: sinon.stub(),
    restoreContact: sinon.stub().resolves(),
    addSingleMessage: sinon.stub().resolves(),
    debouncedUpdateLastMessage: sinon.stub(),
  };
}

describe('scheduledMessages service', () => {
  let db: WritableDB;
  let sandbox: sinon.SinonSandbox;
  let conversation: FakeConversationType | undefined;
  let restoreDraftStub: sinon.SinonStub;
  let copyAttachmentStub: sinon.SinonStub;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
    db = createDB();
    setupTests(db, { userDataPath: process.cwd() });

    conversation = undefined;
    restoreDraftStub = sandbox.stub().resolves();
    copyAttachmentStub = sandbox.stub().resolves('draft-copy.png');

    const model = {
      set: sandbox.stub(),
    };

    global.window = Object.assign(Object.create(originalWindow), {
      IPC: {
        ...originalWindow.IPC,
        copyAttachment: copyAttachmentStub,
        sqlChannels: {
          ipcInvoke: async (
            kind: 'read' | 'write',
            name: string,
            args: ReadonlyArray<unknown>
          ) => {
            // Electron's `ipcRenderer.invoke` structured-clones its arguments;
            // anything that can't be cloned (like a `Job` with a promise)
            // would throw in production.
            structuredClone(args);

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
        conversations: {
          messageDeleted: sandbox.stub(),
        },
        composer: {
          restoreDraft: restoreDraftStub,
        },
        toast: {
          showToast: sandbox.stub(),
        },
      },
    } as unknown as typeof window);
  });

  afterEach(() => {
    db.close();
    global.window = originalWindow;
    sandbox.restore();
  });

  function insertMessage({
    id,
    conversationId = 'conv-1',
    body = 'hello',
    bodyRanges = [],
    scheduledSendAt = null,
    isViewOnce = false,
    sentAt = 1700000000000,
    receivedAt = 1700000000000,
  }: {
    id: string;
    conversationId?: string;
    body?: string;
    bodyRanges?: ReadonlyArray<unknown>;
    scheduledSendAt?: number | null;
    isViewOnce?: boolean;
    sentAt?: number;
    receivedAt?: number;
  }): void {
    db.prepare(
      `
      INSERT INTO messages
        (id, conversationId, json, body, sent_at, received_at, timestamp, type,
         scheduled_send_at, isViewOnce)
      VALUES
        ($id, $conversationId, $json, $body, $sentAt, $receivedAt, $sentAt,
         'outgoing', $scheduledSendAt, $isViewOnce);
      `
    ).run({
      id,
      conversationId,
      json: JSON.stringify({ bodyRanges }),
      body,
      sentAt,
      receivedAt,
      scheduledSendAt,
      isViewOnce: isViewOnce ? 1 : 0,
    });
  }

  function insertAttachment({
    messageId,
    path = 'attachments/file.png',
    localKey = 'local-key',
    size = 12,
  }: {
    messageId: string;
    path?: string;
    localKey?: string;
    size?: number;
  }): void {
    db.prepare(
      `
      INSERT INTO message_attachments
        (messageId, editHistoryIndex, attachmentType, orderInMessage,
         conversationId, sentAt, size, contentType, path, localKey, version,
         messageType)
      VALUES
        ($messageId, -1, 'attachment', 0, 'conv-1', 1700000000000, $size,
         'image/png', $path, $localKey, 2, 'outgoing');
      `
    ).run({ messageId, path, localKey, size });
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

  function countRows(sql: string): number {
    return db.prepare(sql, { pluck: true }).get<number>() ?? 0;
  }

  describe('getScheduledMessagesForConversation', () => {
    it('returns only scheduled messages for the conversation', async () => {
      insertMessage({ id: 'm1', scheduledSendAt: 2000, body: 'scheduled' });
      insertMessage({ id: 'm2', scheduledSendAt: null, body: 'sent' });
      insertMessage({
        id: 'm3',
        conversationId: 'conv-2',
        scheduledSendAt: 3000,
      });

      const result = await getScheduledMessagesForConversation('conv-1');

      assert.deepEqual(
        result.map(info => info.messageAttributes.id),
        ['m1']
      );
      assert.strictEqual(result[0]?.messageAttributes.body, 'scheduled');
      assert.strictEqual(result[0]?.scheduledSendAt, 2000);
    });
  });

  describe('getScheduledMessagesDueBefore', () => {
    it('returns due messages ordered by scheduled time', async () => {
      insertMessage({ id: 'later', scheduledSendAt: 3000 });
      insertMessage({ id: 'sooner', scheduledSendAt: 2000 });
      insertMessage({ id: 'future', scheduledSendAt: 4000 });
      insertMessage({ id: 'sent', scheduledSendAt: null });

      const result = await getScheduledMessagesDueBefore(3000);

      assert.deepEqual(
        result.map(info => info.messageAttributes.id),
        ['sooner', 'later']
      );
    });
  });

  describe('updateScheduledSendTime', () => {
    it('reschedules a scheduled message', async () => {
      insertMessage({ id: 'm1', scheduledSendAt: 2000 });

      const didUpdate = await updateScheduledSendTime('m1', Date.now() + 60000);

      assert.isTrue(didUpdate);
      assert.isAbove(getScheduledAt('m1') ?? 0, Date.now());
    });

    it('refuses to reschedule a sent message', async () => {
      insertMessage({ id: 'm1', scheduledSendAt: null });

      const didUpdate = await updateScheduledSendTime('m1', Date.now() + 60000);

      assert.isFalse(didUpdate);
      assert.isNull(getScheduledAt('m1'));
    });

    it('refuses to schedule into the past', async () => {
      insertMessage({ id: 'm1', scheduledSendAt: 2000 });

      const didUpdate = await updateScheduledSendTime('m1', Date.now() - 1);

      assert.isFalse(didUpdate);
      assert.strictEqual(getScheduledAt('m1'), 2000);
    });
  });

  describe('updateScheduledMessageBody', () => {
    it('updates the body and clears body ranges', async () => {
      insertMessage({
        id: 'm1',
        scheduledSendAt: 2000,
        body: 'old',
        bodyRanges: [{ start: 0, length: 3 }],
      });

      const didUpdate = await updateScheduledMessageBody('m1', 'new');

      assert.isTrue(didUpdate);
      const row = db
        .prepare('SELECT body, json FROM messages WHERE id = $id;')
        .get<{ body: string; json: string }>({ id: 'm1' });
      assert.strictEqual(row?.body, 'new');
      assert.notProperty(JSON.parse(row?.json ?? '{}'), 'bodyRanges');
    });

    it('refuses to edit a sent message', async () => {
      insertMessage({ id: 'm1', scheduledSendAt: null, body: 'old' });

      const didUpdate = await updateScheduledMessageBody('m1', 'new');

      assert.isFalse(didUpdate);
    });
  });

  describe('deleteScheduledMessage', () => {
    it('deletes a scheduled message', async () => {
      insertMessage({ id: 'm1', scheduledSendAt: 2000 });

      const didDelete = await deleteScheduledMessage('m1');

      assert.isTrue(didDelete);
      assert.strictEqual(
        countRows("SELECT count(1) FROM messages WHERE id = 'm1'"),
        0
      );
    });

    it('does not delete an already sent message', async () => {
      insertMessage({ id: 'm1', scheduledSendAt: null });

      const didDelete = await deleteScheduledMessage('m1');

      assert.isFalse(didDelete);
      assert.strictEqual(
        countRows("SELECT count(1) FROM messages WHERE id = 'm1'"),
        1
      );
    });
  });

  describe('sendScheduledMessageNow', () => {
    it('claims the message and enqueues exactly one send job', async () => {
      const conversationId = 'conv-1';
      conversation = buildConversation(conversationId);
      insertMessage({ id: 'm1', conversationId, scheduledSendAt: 2000 });

      const didSend = await sendScheduledMessageNow('m1', Date.now());

      assert.isTrue(didSend);
      assert.isNull(getScheduledAt('m1'));
      assert.strictEqual(
        countRows("SELECT count(1) FROM jobs WHERE queueType = 'conversation'"),
        1
      );
      assert.isTrue(conversation.beforeScheduledMessageSend.calledOnce);
      assert.isTrue(conversation.addSingleMessage.calledOnce);

      // A second claim must not enqueue another job.
      const didSendAgain = await sendScheduledMessageNow('m1', Date.now());
      assert.isFalse(didSendAgain);
      assert.strictEqual(
        countRows("SELECT count(1) FROM jobs WHERE queueType = 'conversation'"),
        1
      );
    });

    it('does not send for a missing conversation', async () => {
      conversation = undefined;
      insertMessage({ id: 'm1', scheduledSendAt: 2000 });

      const didSend = await sendScheduledMessageNow('m1', Date.now());

      assert.isFalse(didSend);
      assert.strictEqual(getScheduledAt('m1'), 2000);
      assert.strictEqual(
        countRows("SELECT count(1) FROM jobs WHERE queueType = 'conversation'"),
        0
      );
    });

    it('does not send for a blocked conversation', async () => {
      conversation = buildConversation('conv-1', { blocked: true });
      insertMessage({ id: 'm1', scheduledSendAt: 2000 });

      const didSend = await sendScheduledMessageNow('m1', Date.now());

      assert.isFalse(didSend);
      assert.strictEqual(getScheduledAt('m1'), 2000);
    });
  });

  describe('unscheduleScheduledMessage', () => {
    it('restores the draft and deletes the scheduled message', async () => {
      conversation = buildConversation('conv-1');
      insertMessage({
        id: 'm1',
        body: 'scheduled body',
        scheduledSendAt: 2000,
        isViewOnce: true,
      });

      const didUndo = await unscheduleScheduledMessage('m1');

      assert.isTrue(didUndo);
      assert.isTrue(
        restoreDraftStub.calledOnceWith('conv-1', {
          messageText: 'scheduled body',
          bodyRanges: [],
          attachments: [],
          isViewOnce: true,
          quotedMessageId: undefined,
        })
      );
      assert.strictEqual(
        countRows("SELECT count(1) FROM messages WHERE id = 'm1'"),
        0
      );
    });

    it('clones attachment files back into the drafts directory', async () => {
      conversation = buildConversation('conv-1');
      insertMessage({ id: 'm1', scheduledSendAt: 2000 });
      insertAttachment({ messageId: 'm1' });

      const didUndo = await unscheduleScheduledMessage('m1');

      assert.isTrue(didUndo);
      assert.isTrue(
        copyAttachmentStub.calledOnceWith({
          path: 'attachments/file.png',
          from: 'attachment',
          to: 'draft',
        })
      );

      const restored = restoreDraftStub.firstCall.args[1] as {
        attachments: Array<Record<string, unknown>>;
      };
      assert.lengthOf(restored.attachments, 1);
      assert.include(restored.attachments[0], {
        path: 'draft-copy.png',
        localKey: 'local-key',
        size: 12,
        version: 2,
        contentType: 'image/png',
      });
    });

    it('keeps the message scheduled when a draft already exists', async () => {
      conversation = buildConversation('conv-1', { draft: 'new draft' });
      insertMessage({ id: 'm1', scheduledSendAt: 2000 });

      const didUndo = await unscheduleScheduledMessage('m1');

      assert.isFalse(didUndo);
      assert.isFalse(restoreDraftStub.called);
      assert.strictEqual(
        countRows("SELECT count(1) FROM messages WHERE id = 'm1'"),
        1
      );
    });
  });
});
