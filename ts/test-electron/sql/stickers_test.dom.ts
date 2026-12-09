// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { Emoji } from '../../axo/emoji.std.ts';

import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { STICKER_PACK_DEFAULTS } from '../../sql/Interface.std.ts';

const PACK_ID = 'a'.repeat(32);

describe('sql/stickers', () => {
  afterEach(async () => {
    await DataWriter.deleteStickerPack(PACK_ID);
  });

  it('reads a numeric-looking emoji as a string', async () => {
    await DataWriter.createOrUpdateStickerPack({
      ...STICKER_PACK_DEFAULTS,
      id: PACK_ID,
      key: 'b'.repeat(64),
    });
    await DataWriter.createOrUpdateSticker({
      id: 1,
      packId: PACK_ID,
      emoji: Emoji.unsafeCastMaybeInvalidStringToVariant('1'),
      isCoverOnly: false,
      path: 'sticker/path',
      width: 10,
      height: 10,
      version: 2,
    });

    const sticker = await DataReader.getSticker({
      packId: PACK_ID,
      stickerId: 1,
    });

    assert.strictEqual(sticker?.emoji, '1');
  });
});
