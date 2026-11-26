// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';

import { waitForOnline } from '../../util/waitForOnline.std.ts';

describe('waitForOnline', () => {
  let sandbox: sinon.SinonSandbox;

  beforeEach(() => {
    sandbox = sinon.createSandbox();
  });

  afterEach(() => {
    sandbox.restore();
  });

  type FakeServer = Readonly<{
    isOnline: () => boolean;
    onOnline: sinon.SinonStub<[() => void], () => void>;
    unsubscribe: sinon.SinonStub<[], void>;
  }>;

  function getFakeServer(online: boolean): FakeServer {
    const unsubscribe = sinon.stub<[], void>();
    const onOnline = sinon
      .stub<[() => void], () => void>()
      .returns(unsubscribe);
    return { isOnline: () => online, onOnline, unsubscribe };
  }

  it("resolves immediately if you're online", async () => {
    const fakeServer = getFakeServer(true);

    await waitForOnline({ server: fakeServer });

    sinon.assert.notCalled(fakeServer.onOnline);
    sinon.assert.notCalled(fakeServer.unsubscribe);
  });

  it("if you're offline, resolves as soon as you're online (and cleans up listeners)", async () => {
    const fakeServer = getFakeServer(false);

    fakeServer.onOnline.callsFake(callback => {
      setTimeout(callback, 0);
      return fakeServer.unsubscribe;
    });

    let done = false;
    const promise = (async () => {
      await waitForOnline({ server: fakeServer });
      done = true;
    })();

    assert.isFalse(done);

    await promise;

    assert.isTrue(done);
    sinon.assert.calledOnce(fakeServer.onOnline);
    sinon.assert.calledOnce(fakeServer.unsubscribe);
  });

  it("resolves immediately if you're online when passed a timeout", async () => {
    const fakeServer = getFakeServer(true);

    await waitForOnline({
      server: fakeServer,
      timeout: 1234,
    });

    sinon.assert.notCalled(fakeServer.onOnline);
    sinon.assert.notCalled(fakeServer.unsubscribe);
  });

  it("resolves immediately if you're online even if passed a timeout of 0", async () => {
    const fakeServer = getFakeServer(true);

    await waitForOnline({ server: fakeServer, timeout: 0 });

    sinon.assert.notCalled(fakeServer.onOnline);
    sinon.assert.notCalled(fakeServer.unsubscribe);
  });

  it("if you're offline, resolves as soon as you're online if it happens before the timeout", async () => {
    const clock = sandbox.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout'],
    });

    const fakeServer = getFakeServer(false);

    fakeServer.onOnline.callsFake(callback => {
      setTimeout(callback, 1000);
      return fakeServer.unsubscribe;
    });

    let done = false;
    void (async () => {
      await waitForOnline({
        server: fakeServer,
        timeout: 9999,
      });
      done = true;
    })();

    await clock.tickAsync(600);
    assert.isFalse(done);

    await clock.tickAsync(500);

    assert.isTrue(done);
  });

  it('rejects if too much time has passed, and cleans up listeners', async () => {
    const clock = sandbox.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout'],
    });

    const fakeServer = getFakeServer(false);

    fakeServer.onOnline.callsFake(callback => {
      setTimeout(callback, 9999);
      return fakeServer.unsubscribe;
    });

    const promise = waitForOnline({
      server: fakeServer,
      timeout: 100,
    });

    await clock.tickAsync(500);

    await assert.isRejected(promise);

    sinon.assert.calledOnce(fakeServer.unsubscribe);
  });

  it('rejects if offline and passed a timeout of 0', async () => {
    const fakeServer = getFakeServer(false);

    fakeServer.onOnline.callsFake(callback => {
      setTimeout(callback, 9999);
      return fakeServer.unsubscribe;
    });

    const promise = waitForOnline({
      server: fakeServer,
      timeout: 100,
    });

    await assert.isRejected(promise);
  });
});
