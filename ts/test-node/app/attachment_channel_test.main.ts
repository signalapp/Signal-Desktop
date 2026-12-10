// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';
import { ipcMain, protocol } from 'electron';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  handleAttachmentRequest,
  initialize,
} from '../../../app/attachment_channel.main.ts';
import type { MainSQL } from '../../../ts/sql/main.main.ts';

describe('attachment_channel', () => {
  const VALID_KEY = randomBytes(64).toString('base64');

  let sandbox: sinon.SinonSandbox;
  let tempDir: string;
  let attachmentsDir: string;

  before(async () => {
    sandbox = sinon.createSandbox();
    sandbox.stub(ipcMain, 'handle');
    sandbox.stub(protocol, 'handle');

    tempDir = await mkdtemp(join(tmpdir(), 'signal-attachment-channel-test-'));
    attachmentsDir = join(tempDir, 'attachments.noindex');
    await mkdir(join(attachmentsDir, '00'), { recursive: true });

    initialize({
      configDir: tempDir,
      sql: {} as MainSQL,
    });
  });

  after(async () => {
    sandbox.restore();
    await rm(tempDir, { recursive: true, force: true });
  });

  it('returns 404 when a v2 ciphertext attachment does not exist', async () => {
    const req = new Request(
      `attachment://v2/00/missing?key=${encodeURIComponent(VALID_KEY)}&size=128`,
      { headers: { range: 'bytes=0-' } }
    );

    const res = await handleAttachmentRequest(req);
    assert.strictEqual(res.status, 404);
  });

  it('returns 404 when a v1 plaintext attachment does not exist', async () => {
    const req = new Request('attachment://v1/00/missing', {
      headers: { range: 'bytes=0-' },
    });

    const res = await handleAttachmentRequest(req);
    assert.strictEqual(res.status, 404);
  });

  it('returns 404 when a weakly referenced attachment does not exist', async () => {
    const req = new Request(
      `attachment://v2/00/missing?weakReference=true&key=${encodeURIComponent(VALID_KEY)}&size=128`
    );

    const res = await handleAttachmentRequest(req);
    assert.strictEqual(res.status, 404);
  });

  it('streams an existing v1 plaintext attachment with 206 for range requests', async () => {
    const content = Buffer.from('hello world');
    await writeFile(join(attachmentsDir, '00', 'plain'), content);

    const req = new Request('attachment://v1/00/plain?size=11', {
      headers: { range: 'bytes=6-' },
    });

    const res = await handleAttachmentRequest(req);
    assert.strictEqual(res.status, 206);
    assert.strictEqual(await res.text(), 'world');
  });

  it('errors the response stream instead of hanging when first-pass decryption fails', async () => {
    await writeFile(
      join(attachmentsDir, '00', 'corrupt'),
      Buffer.alloc(32, 0xaa)
    );

    const req = new Request(
      `attachment://v2/00/corrupt?key=${encodeURIComponent(VALID_KEY)}&size=16`,
      { headers: { range: 'bytes=0-' } }
    );

    const res = await handleAttachmentRequest(req);
    assert.strictEqual(res.status, 206);
    await assert.isRejected(res.arrayBuffer());
  });
});
