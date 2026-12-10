// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';
import { Input, MP4 } from 'mediabunny';

import { createUrlSource } from '../../util/urlSource.dom.ts';

describe('urlSource', () => {
  const TEST_URL = 'attachment://v2/00/test-attachment?key=abc&size=100';

  let sandbox: sinon.SinonSandbox;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
  });

  afterEach(() => {
    sandbox.restore();
  });

  it('does not retry when fetch rejects', async () => {
    const fetchStub = sandbox
      .stub(globalThis, 'fetch')
      .rejects(new Error('Failed to fetch'));

    const source = createUrlSource(TEST_URL);
    const input = new Input({
      formats: [MP4],
      source,
    });

    await assert.isRejected(input.getFormat());
    sinon.assert.calledOnce(fetchStub);
  });

  it('does not retry when a 206 response stream errors', async () => {
    const fetchStub = sandbox.stub(globalThis, 'fetch').callsFake(async () => {
      const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull(controller) {
          controller.error(new Error('ENOENT'));
        },
      });

      return new Response(body, {
        status: 206,
        headers: {
          'Content-Range': 'bytes 0-99/100',
          'Content-Length': '100',
        },
      });
    });

    const source = createUrlSource(TEST_URL);
    const input = new Input({
      formats: [MP4],
      source,
    });

    await assert.isRejected(input.getFormat());
    sinon.assert.calledOnce(fetchStub);
  });

  it('does not retry when a 206 response ends without delivering data', async () => {
    const fetchStub = sandbox.stub(globalThis, 'fetch').callsFake(async () => {
      const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
        start(controller) {
          controller.close();
        },
      });

      return new Response(body, {
        status: 206,
        headers: {
          'Content-Range': 'bytes 0-99/100',
          'Content-Length': '100',
        },
      });
    });

    const source = createUrlSource(TEST_URL);
    const input = new Input({
      formats: [MP4],
      source,
    });

    await assert.isRejected(input.getFormat());
    sinon.assert.calledOnce(fetchStub);
  });

  it('logs a warning instead of throwing an unhandled rejection when a prefetch worker errors', async () => {
    let pullCount = 0;
    const fetchStub = sandbox.stub(globalThis, 'fetch').callsFake(async () => {
      const body = new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull(controller) {
          pullCount += 1;
          if (pullCount === 1) {
            controller.enqueue(new Uint8Array(16));
            return;
          }
          controller.error(new Error('ENOENT'));
        },
      });

      return new Response(body, {
        status: 206,
        headers: {
          'Content-Range': 'bytes 0-999999/1000000',
          'Content-Length': '1000000',
        },
      });
    });

    let resolveLogged: ((args: Array<unknown>) => void) | undefined;
    const warningLogged = new Promise<Array<unknown>>(resolve => {
      resolveLogged = resolve;
    });
    const warnStub = sandbox.stub(console, 'warn').callsFake((...args) => {
      if (String(args[0]).includes('Unhandled UrlSource error:')) {
        resolveLogged?.(args);
      }
    });

    const source = createUrlSource(TEST_URL);
    const size = await source.getSize();
    assert.strictEqual(size, 1000000);

    const loggedArgs = await warningLogged;
    assert.include(String(loggedArgs[0]), 'Unhandled UrlSource error:');
    assert.include(String(loggedArgs[3]), 'ENOENT');
    sinon.assert.calledOnce(fetchStub);
    sinon.assert.called(warnStub);
  });
});
