// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';

import { log } from '../../logging/log.std.ts';

describe('root logger', () => {
  it('routes warnings and errors to their respective console methods', () => {
    const sandbox = sinon.createSandbox();
    try {
      const warn = sandbox.stub(console, 'warn');
      const error = sandbox.stub(console, 'error');

      log.warn('test warning');
      assert.isTrue(warn.calledOnce);
      assert.isTrue(error.notCalled);

      log.error('test error');
      assert.isTrue(error.calledOnce);
      assert.isTrue(warn.calledOnce);
    } finally {
      sandbox.restore();
    }
  });
});
