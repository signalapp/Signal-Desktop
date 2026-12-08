// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { removeInvalidXmlCharacters } from '../../util/removeInvalidXmlCharacters.std.ts';

describe('removeInvalidXmlCharacters', () => {
  it('keeps ordinary text, whitespace and emoji', () => {
    const text = 'Hi there\tfriend\r\n<&> café 😀';
    assert.strictEqual(removeInvalidXmlCharacters(text), text);
  });

  it('removes control characters other than tab, newline and return', () => {
    assert.strictEqual(
      removeInvalidXmlCharacters('a\u0000b\u0008c\u000Bd\u000Ce\u001Ff'),
      'abcdef'
    );
  });

  it('removes lone surrogates', () => {
    assert.strictEqual(removeInvalidXmlCharacters('a\uD83Db\uDE00c'), 'abc');
  });

  it('removes U+FFFE and U+FFFF', () => {
    assert.strictEqual(removeInvalidXmlCharacters('a\uFFFEb\uFFFFc'), 'abc');
  });
});
