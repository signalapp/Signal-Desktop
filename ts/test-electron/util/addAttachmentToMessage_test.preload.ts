// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { emptyDir } from 'fs-extra';
import { randomBytes } from 'node:crypto';
import { readdir, writeFile } from 'node:fs/promises';
import { v7 } from 'uuid';

import * as MIME from '../../types/MIME.std.ts';
import { composeAttachment } from '../../test-node/util/queueAttachmentDownloads_test.preload.ts';
import { addAttachmentToMessage } from '../../messageModifiers/AttachmentDownloads.preload.ts';
import { getMessageById } from '../../messages/getMessageById.dom.ts';
import { MessageCache } from '../../services/MessageCache.preload.ts';
import { getAttachmentsPath } from '../../../app/attachments.node.ts';
import { getAbsoluteAttachmentPath } from '../../util/migrations.preload.ts';
import { DataWriter } from '../../sql/Client.dom.ts';
import type { MessageAttributesType } from '../../model-types.std.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { generateAci } from '../../test-helpers/serviceIdUtils.std.ts';

describe('addAttachmentToMessage', () => {
  beforeEach(async () => {
    await DataWriter.removeAll();
    await itemStorage.user.setAciAndDeviceId(generateAci(), 1);
    MessageCache.install();
  });

  afterEach(async () => {
    await emptyDir(
      getAttachmentsPath(window.SignalContext.config.userDataPath)
    );
  });

  async function saveMessage(
    messageOverrides: Partial<MessageAttributesType>
  ): Promise<MessageAttributesType> {
    const message: MessageAttributesType = {
      id: v7(),
      type: 'incoming',
      sent_at: Date.now(),
      timestamp: Date.now(),
      received_at: Date.now(),
      conversationId: 'convoId',
      ...messageOverrides,
    };
    await window.MessageCache.saveMessage(message, {
      forceSave: true,
    });
    return message;
  }

  async function writeAttachmentToDisk(path: string, text: string) {
    await writeFile(getAbsoluteAttachmentPath(path), text);
  }

  async function listAttachmentsOnDisk(): Promise<Array<string>> {
    return readdir(
      getAttachmentsPath(window.SignalContext.config.userDataPath)
    );
  }
  it('replaces attachment on message', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      attachments: [attachment],
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: '/path/to/attachment',
      },
      'logid',
      {
        type: 'attachment',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.attachments?.[0], {
      ...attachment,
      path: '/path/to/attachment',
    });
  });
  it('throws error if matching attachment not found', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      attachments: [attachment],
    });

    await assert.isRejected(
      addAttachmentToMessage(
        messageId,
        { ...attachment, digest: randomBytes(32).toString('base64') },
        'logid',
        {
          type: 'attachment',
        }
      ),
      'AttachmentNotNeededForMessageError'
    );
  });

  it('throws error if attachment found but already downloaded', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
      path: '/path/to/attachment',
    });

    const { id: messageId } = await saveMessage({
      attachments: [attachment],
    });

    await assert.isRejected(
      addAttachmentToMessage(messageId, attachment, 'logid', {
        type: 'attachment',
      }),
      'AttachmentNotNeededForMessageError'
    );
  });
  it('replaces preview', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      preview: [{ url: 'url', image: attachment }],
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: '/path/to/attachment',
      },
      'logid',
      {
        type: 'preview',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.preview?.[0]?.image, {
      ...attachment,
      path: '/path/to/attachment',
    });
  });
  it('replaces preview in edithistory', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      editHistory: [
        {
          timestamp: 1,
          received_at: 1,
          preview: [{ url: 'url', image: attachment }],
        },
      ],
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: '/path/to/attachment',
      },
      'logid',
      {
        type: 'preview',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.preview?.[0]?.image,
      {
        ...attachment,
        path: '/path/to/attachment',
      }
    );
  });
  it('replaces quote thumbnail', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });
    const { id: messageId } = await saveMessage({
      quote: {
        id: null,
        isViewOnce: false,
        referencedMessageNotFound: false,
        attachments: [{ contentType: MIME.IMAGE_PNG, thumbnail: attachment }],
      },
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: '/path/to/attachment',
      },
      'logid',
      {
        type: 'quote',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(
      message?.attributes.quote?.attachments[0]?.thumbnail,
      {
        ...attachment,
        path: '/path/to/attachment',
      }
    );
  });
  it('replaces quote thumbnail in edit history', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      editHistory: [
        {
          timestamp: 1,
          received_at: 1,
          quote: {
            id: null,
            isViewOnce: false,
            referencedMessageNotFound: false,
            attachments: [
              { contentType: MIME.IMAGE_PNG, thumbnail: attachment },
            ],
          },
        },
      ],
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: '/path/to/attachment',
      },
      'logid',
      {
        type: 'quote',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.quote?.attachments[0]?.thumbnail,
      {
        ...attachment,
        path: '/path/to/attachment',
      }
    );
  });

  it('replaces sticker', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      sticker: {
        packId: 'packId',
        stickerId: 1,
        packKey: 'packKey',
        data: attachment,
      },
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: '/path/to/attachment',
      },
      'logid',
      {
        type: 'sticker',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.sticker?.data, {
      ...attachment,
      path: '/path/to/attachment',
    });
  });

  it('replaces contact avatar', async () => {
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });
    const { id: messageId } = await saveMessage({
      contact: [
        {
          avatar: {
            isProfile: false,
            avatar: attachment,
          },
          aci: undefined,
          note: undefined,
          nickname: undefined,
        },
      ],
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: '/path/to/attachment',
      },
      'logid',
      {
        type: 'contact',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.contact?.[0]?.avatar?.avatar, {
      ...attachment,
      path: '/path/to/attachment',
    });
  });

  it('replaces body attachment and deletes file on disk', async () => {
    await writeAttachmentToDisk('bodyAttachmentPath', 'attachmenttext');
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      bodyAttachment: attachment,
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: 'bodyAttachmentPath',
      },
      'logid',
      {
        type: 'long-message',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.body, 'attachmenttext');
    assert.deepStrictEqual(message?.attributes.bodyAttachment, {
      ...attachment,
      path: 'bodyAttachmentPath',
    });
    // attachment is deleted from disk after download
    assert.deepEqual(await listAttachmentsOnDisk(), []);
  });
  it('replaces body attachment in edit history and deletes file on disk', async () => {
    await writeAttachmentToDisk('bodyAttachmentPath', 'attachmenttext');
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      editHistory: [
        {
          timestamp: 1,
          received_at: 1,
          bodyAttachment: attachment,
        },
      ],
    });

    await addAttachmentToMessage(
      messageId,
      {
        ...attachment,
        path: 'bodyAttachmentPath',
      },
      'logid',
      {
        type: 'long-message',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.body,
      'attachmenttext'
    );
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.bodyAttachment,
      {
        ...attachment,
        path: 'bodyAttachmentPath',
      }
    );
    // attachment is deleted from disk after download
    assert.deepEqual(await listAttachmentsOnDisk(), []);
  });

  it('does not replace already downloaded body attachment in edit history', async () => {
    await writeAttachmentToDisk('editBodyAttachmentPath', 'edited');
    const digest = randomBytes(32).toString('base64');
    const originalBodyAttachment = composeAttachment({
      digest,
      path: 'originalBodyAttachmentPath',
      plaintextHash: randomBytes(32).toString('hex'),
    });
    // Same digest, but a different size results in a different plaintext
    const editBodyAttachment = composeAttachment({ digest, size: 6 });

    const { id: messageId } = await saveMessage({
      body: 'edi',
      bodyAttachment: editBodyAttachment,
      editHistory: [
        {
          timestamp: 2,
          received_at: 2,
          body: 'edi',
          bodyAttachment: editBodyAttachment,
        },
        {
          timestamp: 1,
          received_at: 1,
          body: 'original',
          bodyAttachment: originalBodyAttachment,
        },
      ],
    });

    await addAttachmentToMessage(
      messageId,
      { ...editBodyAttachment, pending: true },
      'logid',
      {
        type: 'long-message',
      }
    );

    const downloadedEditBodyAttachment = {
      ...editBodyAttachment,
      path: 'editBodyAttachmentPath',
      plaintextHash: randomBytes(32).toString('hex'),
    };
    await addAttachmentToMessage(
      messageId,
      downloadedEditBodyAttachment,
      'logid',
      {
        type: 'long-message',
      }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.body, 'edited');
    assert.deepStrictEqual(
      message?.attributes.bodyAttachment,
      downloadedEditBodyAttachment
    );
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.body,
      'edited'
    );
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.bodyAttachment,
      downloadedEditBodyAttachment
    );
    // the edit that was already downloaded is left as is
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[1]?.body,
      'original'
    );
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[1]?.bodyAttachment?.path,
      'originalBodyAttachmentPath'
    );
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[1]?.bodyAttachment?.plaintextHash,
      originalBodyAttachment.plaintextHash
    );
    // attachment is deleted from disk after download
    assert.deepEqual(await listAttachmentsOnDisk(), []);
  });

  it('throws error if body attachment found but already downloaded', async () => {
    await writeAttachmentToDisk('newBodyAttachmentPath', 'replaced');
    const bodyAttachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
      path: 'bodyAttachmentPath',
    });

    const { id: messageId } = await saveMessage({
      body: 'original',
      bodyAttachment,
      editHistory: [
        {
          timestamp: 1,
          received_at: 1,
          body: 'original',
          bodyAttachment,
        },
      ],
    });

    await assert.isRejected(
      addAttachmentToMessage(
        messageId,
        { ...bodyAttachment, path: 'newBodyAttachmentPath' },
        'logid',
        {
          type: 'long-message',
        }
      ),
      'AttachmentNotNeededForMessageError'
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.body, 'original');
    assert.deepStrictEqual(
      message?.attributes.bodyAttachment?.path,
      'bodyAttachmentPath'
    );
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.body,
      'original'
    );
    assert.deepStrictEqual(
      message?.attributes.editHistory?.[0]?.bodyAttachment?.path,
      'bodyAttachmentPath'
    );
    // the attachment that was not needed is deleted from disk
    assert.deepEqual(await listAttachmentsOnDisk(), []);
  });

  it('drops link previews whose url is not in the downloaded body', async () => {
    await writeAttachmentToDisk('bodyAttachmentPath', 'long text, no links');
    const attachment = composeAttachment({
      digest: randomBytes(32).toString('base64'),
    });

    const { id: messageId } = await saveMessage({
      body: 'long text https://signal.org/blog',
      bodyAttachment: attachment,
      preview: [{ url: 'https://signal.org/blog', title: 'Signal' }],
    });

    await addAttachmentToMessage(
      messageId,
      { ...attachment, path: 'bodyAttachmentPath' },
      'logid',
      { type: 'long-message' }
    );

    const message = await getMessageById(messageId);
    assert.deepStrictEqual(message?.attributes.body, 'long text, no links');
    assert.deepStrictEqual(message?.attributes.preview, []);
  });
});
