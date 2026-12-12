// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import Fuse from 'fuse.js';
import type { FuseOptionKey, IFuseOptions } from 'fuse.js';
import type { Emoji } from './Emoji.std.ts';
import {
  _toEmojiCompletionQuery,
  _toEmojiCompletionQueryWithDiacritics,
} from './_internal/completion.std.ts';
import { getLocaleIndexes } from './_internal/emojiLocale.std.ts';
import type {
  LocaleEntry,
  LocaleIndexes,
} from './_internal/emojiLocale.std.ts';
import { lazy } from './_internal/lazy.std.ts';

type EmojiSearchFuseKey = FuseOptionKey<LocaleEntry> & {
  name: keyof LocaleEntry;
};

const EmojiSearchFuseKeys: Array<EmojiSearchFuseKey> = [
  { name: 'completion', weight: 100 },
  { name: 'completionAlts', weight: 1 },
  { name: 'emoticon', weight: 50 },
  { name: 'emoticonAlts', weight: 1 },
];

const EmojiSearchFuseFuzzyOptions: IFuseOptions<LocaleEntry> = {
  shouldSort: false,
  threshold: 0.2,
  minMatchCharLength: 1,
  keys: EmojiSearchFuseKeys,
  includeScore: true,
};

const EmojiSearchFuseExactOptions: IFuseOptions<LocaleEntry> = {
  shouldSort: false,
  threshold: 0,
  minMatchCharLength: 1,
  keys: EmojiSearchFuseKeys,
  includeScore: true,
};

type EmojiSearchFuses = Readonly<{
  size: number;
  getExact: () => Fuse<LocaleEntry>;
  getFuzzy: () => Fuse<LocaleEntry>;
}>;

function createEmojiSearchFuses(
  entries: ReadonlyArray<LocaleEntry>
): EmojiSearchFuses {
  const size = entries.length;
  const INDEX = lazy(() => Fuse.createIndex(EmojiSearchFuseKeys, entries));
  return {
    size,
    getExact: lazy(() => {
      return new Fuse(entries, EmojiSearchFuseExactOptions, INDEX());
    }),
    getFuzzy: lazy(() => {
      return new Fuse(entries, EmojiSearchFuseFuzzyOptions, INDEX());
    }),
  };
}

const FUSES_BY_LOCALE = new WeakMap<LocaleIndexes, EmojiSearchFuses>();

function getSearchFuses(): EmojiSearchFuses {
  const indexes = getLocaleIndexes();
  const cached = FUSES_BY_LOCALE.get(indexes);
  if (cached != null) {
    return cached;
  }
  const fuses = createEmojiSearchFuses(indexes.entries);
  FUSES_BY_LOCALE.set(indexes, fuses);
  return fuses;
}

export namespace EmojiSearch {
  /**
   * Finds emoji whose short names (in the locale from `Emoji.setupLocale()`)
   * or emoticons match `input`, best match first.
   */
  export function search(
    input: string,
    limit = 200
  ): ReadonlyArray<Emoji.Parent> {
    if (input.trim() === '') {
      return []; // fast path
    }

    const fuses = getSearchFuses();

    const query = _toEmojiCompletionQuery(input.trim() as Emoji.ShortName);
    const queryWithDiacritics = _toEmojiCompletionQueryWithDiacritics(
      input.trim() as Emoji.ShortName
    );
    const fuse = query.length < 2 ? fuses.getExact() : fuses.getFuzzy();
    const results = fuse.search(query.substring(0, 32));

    const scores = results.map(result => {
      const { item } = result;
      const { parent } = item;

      const altWithDiacritics = item.completionAltsWithDiacritics.find(alt => {
        return alt.startsWith(queryWithDiacritics);
      });
      const alt = item.completionAlts.find(completionAlt => {
        return completionAlt.startsWith(query);
      });

      let score: number;
      if (item.completionWithDiacritics.startsWith(queryWithDiacritics)) {
        // Primary completion prefix matches in [0,1] range
        score = 1 - query.length / item.completion.length;
      } else if (item.completion.startsWith(query)) {
        // Primary completion prefix matches without diacritics in [1,2] range
        score = 2 - query.length / item.completion.length;
      } else if (altWithDiacritics != null) {
        // Alt prefix matches in [2,3] range, so "stuck" beats German "Stück"
        score = 3 - query.length / altWithDiacritics.length;
      } else if (alt != null) {
        // Alt prefix matches without diacritics in [3,4] range
        score = 4 - query.length / alt.length;
      } else {
        const queryScore = result.score ?? 0;
        const rankScore = item.rank / fuses.size;
        // Other matches in [4,] range ordered by score and rank
        score = 4 + queryScore + rankScore;
      }

      return { parent, score };
    });

    const sorted = scores.toSorted((a, b) => {
      return a.score - b.score;
    });

    return sorted.slice(0, limit).map(result => {
      return result.parent;
    });
  }
}
