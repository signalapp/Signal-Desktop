// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { TestAxoProvider } from '@signalapp/axo/AxoProvider';
import { assert } from 'chai';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { FunProvider } from '../../components/fun/FunProvider.dom.tsx';
import { shouldNeverBeCalled } from '../../util/shouldNeverBeCalled.std.ts';
import { PollCreateModal } from '../../components/PollCreateModal.dom.tsx';

describe('<PollCreateModal>', () => {
  it('keeps two option fields when clearing the second option first', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const fields = () =>
      document.querySelectorAll<HTMLTextAreaElement>('fieldset textarea');

    try {
      flushSync(() => {
        root.render(
          <TestAxoProvider>
            <FunProvider
              i18n={window.SignalContext.i18n}
              recentEmojis={[]}
              recentStickers={[]}
              recentGifs={[]}
              emojiSkinToneDefault={null}
              favoriteStickers={[]}
              isFavoriteStickersEnabled={false}
              isStickerReplySendEnabled={false}
              installedStickerPacks={[]}
              showStickerPickerHint={false}
              onEmojiSkinToneDefaultChange={shouldNeverBeCalled}
              onOpenCustomizePreferredReactionsModal={shouldNeverBeCalled}
              onSelectEmoji={shouldNeverBeCalled}
              onClearStickerPickerHint={shouldNeverBeCalled}
              onSelectSticker={shouldNeverBeCalled}
              onMarkStickerAsFavorite={shouldNeverBeCalled}
              showToast={shouldNeverBeCalled}
              fetchGiphyTrending={shouldNeverBeCalled}
              fetchGiphySearch={shouldNeverBeCalled}
              fetchGiphyFile={shouldNeverBeCalled}
              onRemoveRecentGif={shouldNeverBeCalled}
              onSelectGif={shouldNeverBeCalled}
            >
              <PollCreateModal
                i18n={window.SignalContext.i18n}
                onClose={() => undefined}
                onSendPoll={() => assert.fail('Unexpected send')}
              />
            </FunProvider>
          </TestAxoProvider>
        );
      });

      assert.lengthOf(fields(), 2);
      const second = fields().item(1);
      const setValue = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        'value'
      )?.set;
      assert.isOk(setValue);
      setValue.call(second, 'B');
      second.dispatchEvent(new Event('input', { bubbles: true }));
      assert.lengthOf(fields(), 3);

      setValue.call(second, '');
      second.dispatchEvent(new Event('input', { bubbles: true }));
      assert.lengthOf(fields(), 2);
    } finally {
      root.unmount();
      container.remove();
    }
  });
});
