// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { Readable } from 'node:stream';
import { once } from 'node:events';

import { toReadableStream } from '../../util/readableStream.std.ts';

describe('toReadableStream', () => {
  it('should produce data', async () => {
    const iter = (async function* () {
      yield new Uint8Array([1, 2, 3]);
      yield new Uint8Array([4, 5, 6]);
    })();

    const stream = toReadableStream(iter);
    const reader = stream.getReader();

    assert.deepStrictEqual(await reader.read(), {
      value: new Uint8Array([1, 2, 3]),
      done: false,
    });
    assert.deepStrictEqual(await reader.read(), {
      value: new Uint8Array([4, 5, 6]),
      done: false,
    });
    assert.deepStrictEqual(await reader.read(), {
      value: undefined,
      done: true,
    });
  });

  it('should handle errors', async () => {
    const iter = (async function* () {
      yield new Uint8Array([1, 2, 3]);
      throw new Error('error');
    })();

    const stream = toReadableStream(iter);
    const reader = stream.getReader();

    assert.deepStrictEqual(await reader.read(), {
      value: new Uint8Array([1, 2, 3]),
      done: false,
    });
    await assert.isRejected(reader.read(), 'error');
  });

  it('should cancel', async () => {
    const readable = Readable.from([
      Buffer.from('hello'),
      Buffer.from('world'),
    ]);

    const stream = toReadableStream(readable);
    const reader = stream.getReader();

    const onError = once(readable, 'error');

    await reader.cancel();
    assert.deepStrictEqual(
      (await onError).at(0)?.message,
      'The operation was aborted'
    );
    assert.deepStrictEqual(await reader.read(), {
      value: undefined,
      done: true,
    });
  });
});
