// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { Emoji } from '../Emoji.std.ts';

const EMOJI_COMPLETION_REGEX = /(?<!^)[\s,_-]+/gi;

/** For displaying in the ui */
export function _toEmojiCompletionLabel(
  shortName: Emoji.ShortName
): Emoji.CompletionLabel {
  return shortName
    .normalize()
    .replaceAll(EMOJI_COMPLETION_REGEX, '_')
    .toLowerCase() as Emoji.CompletionLabel;
}

/** For matching in search utils */
export function _toEmojiCompletionQuery(
  shortName: Emoji.ShortName
): Emoji.CompletionQuery {
  return shortName
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .replaceAll(EMOJI_COMPLETION_REGEX, ' ')
    .toLowerCase() as Emoji.CompletionQuery;
}

/** For matching in search utils, with diacritics kept */
export function _toEmojiCompletionQueryWithDiacritics(
  shortName: Emoji.ShortName
): string {
  return shortName
    .normalize()
    .replaceAll(EMOJI_COMPLETION_REGEX, ' ')
    .toLowerCase();
}
