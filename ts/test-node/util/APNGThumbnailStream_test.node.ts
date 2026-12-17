// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { Buffer } from 'node:buffer';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { readFile } from 'node:fs/promises';

import { APNGThumbnailStream } from '../../util/APNGThumbnailStream.node.ts';

const PNG_PATH = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'fixtures',
  'Animated_PNG_example_bouncing_beach_ball.png'
);

describe('APNGThumbnailStream', () => {
  let file: Buffer<ArrayBuffer>;
  before(async () => {
    file = await readFile(PNG_PATH);
  });

  for (let stride = 1; stride <= 16 * 1024; stride *= 2) {
    // oxlint-disable-next-line no-loop-func
    it(`should process sample apng stride=${stride}`, async () => {
      const thumbStream = new APNGThumbnailStream();
      const chunks = new Array<Buffer<ArrayBuffer>>();
      thumbStream.on('data', chunk => {
        chunks.push(chunk);
      });
      await pipeline(
        Readable.from(
          (function* generate() {
            for (let i = 0; i < file.byteLength; i += stride) {
              yield file.subarray(i, i + stride);
            }
          })()
        ),
        thumbStream
      );
      assert.strictEqual(thumbStream.duration, 1.4999999999999996);

      const out = Buffer.concat(chunks);
      assert.strictEqual(out.byteLength, file.byteLength);
      assert.deepStrictEqual(out.subarray(0, 44), file.subarray(0, 44));
      // We should only replace number of plays and number of frames (and crc)
      assert.strictEqual(
        out.subarray(44, 53).toString('hex'),
        '0100000001c32ad936'
      );
      assert.deepStrictEqual(out.subarray(53), file.subarray(53));
    });
  }

  it('should pass through on incomplete png data', async () => {
    const thumbStream = new APNGThumbnailStream();
    const chunks = new Array<Buffer<ArrayBuffer>>();
    thumbStream.on('data', chunk => {
      chunks.push(chunk);
    });

    const expected = Buffer.concat([Buffer.from('\x89PNG')]);
    await pipeline(Readable.from([expected]), thumbStream);
    assert.strictEqual(thumbStream.duration, 0);

    const out = Buffer.concat(chunks);
    assert.deepStrictEqual(out, expected);
  });

  it('should pass through on invalid png', async () => {
    const thumbStream = new APNGThumbnailStream();
    const chunks = new Array<Buffer<ArrayBuffer>>();
    thumbStream.on('data', chunk => {
      chunks.push(chunk);
    });

    const expected = Buffer.concat([
      // Add valid header
      Buffer.from('\x89PNG\r\n\r\n'),
      randomBytes(1024),
    ]);
    await pipeline(Readable.from([expected]), thumbStream);
    assert.strictEqual(thumbStream.duration, 0);

    const out = Buffer.concat(chunks);
    assert.deepStrictEqual(out, expected);
  });
});
