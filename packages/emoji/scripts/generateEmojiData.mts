// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// Keep this data in sync with:
// https://raw.githubusercontent.com/greyson-signal/emoji-data/457ad4f7a09699ec940b149c8f4e76382bb0aadf/emoji.json
import SRC_EMOJIS from '../data/emoji-datasource.json' with { type: 'json' };
import getEmojiRegex from 'emoji-regex-xs';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';
import { assert } from './assert.mts';

const PRETTY = process.argv.includes('--pretty');

const gzipAsync = promisify(gzip);
const EMOJI_REGEX = getEmojiRegex();

const PACKAGE_DIR = join(import.meta.dirname, '..');
const EMOJI_DATA_PATH = join(PACKAGE_DIR, 'src', 'emoji-data.json');

type Emoji = string & { Emoji: never };

type Category =
  | 'SMILIES_AND_PEOPLE'
  | 'ANIMALS_AND_NATURE'
  | 'FOOD_AND_DRINK'
  | 'TRAVEL_AND_PLACES'
  | 'ACTIVITIES'
  | 'OBJECTS'
  | 'SYMBOLS'
  | 'FLAGS';

type SkinTone = '1F3FB' | '1F3FC' | '1F3FD' | '1F3FE' | '1F3FF';

type SkinTones = Record<SkinTone, Emoji>;

type EmojiInfo = {
  shortName: string;
  shortNameAlts?: Array<string>;
  emoticon?: string;
  emoticonAlts?: Array<string>;
  skinTones?: SkinTones;
};

type Categories = Record<Category, Array<Emoji>>;
type Emojis = Record<Emoji, EmojiInfo>;
type Parents = Record<Emoji, Emoji>;

type EmojiData = { categories: Categories; emojis: Emojis; parents: Parents };

const CATEGORY_NAME_MAP = {
  'Smileys & Emotion': 'SMILIES_AND_PEOPLE', // merged
  'People & Body': 'SMILIES_AND_PEOPLE', // merged
  Component: null, // dropped
  'Animals & Nature': 'ANIMALS_AND_NATURE',
  'Food & Drink': 'FOOD_AND_DRINK',
  'Travel & Places': 'TRAVEL_AND_PLACES',
  Activities: 'ACTIVITIES',
  Objects: 'OBJECTS',
  Symbols: 'SYMBOLS',
  Flags: 'FLAGS',
} satisfies Record<string, Category | null>;

const SKIN_TONES: { [K in SkinTone]: K } = {
  '1F3FB': '1F3FB',
  '1F3FC': '1F3FC',
  '1F3FD': '1F3FD',
  '1F3FE': '1F3FE',
  '1F3FF': '1F3FF',
};

const KNOWN_MISSING_APPLE_IMG = new Set([
  'FEMALE SIGN',
  'MALE SIGN',
  'MEDICAL SYMBOL',
]);

const DEPRECATED_EMOJI = new Set([
  /**
   * 2022 - Family Emoji Redesign: Gender Inclusive Variants
   * https://www.unicode.org/L2/L2023/23029-family-emoji.pdf
   * https://www.unicode.org/L2/L2022/22276-family-emoji-guidelines.pdf
   */
  'FAMILY: MAN, BOY, BOY',
  'FAMILY: MAN, BOY',
  'FAMILY: MAN, GIRL, BOY',
  'FAMILY: MAN, GIRL, GIRL',
  'FAMILY: MAN, GIRL',
  'FAMILY: MAN, MAN, BOY',
  'FAMILY: MAN, MAN, BOY, BOY',
  'FAMILY: MAN, MAN, GIRL',
  'FAMILY: MAN, MAN, GIRL, BOY',
  'FAMILY: MAN, MAN, GIRL, GIRL',
  'FAMILY: MAN, WOMAN, BOY',
  'FAMILY: MAN, WOMAN, BOY, BOY',
  'FAMILY: MAN, WOMAN, GIRL',
  'FAMILY: MAN, WOMAN, GIRL, BOY',
  'FAMILY: MAN, WOMAN, GIRL, GIRL',
  'FAMILY: WOMAN, BOY, BOY',
  'FAMILY: WOMAN, BOY',
  'FAMILY: WOMAN, GIRL, BOY',
  'FAMILY: WOMAN, GIRL, GIRL',
  'FAMILY: WOMAN, GIRL',
  'FAMILY: WOMAN, WOMAN, BOY',
  'FAMILY: WOMAN, WOMAN, BOY, BOY',
  'FAMILY: WOMAN, WOMAN, GIRL',
  'FAMILY: WOMAN, WOMAN, GIRL, BOY',
  'FAMILY: WOMAN, WOMAN, GIRL, GIRL',
]);

function isEmoji(input: string): input is Emoji {
  const match = input.match(EMOJI_REGEX);
  return match != null && match[0] === input;
}

function isCategoryName(
  input: string
): input is keyof typeof CATEGORY_NAME_MAP {
  return Object.hasOwn(CATEGORY_NAME_MAP, input);
}

function isDeprecated(emoji: Emoji): boolean {
  return DEPRECATED_EMOJI.has(emoji);
}

function encodeUnified(unified: string): string {
  return unified
    .split('-')
    .map(char => String.fromCodePoint(Number.parseInt(char, 16)))
    .join('');
}

function hasAllSkinTones(
  skinTones: Partial<SkinTones>
): skinTones is SkinTones {
  return Object.values(SKIN_TONES).every(skinTone => {
    return Object.hasOwn(skinTones, skinTone) && skinTones[skinTone] != null;
  });
}

const SRC_EMOJIS_SORTED = SRC_EMOJIS.toSorted((a, b) => {
  return a.sort_order - b.sort_order;
});

const categories: Categories = {
  SMILIES_AND_PEOPLE: [],
  ANIMALS_AND_NATURE: [],
  FOOD_AND_DRINK: [],
  TRAVEL_AND_PLACES: [],
  ACTIVITIES: [],
  OBJECTS: [],
  SYMBOLS: [],
  FLAGS: [],
};
const emojis: Emojis = {};
const parents: Parents = {};

for (const emojiSrc of SRC_EMOJIS_SORTED) {
  const emojiName = emojiSrc.name;

  const categoryName = emojiSrc.category;
  assert(isCategoryName(categoryName), `Unexpected category: ${categoryName}`);

  const category = CATEGORY_NAME_MAP[categoryName];
  if (category == null) {
    continue; // drop components
  }

  assert(
    emojiSrc.has_img_apple === !KNOWN_MISSING_APPLE_IMG.has(emojiName),
    'Unexpected mismatch between has_img_apple and KNOWN_MISSING_APPLE_IMG'
  );
  if (!emojiSrc.has_img_apple) {
    continue;
  }

  const emoji = encodeUnified(emojiSrc.unified);
  assert(isEmoji(emoji), 'Unexpected invalid emoji');

  if (isDeprecated(emoji)) {
    continue; // drop deprecated emoji
  }

  const info: EmojiInfo = {
    shortName: emojiSrc.short_name,
  };

  const shortNameAlts = new Set(emojiSrc.short_names);
  shortNameAlts.delete(emojiSrc.short_name);
  if (shortNameAlts.size !== 0) {
    info.shortNameAlts = Array.from(shortNameAlts);
  }

  if (emojiSrc.text != null) {
    info.emoticon = emojiSrc.text;
  }

  const emoticonAlts = new Set(emojiSrc.texts);
  if (emojiSrc.text != null) {
    emoticonAlts.delete(emojiSrc.text);
  }
  if (emoticonAlts.size !== 0) {
    info.emoticonAlts = Array.from(emoticonAlts);
  }

  if (emojiSrc.skin_variations != null) {
    const skinTones: Partial<Record<SkinTone, Emoji>> = {};

    for (const skinTone of Object.values(SKIN_TONES)) {
      const match =
        emojiSrc.skin_variations[skinTone] ??
        emojiSrc.skin_variations[`${skinTone}-${skinTone}`];

      if (match == null) {
        continue;
      }

      const variant = encodeUnified(match.unified);

      assert(match.has_img_apple, 'Unexpected missing apple image');
      assert(isEmoji(variant), 'Unexpected invalid variant');
      assert(!isDeprecated(variant), 'Unexpected deprecated variant');

      skinTones[skinTone] = variant;
    }

    assert(hasAllSkinTones(skinTones), 'Expected to have all skin tones');
    info.skinTones = skinTones;

    for (const match of Object.values(emojiSrc.skin_variations)) {
      const variant = encodeUnified(match.unified);
      assert(match.has_img_apple, 'Unexpected missing apple image');
      assert(isEmoji(variant), 'Unexpected invalid variant');
      assert(!isDeprecated(variant), 'Unexpected deprecated variant');
      parents[variant] = emoji;
    }
  }

  categories[category] ??= [];
  categories[category].push(emoji);

  emojis[emoji] = info;
}

const emojiData: EmojiData = {
  categories,
  emojis,
  parents,
};

const bytesFormat = new Intl.NumberFormat('en', {
  style: 'unit',
  unit: 'byte',
  unitDisplay: 'narrow',
});

async function logGzipSize(name: string, json: unknown): Promise<void> {
  const src = `${JSON.stringify(json)}\n`;
  const srcBytes = bytesFormat.format(Buffer.byteLength(src, 'utf8'));
  const gzipped = await gzipAsync(`${JSON.stringify(json)}\n`);
  const gzipBytes = bytesFormat.format(gzipped.length);
  console.log(`${name}: ${srcBytes} (${gzipBytes} gzip)`);
}

await logGzipSize('before', SRC_EMOJIS);
await logGzipSize('after', emojiData);

const json = PRETTY
  ? JSON.stringify(emojiData, null, 2)
  : JSON.stringify(emojiData);
await writeFile(EMOJI_DATA_PATH, `${json}\n`);
