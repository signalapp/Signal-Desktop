// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import * as sinon from 'sinon';

import {
  onTimeTravel,
  startTimeTravelDetector,
} from '../../util/startTimeTravelDetector.std.ts';

describe('startTimeTravelDetector', () => {
  let sandbox: sinon.SinonSandbox;
  let unsubscribe: (() => void) | null = null;

  beforeEach(() => {
    sandbox = sinon.createSandbox({ useFakeTimers: true });
  });

  afterEach(() => {
    if (unsubscribe != null) {
      unsubscribe();
      unsubscribe = null;
    }
    sandbox.restore();
  });

  it('calls the callback when the time between checks is more than 2 seconds', async () => {
    const callback = sandbox.fake();

    unsubscribe = onTimeTravel(callback);
    startTimeTravelDetector();

    // Normal clock behavior
    await sandbox.clock.tickAsync(1234);
    await sandbox.clock.tickAsync(5678);
    sinon.assert.notCalled(callback);

    // Time travel ≤2s
    sandbox.clock.setSystemTime(Date.now() + 1000);
    await sandbox.clock.tickAsync(1000);
    sinon.assert.notCalled(callback);
    sandbox.clock.setSystemTime(Date.now() + 1999);
    await sandbox.clock.tickAsync(1);
    sinon.assert.notCalled(callback);

    // Time travel >2s
    sandbox.clock.setSystemTime(Date.now() + 2001);
    await sandbox.clock.nextAsync();
    sinon.assert.calledOnce(callback);
    sandbox.clock.setSystemTime(Date.now() + 9999);
    await sandbox.clock.nextAsync();
    sinon.assert.calledTwice(callback);

    // Normal clock behavior
    await sandbox.clock.tickAsync(9876);
    sinon.assert.calledTwice(callback);
  });

  it('can detect time travel right after initialization', async () => {
    const callback = sandbox.fake();

    unsubscribe = onTimeTravel(callback);
    startTimeTravelDetector();

    sandbox.clock.setSystemTime(Date.now() + 2001);
    await sandbox.clock.nextAsync();
    sinon.assert.calledOnce(callback);
  });
});
