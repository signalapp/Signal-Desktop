// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { PassThrough } from 'node:stream';
import { once } from 'node:events';

import { toWritableStream } from '../../util/writableStream.std.ts';

describe('toWritableStream', () => {
  let p: PassThrough;
  let data = '';

  beforeEach(() => {
    p = new PassThrough();
    p.on('data', chunk => {
      data += Buffer.from(chunk).toString();
    });
  });

  afterEach(() => {
    data = '';
  });

  it('should consume data', async () => {
    const stream = toWritableStream(p);
    const writer = stream.getWriter();

    await writer.write(Buffer.from('hello'));
    await writer.write(Buffer.from(' world'));
    await writer.close();

    assert.deepStrictEqual(data, 'hello world');
  });

  it('should handle external errors', async () => {
    const stream = toWritableStream(p);
    const writer = stream.getWriter();

    await writer.write(Buffer.from('hello'));
    await writer.abort();

    assert.strictEqual((await once(p, 'error'))[0].message, 'Aborted');
    assert.deepStrictEqual(data, 'hello');
  });

  it('should handle internal errors', async () => {
    const stream = toWritableStream(p);
    const writer = stream.getWriter();

    await writer.write(Buffer.from('hello'));

    p.emit('error', new Error('Aborted'));

    await assert.isRejected(writer.write(Buffer.from('world')), 'Aborted');
  });
});
