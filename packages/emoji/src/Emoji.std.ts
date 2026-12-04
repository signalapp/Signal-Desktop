// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import getEmojiRegex from 'emoji-regex-xs';
import { assert } from './_internal/assert.std.ts';
import {
  _toEmojiCompletionLabel,
  _toEmojiCompletionQuery,
} from './_internal/completion.std.ts';
import {
  EMOJI_DATA,
  getParentInfo,
  isParentInData,
} from './_internal/emojiData.std.ts';
import {
  getDefaultLocaleIndexes,
  getLocaleIndexes,
  setLocaleData,
} from './_internal/emojiLocale.std.ts';
import { lazy } from './_internal/lazy.std.ts';

function getShortName(parent: Emoji.Parent): Emoji.ShortName {
  return (
    getLocaleIndexes().parentToShortName.get(parent) ??
    getParentInfo(parent).shortName
  );
}

/**
 * API
 * ----------------------------------------------------------------------------
 */

export type Emoji = string & { Emoji: never };

export namespace Emoji {
  export type Parent = Emoji & { EmojiParent: never };
  export type Variant = Emoji & { EmojiVariant: never };
  export type SkinToneVariant = Variant & { EmojiSkinToneVariant: never };

  export type ShortName = string & { EmojiShortName: never };
  export type CompletionLabel = string & { EmojiCompletionLabel: never };
  export type CompletionQuery = string & { EmojiCompletionQuery: never };

  export enum SkinTone {
    None = '',
    Type1 = '1F3FB',
    Type2 = '1F3FC',
    Type3 = '1F3FD',
    Type4 = '1F3FE',
    Type5 = '1F3FF',
  }

  export enum Category {
    SMILIES_AND_PEOPLE = 'SMILIES_AND_PEOPLE',
    ANIMALS_AND_NATURE = 'ANIMALS_AND_NATURE',
    FOOD_AND_DRINK = 'FOOD_AND_DRINK',
    TRAVEL_AND_PLACES = 'TRAVEL_AND_PLACES',
    ACTIVITIES = 'ACTIVITIES',
    OBJECTS = 'OBJECTS',
    SYMBOLS = 'SYMBOLS',
    FLAGS = 'FLAGS',
  }

  export function getDebugLabel(input: string): string {
    return Array.from(input.slice(0, 12), char => {
      const num = char.codePointAt(0) ?? 0;
      const hex = num.toString(16).toUpperCase().padStart(4, '0');
      return `U+${hex}`;
    }).join(' ');
  }

  export function getDisplayLabel(emoji: Emoji): ShortName {
    return getShortName(getParent(emoji));
  }

  export function getCompletionLabel(emoji: Emoji): CompletionLabel {
    return _toEmojiCompletionLabel(getDisplayLabel(emoji));
  }

  export function isEmoji(input: string): input is Emoji {
    return isParent(input) || isSkinToneVariant(input);
  }

  export function isParent(emoji: string): emoji is Parent {
    return isParentInData(emoji);
  }

  export function isSkinToneVariant(emoji: string): emoji is SkinToneVariant {
    return Object.hasOwn(EMOJI_DATA.parents, emoji);
  }

  export function matchShortName(shortName: string): Parent | null {
    const query = _toEmojiCompletionQuery(shortName as ShortName);
    return (
      getLocaleIndexes().completionToParent.get(query) ??
      getDefaultLocaleIndexes().completionToParent.get(query) ??
      null
    );
  }

  export function getCategoryParents(
    category: Category
  ): ReadonlyArray<Parent> {
    return EMOJI_DATA.categories[category];
  }

  export function getParent(emoji: Emoji): Parent {
    if (isSkinToneVariant(emoji)) {
      return assert(EMOJI_DATA.parents[emoji], `Missing parent for "${emoji}"`);
    }
    assert(isParent(emoji), `Expected "${emoji}" to be a parent`);
    return emoji;
  }

  export function hasSkinToneVariants(emoji: Parent): boolean {
    return getParentInfo(emoji).skinTones != null;
  }

  export function getDefaultVariant(parent: Parent): Variant {
    return getVariant(parent, SkinTone.None);
  }

  export function getVariant(parent: Parent, skinTone: SkinTone): Variant {
    if (skinTone === SkinTone.None) {
      return parent as Emoji as Variant;
    }
    const { skinTones } = getParentInfo(parent);
    if (skinTones == null) {
      return parent as Emoji as Variant;
    }
    return assert(skinTones[skinTone]);
  }

  export function unsafeCastMaybeInvalidStringToVariant<T extends string>(
    emoji: T extends Emoji ? never : T
  ): Variant {
    return emoji as string as Variant;
  }

  export function ignorePreferredSkinTone(emoji: Emoji): Variant {
    return emoji as Variant;
  }

  /**
   * Returns `input` typed as a {@link Parent}, or throws if it isn't one.
   * For emoji literals in app code, e.g. `Emoji.assertParent('👍')`.
   */
  export function assertParent(input: string): Parent {
    assert(
      isParent(input),
      `Expected a parent emoji, got "${getDebugLabel(input)}"`
    );
    return input;
  }

  /**
   * Returns `input` typed as a {@link Variant}, or throws if it isn't an
   * emoji. For emoji literals in app code, e.g. `Emoji.assertVariant('🐝')`.
   */
  export function assertVariant(input: string): Variant {
    assert(isEmoji(input), `Expected an emoji, got "${getDebugLabel(input)}"`);
    return input as Variant;
  }

  export const CATEGORY_ORDER: ReadonlyArray<Category> = [
    Category.SMILIES_AND_PEOPLE,
    Category.ANIMALS_AND_NATURE,
    Category.FOOD_AND_DRINK,
    Category.TRAVEL_AND_PLACES,
    Category.ACTIVITIES,
    Category.OBJECTS,
    Category.SYMBOLS,
    Category.FLAGS,
  ];

  export const SKIN_TONE_ORDER: ReadonlyArray<SkinTone> = [
    SkinTone.None,
    SkinTone.Type1,
    SkinTone.Type2,
    SkinTone.Type3,
    SkinTone.Type4,
    SkinTone.Type5,
  ];

  export function* iterateAllVariants(): Generator<Variant, void, void> {
    for (const category of Object.values(EMOJI_DATA.categories)) {
      for (const parent of category) {
        yield getDefaultVariant(parent);
        const info = getParentInfo(parent);
        if (info.skinTones != null) {
          for (const skinTone of SKIN_TONE_ORDER) {
            if (skinTone === SkinTone.None) {
              continue;
            }
            yield info.skinTones[skinTone];
          }
        }
      }
    }
  }

  /** @internal */
  function isEmptyString(input: string): boolean {
    return input === '' || input.trim() === '';
  }

  /**
   * Emoji.replaceEmojiWithSpaces()
   * ------------------------------
   */

  const SPACES_CACHE: Record<number, string> = {};
  const MAX_EMOJI_UTF16_LENGTH = 15;

  for (let i = 0; i < MAX_EMOJI_UTF16_LENGTH; i += 1) {
    SPACES_CACHE[i] = ' '.repeat(i);
  }

  export function replaceEmojiWithSpaces(input: string): string {
    if (isEmptyString(input)) {
      return input; // fast path
    }
    const emojiRegex = getEmojiRegex();
    return input.replaceAll(emojiRegex, match => {
      const length = match.length;
      return SPACES_CACHE[length] ?? ' '.repeat(length);
    });
  }

  export function replaceEmojiWithOneSpace(input: string): string {
    if (isEmptyString(input)) {
      return input; // fast path
    }
    const emojiRegex = getEmojiRegex();
    return input.replaceAll(emojiRegex, ' ');
  }

  /**
   * Emoji.stripEmojiFromText()
   * --------------------------
   */

  export function stripEmojiFromText(input: string): string {
    if (isEmptyString(input)) {
      return input; // fast path
    }
    const emojiRegex = getEmojiRegex();
    return input.replaceAll(emojiRegex, '');
  }

  /**
   * Emoji.matchIgnoringSelectors()
   * ------------------------------
   */

  const PRESENTATION_SELECTORS_REGEX = /[\uFE0E\uFE0F]/g;

  function stripPresentationSelectors(input: string): string {
    return input.replaceAll(PRESENTATION_SELECTORS_REGEX, '');
  }

  const EMOJI_BY_STRIPPED_KEY = lazy(() => {
    const emojiByStrippedKey = new Map<string, Emoji>();
    for (const key of Object.keys(EMOJI_DATA.emojis)) {
      emojiByStrippedKey.set(stripPresentationSelectors(key), key as Emoji);
    }
    for (const key of Object.keys(EMOJI_DATA.parents)) {
      emojiByStrippedKey.set(stripPresentationSelectors(key), key as Emoji);
    }
    return emojiByStrippedKey;
  });

  /**
   * Returns the known emoji that `input` matches when U+FE0E/U+FE0F are
   * ignored (e.g. "\u2764" -> "\u2764\uFE0F"), or null if there is none.
   */
  export function matchIgnoringSelectors(input: string): Emoji | null {
    if (isEmoji(input)) {
      return input;
    }
    const strippedInput = stripPresentationSelectors(input);
    const match = EMOJI_BY_STRIPPED_KEY().get(strippedInput);
    return match ?? null;
  }

  /**
   * Emoji.getMatches()
   * ------------------
   */

  export type Match = Readonly<{
    emoji: Variant;
    offset: number;
  }>;

  const MAX_EMOJI_TO_MATCH = 5000;

  export function* getMatches(input: string): Generator<Match, void, void> {
    if (isEmptyString(input)) {
      return; // fast path
    }

    const emojiRegex = getEmojiRegex();
    let count = 0;
    for (const match of input.matchAll(emojiRegex)) {
      const emoji = match[0];
      if (isEmoji(emoji)) {
        yield {
          emoji: ignorePreferredSkinTone(emoji),
          offset: match.index,
        };
      }
      count += 1;
      if (count >= MAX_EMOJI_TO_MATCH) {
        break;
      }
    }
  }

  /**
   * Emoji.getSegments()
   * -------------------
   */

  export type TextSegment = Readonly<{
    kind: 'text';
    value: string;
    offset: number;
  }>;

  export type EmojiSegment = Readonly<{
    kind: 'emoji';
    value: Variant;
    offset: number;
  }>;

  export type Segment = TextSegment | EmojiSegment;

  export function* getSegments(input: string): Generator<Segment, void, void> {
    if (isEmptyString(input)) {
      yield { kind: 'text', value: input, offset: 0 }; // fast path
      return;
    }

    let cursor = 0;

    // Allow this call to be spied on
    // oxlint-disable-next-line typescript/no-unnecessary-qualifier
    for (const match of Emoji.getMatches(input)) {
      const { offset, emoji } = match;

      if (offset > cursor) {
        const value = input.slice(cursor, offset);
        yield { kind: 'text', value, offset: cursor };
      }

      yield { kind: 'emoji', value: emoji, offset };
      cursor = offset + emoji.length;
    }

    if (cursor < input.length) {
      yield { kind: 'text', value: input.slice(cursor), offset: cursor };
    }
  }

  /**
   * getEmojiOnlyCount()
   * -------------------
   */

  type GetEmojiOnlyCountOptions = Readonly<{
    limit: number;
    ignoreWhitespace: boolean;
  }>;

  const NON_WHITESPACE_REGEX = /\S/;

  function isWhitespaceOnly(input: string): boolean {
    return !NON_WHITESPACE_REGEX.test(input);
  }

  /**
   * Count the number of emoji in some text, returns 0 if there is non-emoji
   * text, or there is too many emoji
   * @internal
   */
  function getEmojiOnlyCount(
    input: string,
    options: GetEmojiOnlyCountOptions
  ): number {
    if (isEmptyString(input)) {
      return 0; // fast path
    }

    let count = 0;

    // Allow this call to be spied on
    // oxlint-disable-next-line typescript/no-unnecessary-qualifier
    for (const segment of Emoji.getSegments(input)) {
      if (segment.kind === 'text') {
        if (options.ignoreWhitespace && isWhitespaceOnly(segment.value)) {
          continue;
        }
        return 0; // found other text
      }
      if (segment.kind === 'emoji') {
        count += 1;
      }
      if (count > options.limit) {
        return 0; // too many
      }
    }

    return count;
  }

  /**
   * Emoji.isLoneEmoji()
   * -------------------
   */

  export function isLoneEmoji(input: string): boolean {
    const count = getEmojiOnlyCount(input, {
      limit: 1,
      ignoreWhitespace: false,
    });
    return count === 1;
  }

  /**
   * Emoji.getJumboEmojiCount()
   * --------------------------
   */

  export type JumboEmojiCount = null | 1 | 2 | 3 | 4 | 5;

  export const MAX_JUMBO_EMOJI_COUNT = 5 satisfies JumboEmojiCount;

  export function getJumboEmojiCount(input: string): JumboEmojiCount {
    const count = getEmojiOnlyCount(input, {
      limit: MAX_JUMBO_EMOJI_COUNT,
      ignoreWhitespace: true,
    });
    if (count === 0) {
      return null;
    }
    assert(count <= MAX_JUMBO_EMOJI_COUNT);
    return count as JumboEmojiCount;
  }

  /**
   * Localization
   */

  export type EmojiLocaleItem = Readonly<{
    emoji: string;
    tags: ReadonlyArray<string>;
    rank: number;
  }>;

  export type EmojiLocaleData = ReadonlyArray<EmojiLocaleItem>;

  export function setupLocale(localeData: EmojiLocaleData): void {
    setLocaleData(localeData);
  }
}
