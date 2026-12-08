// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { replaceLeadingDotsInFileName } from '../../util/replaceLeadingDotsInFileName.std.ts';

describe('replaceLeadingDotsInFileName', () => {
  it('replaces any run of leading dots with one underscore', () => {
    assert.strictEqual(replaceLeadingDotsInFileName('.zshenv'), '_zshenv');
    assert.strictEqual(replaceLeadingDotsInFileName('..zshenv'), '_zshenv');
    assert.strictEqual(replaceLeadingDotsInFileName('..'), '_');
  });

  it('leaves other names alone', () => {
    assert.strictEqual(replaceLeadingDotsInFileName('dog.jpg'), 'dog.jpg');
    assert.strictEqual(replaceLeadingDotsInFileName('dog..jpg'), 'dog..jpg');
  });
});
