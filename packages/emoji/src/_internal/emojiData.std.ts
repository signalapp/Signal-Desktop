// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import LOOSE_EMOJI_DATA from '../emoji-data.json' with { type: 'json' };
import type { Emoji } from '../Emoji.std.ts';
import { assert } from './assert.std.ts';
import { lazy } from './lazy.std.ts';

type ParentInfo = Readonly<{
  shortName: Emoji.ShortName;
  shortNameAlts?: ReadonlyArray<Emoji.ShortName>;
  emoticon?: string;
  emoticonAlts?: ReadonlyArray<string>;
  skinTones?: Readonly<Record<Emoji.SkinTone, Emoji.SkinToneVariant>>;
}>;

type EmojiData = Readonly<{
  categories: Record<Emoji.Category, Array<Emoji.Parent>>;
  emojis: Readonly<Record<Emoji.Parent, ParentInfo>>;
  parents: Readonly<Record<Emoji.SkinToneVariant, Emoji.Parent>>;
}>;

export const EMOJI_DATA: EmojiData = {
  // TypeScript only complains about this one for some reason
  categories: LOOSE_EMOJI_DATA.categories as EmojiData['categories'],
  emojis: LOOSE_EMOJI_DATA.emojis,
  parents: LOOSE_EMOJI_DATA.parents,
};

export function isParentInData(emoji: string): emoji is Emoji.Parent {
  return Object.hasOwn(EMOJI_DATA.emojis, emoji);
}

export function getParentInfo(parent: Emoji.Parent): ParentInfo {
  return assert(EMOJI_DATA.emojis[parent], `Missing "${parent}"`);
}

export const ALL_PARENTS_WITH_DEFAULT_RANK = lazy(() => {
  const parents = new Map<Emoji.Parent, number>();
  for (const category of Object.values(EMOJI_DATA.categories)) {
    for (const parent of category) {
      parents.set(parent, parents.size + 1);
    }
  }
  return parents;
});
