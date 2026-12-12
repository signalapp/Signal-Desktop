// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { Emoji } from '../Emoji.std.ts';
import { assert } from './assert.std.ts';
import {
  _toEmojiCompletionQueryWithDiacritics,
  _toEmojiCompletionQuery,
} from './completion.std.ts';
import {
  ALL_PARENTS_WITH_DEFAULT_RANK,
  getParentInfo,
  isParentInData,
} from './emojiData.std.ts';
import { lazy } from './lazy.std.ts';

export type LocaleEntry = Readonly<{
  parent: Emoji.Parent;
  rank: number;
  completion: Emoji.CompletionQuery;
  completionAlts: ReadonlyArray<Emoji.CompletionQuery>;
  completionWithDiacritics: string;
  completionAltsWithDiacritics: ReadonlyArray<string>;
  emoticon: string | null;
  emoticonAlts: ReadonlyArray<string>;
}>;

export type LocaleIndexes = Readonly<{
  entries: ReadonlyArray<LocaleEntry>;
  parentToShortName: ReadonlyMap<Emoji.Parent, Emoji.ShortName>;
  completionToParent: ReadonlyMap<Emoji.CompletionQuery, Emoji.Parent>;
}>;

type LocaleNames = Readonly<{
  shortName: Emoji.ShortName;
  shortNameAlts: ReadonlyArray<Emoji.ShortName>;
  rank: number;
  emoticonAlts: ReadonlyArray<string>;
}>;

function createLocaleIndexes(
  getNames: (parent: Emoji.Parent, defaultRank: number) => LocaleNames
): LocaleIndexes {
  const entries: Array<LocaleEntry> = [];
  const parentToShortName = new Map<Emoji.Parent, Emoji.ShortName>();
  const completionToParent = new Map<Emoji.CompletionQuery, Emoji.Parent>();

  for (const [parent, defaultRank] of ALL_PARENTS_WITH_DEFAULT_RANK()) {
    const info = getParentInfo(parent);
    const names = getNames(parent, defaultRank);

    const completion = _toEmojiCompletionQuery(names.shortName);
    const completionAlts: Array<Emoji.CompletionQuery> = [];
    const completionAltsWithDiacritics: Array<string> = [];
    for (const shortNameAlt of names.shortNameAlts) {
      completionAlts.push(_toEmojiCompletionQuery(shortNameAlt));
      completionAltsWithDiacritics.push(
        _toEmojiCompletionQueryWithDiacritics(shortNameAlt)
      );
    }

    parentToShortName.set(parent, names.shortName);
    completionToParent.set(completion, parent);

    entries.push({
      parent,
      rank: names.rank,
      completion,
      completionAlts,
      completionWithDiacritics: _toEmojiCompletionQueryWithDiacritics(
        names.shortName
      ),
      completionAltsWithDiacritics,
      emoticon: info.emoticon ?? null,
      emoticonAlts: names.emoticonAlts,
    });
  }

  return { entries, parentToShortName, completionToParent };
}

export const getDefaultLocaleIndexes = lazy(() => {
  return createLocaleIndexes((parent, defaultRank) => {
    const info = getParentInfo(parent);
    return {
      shortName: info.shortName,
      shortNameAlts: info.shortNameAlts ?? [],
      rank: defaultRank,
      emoticonAlts: info.emoticonAlts ?? [],
    };
  });
});

let getCurrentLocaleIndexes: (() => LocaleIndexes) | null = null;

export function setLocaleData(localeData: Emoji.EmojiLocaleData): void {
  getCurrentLocaleIndexes = lazy(() => {
    const localeItemsByParent = new Map<Emoji.Parent, Emoji.EmojiLocaleItem>();
    for (const item of localeData) {
      if (isParentInData(item.emoji)) {
        localeItemsByParent.set(item.emoji, item);
      }
    }

    return createLocaleIndexes((parent, defaultRank) => {
      const info = getParentInfo(parent);
      const item = localeItemsByParent.get(parent);

      const allShortNames = Array.from(
        item?.tags ?? [],
        tag => tag as Emoji.ShortName
      );
      allShortNames.push(info.shortName);
      if (info.shortNameAlts != null) {
        allShortNames.push(...info.shortNameAlts);
      }

      return {
        shortName: assert(allShortNames.at(0)),
        shortNameAlts: allShortNames.slice(1),
        rank: item?.rank ?? defaultRank,
        emoticonAlts: [],
      };
    });
  });
}

/** The indexes for the locale from `Emoji.setupLocale()`, or English. */
export function getLocaleIndexes(): LocaleIndexes {
  if (getCurrentLocaleIndexes == null) {
    return getDefaultLocaleIndexes();
  }
  return getCurrentLocaleIndexes();
}

/** @testexport */
export function _hasEmojiLocalizer(): boolean {
  return getCurrentLocaleIndexes != null;
}

/** @testexport */
export function _resetEmojiLocalizer(): void {
  getCurrentLocaleIndexes = null;
}
