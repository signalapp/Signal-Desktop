// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { getCopyAttachmentKind } from '../../util/getCopyAttachmentKind.std.ts';
import type { CopyAttachmentInput } from '../../util/getCopyAttachmentKind.std.ts';
import { fakeAttachment } from '../../test-helpers/fakeAttachment.std.ts';
import {
  APPLICATION_OCTET_STREAM,
  AUDIO_AAC,
  IMAGE_GIF,
  IMAGE_JPEG,
  IMAGE_WEBP,
  VIDEO_MP4,
  stringToMIMEType,
} from '../../types/MIME.std.ts';
import { SignalService } from '../../protobuf/index.std.ts';

const base: CopyAttachmentInput = {
  attachments: [],
  sticker: undefined,
  isViewOnce: false,
  isDeletedForEveryone: false,
  isBlockedByMessageRequest: false,
};

describe('getCopyAttachmentKind', () => {
  it('returns null when there is nothing to copy', () => {
    assert.isNull(getCopyAttachmentKind(base));
  });

  it('labels a single still image as image', () => {
    const attachments = [fakeAttachment({ contentType: IMAGE_JPEG })];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments }),
      'image'
    );
    const webp = [fakeAttachment({ contentType: IMAGE_WEBP })];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments: webp }),
      'image'
    );
  });

  it('labels image/gif and GIF-flagged mp4 as gif', () => {
    const gif = [fakeAttachment({ contentType: IMAGE_GIF })];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments: gif }),
      'gif'
    );
    const flagged = [
      fakeAttachment({
        contentType: VIDEO_MP4,
        flags: SignalService.AttachmentPointer.Flags.GIF,
      }),
    ];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments: flagged }),
      'gif'
    );
  });

  it('labels mp4 and quicktime as video', () => {
    const mp4 = [fakeAttachment({ contentType: VIDEO_MP4 })];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments: mp4 }),
      'video'
    );
    const mov = [
      fakeAttachment({ contentType: stringToMIMEType('video/quicktime') }),
    ];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments: mov }),
      'video'
    );
  });

  it('labels audio, pdf and unknown types as file', () => {
    for (const contentType of [
      AUDIO_AAC,
      stringToMIMEType('application/pdf'),
      APPLICATION_OCTET_STREAM,
      stringToMIMEType('image/heic'),
    ]) {
      const attachments = [fakeAttachment({ contentType })];
      assert.strictEqual(
        getCopyAttachmentKind({ ...base, attachments }),
        'file'
      );
    }
  });

  it('labels two or more attachments as files', () => {
    const attachments = [fakeAttachment(), fakeAttachment()];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments }),
      'files'
    );
  });

  it('labels a downloaded sticker as image', () => {
    const sticker = fakeAttachment({ contentType: IMAGE_WEBP });
    assert.strictEqual(getCopyAttachmentKind({ ...base, sticker }), 'image');
  });

  it('lets a sticker win over attachments', () => {
    const sticker = fakeAttachment({ contentType: IMAGE_WEBP });
    const attachments = [fakeAttachment({ contentType: VIDEO_MP4 })];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, sticker, attachments }),
      'image'
    );
  });

  it('labels a mixed image and video set as files', () => {
    const attachments = [
      fakeAttachment({ contentType: IMAGE_JPEG }),
      fakeAttachment({ contentType: VIDEO_MP4 }),
    ];
    assert.strictEqual(
      getCopyAttachmentKind({ ...base, attachments }),
      'files'
    );
  });

  it('hides the item when any attachment is not downloaded', () => {
    const attachments = [fakeAttachment(), fakeAttachment({ path: undefined })];
    assert.isNull(getCopyAttachmentKind({ ...base, attachments }));
    const sticker = fakeAttachment({ path: undefined });
    assert.isNull(getCopyAttachmentKind({ ...base, sticker }));
  });

  it('hides the item for view-once, deleted, and unaccepted requests', () => {
    const attachments = [fakeAttachment()];
    assert.isNull(
      getCopyAttachmentKind({ ...base, attachments, isViewOnce: true })
    );
    const sticker = fakeAttachment({ contentType: IMAGE_WEBP });
    assert.isNull(
      getCopyAttachmentKind({ ...base, sticker, isViewOnce: true })
    );
    assert.isNull(
      getCopyAttachmentKind({
        ...base,
        attachments,
        isDeletedForEveryone: true,
      })
    );
    assert.isNull(
      getCopyAttachmentKind({
        ...base,
        attachments,
        isBlockedByMessageRequest: true,
      })
    );
  });
});
