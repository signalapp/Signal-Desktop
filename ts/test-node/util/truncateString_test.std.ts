// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { truncateString } from '../../util/truncateString.std.ts';

describe('truncateString', () => {
  it('returns an empty string when no graphemes fit', () => {
    assert.strictEqual(
      truncateString('XY', { byteLimit: 2, graphemeLimit: 0 }),
      ''
    );
  });

  it('returns an empty string when no bytes fit', () => {
    assert.strictEqual(
      truncateString('XY', { byteLimit: 0, graphemeLimit: 2 }),
      ''
    );
  });

  it('handles a negative remaining limit', () => {
    assert.strictEqual(truncateString('XY', { byteLimit: -1 }), '');
    assert.strictEqual(truncateString('XY', { graphemeLimit: -1 }), '');
  });

  it('keeps whole graphemes and respects omitted limits', () => {
    assert.strictEqual(truncateString('👍🏽Y', { graphemeLimit: 1 }), '👍🏽');
    assert.strictEqual(truncateString('XY', { byteLimit: 1 }), 'X');
    assert.strictEqual(truncateString('XY'), 'XY');
  });
});
