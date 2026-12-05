// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { Emoji } from '@signalapp/emoji';

/**
 * A small set of emoji for tests and stories that need any emoji, or a few
 * different ones (e.g. reactions). Where the emoji matches other text (like a
 * label), keep using that emoji.
 */
export const FakeEmoji = {
  // Have skin tones
  THUMBS_UP: Emoji.assertParent('👍'),
  THUMBS_DOWN: Emoji.assertParent('👎'),
  WAVE: Emoji.assertParent('👋'),

  HEART: Emoji.assertVariant('❤️'),
  JOY: Emoji.assertVariant('😂'),
  OPEN_MOUTH: Emoji.assertVariant('😮'),
  CRY: Emoji.assertVariant('😢'),
  RAGE: Emoji.assertVariant('😡'),
} as const;
