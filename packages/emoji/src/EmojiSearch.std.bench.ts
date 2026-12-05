// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, test } from 'vitest';
import { EmojiSearch } from './EmojiSearch.std.ts';

describe('EmojiSearch', () => {
  test('search', async ({ bench }) => {
    // Warm up the lazily built search index so it isn't part of the results
    EmojiSearch.search('warmup');

    await bench.compare(
      bench('short query (exact)', () => {
        EmojiSearch.search('o');
      }),
      bench('prefix query (fuzzy)', () => {
        EmojiSearch.search('thinkin');
      }),
      bench('emoticon query', () => {
        EmojiSearch.search(':D');
      }),
      bench('no results', () => {
        EmojiSearch.search('thisshouldnotmatchanything');
      })
    );
  });
});
