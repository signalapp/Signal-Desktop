// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { getAttachmentDownloadUrl } from '../../util/getAttachmentDownloadUrl.std.ts';
import { fakeAttachment } from '../../test-helpers/fakeAttachment.std.ts';
import { getSuggestedFilename } from '../../util/Attachment.std.ts';
import {
  APPLICATION_OCTET_STREAM,
  IMAGE_JPEG,
  stringToMIMEType,
} from '../../types/MIME.std.ts';

const v2 = {
  version: 2 as const,
  localKey: 'bG9jYWxrZXk=',
  size: 1234,
  path: 'ab/abcdef',
};

describe('getAttachmentDownloadUrl', () => {
  it('builds mime:filename:url for a v2 attachment on macOS', () => {
    const attachment = fakeAttachment({
      ...v2,
      contentType: IMAGE_JPEG,
      fileName: 'photo.jpg',
    });
    const value = getAttachmentDownloadUrl({
      attachment,
      timestamp: 0,
      platform: 'darwin',
    });
    assert.isNotNull(value);
    const [mime, name, ...rest] = value.split(':');
    assert.strictEqual(mime, APPLICATION_OCTET_STREAM);
    assert.strictEqual(name, 'photo.jpg');
    const url = new URL(rest.join(':'));
    assert.strictEqual(url.protocol, 'attachment:');
    assert.strictEqual(url.host, 'v2');
    assert.strictEqual(url.pathname, '/ab/abcdef');
    assert.strictEqual(url.searchParams.get('key'), v2.localKey);
    assert.strictEqual(url.searchParams.get('size'), '1234');
  });

  it('returns null on Windows, where Chromium leaves a plaintext temp file', () => {
    const attachment = fakeAttachment({ ...v2, fileName: 'a.pdf' });
    assert.isNull(
      getAttachmentDownloadUrl({ attachment, timestamp: 0, platform: 'win32' })
    );
  });

  it('returns null on Linux, where Chromium has no download drag', () => {
    const attachment = fakeAttachment({ ...v2, fileName: 'a.pdf' });
    assert.isNull(
      getAttachmentDownloadUrl({ attachment, timestamp: 0, platform: 'linux' })
    );
  });

  it('builds a v1 URL without a key on macOS', () => {
    const attachment = fakeAttachment({
      version: undefined,
      localKey: undefined,
      path: 'ab/abcdef',
      fileName: 'a.pdf',
    });
    const value = getAttachmentDownloadUrl({
      attachment,
      timestamp: 0,
      platform: 'darwin',
    });
    assert.isNotNull(value);
    const url = new URL(value.split(':').slice(2).join(':'));
    assert.strictEqual(url.protocol, 'attachment:');
    assert.strictEqual(url.host, 'v1');
    assert.isNull(url.searchParams.get('key'));
  });

  it('ignores the sender-supplied content type', () => {
    const attachment = fakeAttachment({
      ...v2,
      fileName: 'report.pdf',
      contentType: stringToMIMEType('x:evil.exe:https://evil.example/c?'),
    });
    const value = getAttachmentDownloadUrl({
      attachment,
      timestamp: 0,
      platform: 'darwin',
    });
    assert.isNotNull(value);
    const [mime, name, ...rest] = value.split(':');
    assert.strictEqual(mime, APPLICATION_OCTET_STREAM);
    assert.strictEqual(name, 'report.pdf');
    assert.strictEqual(new URL(rest.join(':')).protocol, 'attachment:');
  });

  it('replaces colons in the file name', () => {
    const attachment = fakeAttachment({ ...v2, fileName: 'a:b:c.txt' });
    const value = getAttachmentDownloadUrl({
      attachment,
      timestamp: 0,
      platform: 'darwin',
    });
    assert.isNotNull(value);
    assert.strictEqual(value.split(':')[1], 'a_b_c.txt');
  });

  it('uses the Save file name when the attachment has none', () => {
    const attachment = fakeAttachment({
      ...v2,
      fileName: undefined,
      contentType: IMAGE_JPEG,
    });
    const value = getAttachmentDownloadUrl({
      attachment,
      timestamp: 0,
      platform: 'darwin',
    });
    assert.isNotNull(value);
    assert.match(value.split(':')[1] ?? '', /^signal\.jpg$/);
  });

  it('uses the timestamped Save file name when there is a timestamp', () => {
    const timestamp = Date.UTC(2026, 0, 2, 3, 4, 5);
    const attachment = fakeAttachment({
      ...v2,
      fileName: undefined,
      contentType: IMAGE_JPEG,
    });
    const value = getAttachmentDownloadUrl({
      attachment,
      timestamp,
      platform: 'darwin',
    });
    assert.isNotNull(value);
    const name = value.split(':')[1];
    assert.strictEqual(name, getSuggestedFilename({ attachment, timestamp }));
    assert.match(
      name ?? '',
      /^signal-2026-\d{2}-\d{2}-\d{2}-\d{2}-\d{2}-000\.jpg$/
    );
  });

  it('returns null when the attachment is not downloaded', () => {
    const attachment = fakeAttachment({ ...v2, path: undefined });
    assert.isNull(
      getAttachmentDownloadUrl({ attachment, timestamp: 0, platform: 'darwin' })
    );
  });

  it('returns null for v2 without the keys needed to decrypt', () => {
    for (const missing of [{ localKey: undefined }, { size: undefined }]) {
      const attachment = fakeAttachment({ ...v2, ...missing });
      assert.isNull(
        getAttachmentDownloadUrl({
          attachment,
          timestamp: 0,
          platform: 'darwin',
        })
      );
    }
  });

  it('returns null for dangerous file types, like Save', () => {
    const attachment = fakeAttachment({
      ...v2,
      fileName: 'setup.exe',
      contentType: APPLICATION_OCTET_STREAM,
    });
    assert.isNull(
      getAttachmentDownloadUrl({
        attachment,
        timestamp: 0,
        platform: 'darwin',
      })
    );
  });
});
