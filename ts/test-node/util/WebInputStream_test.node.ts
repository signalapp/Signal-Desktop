// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { assert } from 'chai';
import { Buffer } from 'node:buffer';

import { WebInputStream } from '../../util/WebInputStream.node.ts';

describe('WebInputStream', () => {
  it('reads chunk in the middle of the stream', async () => {
    const input = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from('prefixcontentend'));
        controller.close();
      },
    });

    const stream = new WebInputStream(input);
    await stream.skip('prefix'.length);
    const data = await stream.read('content'.length);
    assert.strictEqual(Buffer.from(data).toString(), 'content');
    await stream.close();
  });

  it('reads chunk past the end of the stream', async () => {
    const input = new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from('prefixcontent'));
        controller.close();
      },
    });

    const stream = new WebInputStream(input);
    await stream.skip('prefix'.length);
    {
      const data = await stream.read(1);
      assert.strictEqual(Buffer.from(data).toString(), 'c');
    }
    {
      const data = await stream.read(6);
      assert.strictEqual(Buffer.from(data).toString(), 'ontent');
    }
    {
      const data = await stream.read(1024);
      assert.strictEqual(Buffer.from(data).toString(), '');
    }
    await stream.close();
  });

  it('handles stream errors', async () => {
    let isFirst = false;
    const input = new ReadableStream({
      pull(controller) {
        if (!isFirst) {
          isFirst = true;
          controller.enqueue(Buffer.from('content'));
          return;
        }

        controller.error(new Error('hello'));
      },
    });

    const stream = new WebInputStream(input);
    await stream.read(7);

    await assert.isRejected(stream.read(1024), 'hello');
  });
});
