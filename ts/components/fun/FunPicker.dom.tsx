// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode, JSX } from 'react';
import { memo, useCallback, useEffect, useEffectEvent, useRef } from 'react';
import { tinykeys } from 'tinykeys';
import { FunPickerTabKey } from './constants.dom.tsx';
import {
  FunPopover,
  type FunPopoverPlacement,
} from './base/FunPopover.dom.tsx';
import {
  FunPickerTab,
  FunTabList,
  FunTabPanel,
  FunTabs,
} from './base/FunTabs.dom.tsx';
import type { FunEmojiSelection } from './panels/FunPanelEmojis.dom.tsx';
import { FunPanelEmojis } from './panels/FunPanelEmojis.dom.tsx';
import type { FunGifSelection } from './panels/FunPanelGifs.dom.tsx';
import { FunPanelGifs } from './panels/FunPanelGifs.dom.tsx';
import type { FunStickerSelection } from './panels/FunPanelStickers.dom.tsx';
import { FunPanelStickers } from './panels/FunPanelStickers.dom.tsx';
import { useFunContext } from './FunProvider.dom.tsx';
import type { ThemeType } from '../../types/Util.std.ts';
import { FunErrorBoundary } from './base/FunErrorBoundary.dom.tsx';

/**
 * FunPicker
 */

export type FunPickerProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectEmoji: (emojiSelection: FunEmojiSelection) => void;
  onSelectSticker: (stickerSelection: FunStickerSelection) => void;
  onSelectGif: (gifSelection: FunGifSelection) => void;
  onAddStickerPack: (() => void) | null;
  onMarkStickerAsFavorite: (
    stickerSelection: FunStickerSelection,
    markAsFavorite: boolean
  ) => void;
  placement?: FunPopoverPlacement;
  theme?: ThemeType;
  children: ReactNode;
}>;

export const FunPicker = memo(function FunPicker(
  props: FunPickerProps
): JSX.Element {
  const { open, onOpenChange } = props;
  const fun = useFunContext();
  const { i18n, onChangeTab } = fun;

  // Where focus was when a shortcut opened the picker, to return to on close
  const shortcutReturnFocusRef = useRef<HTMLElement | null>(null);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (nextOpen) {
        shortcutReturnFocusRef.current = null;
      }
      onOpenChange(nextOpen);
    },
    [onOpenChange]
  );

  const handleClose = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);

  const handleCloseAutoFocus = useCallback((event: Event) => {
    const element = shortcutReturnFocusRef.current;
    shortcutReturnFocusRef.current = null;
    if (element == null || !element.isConnected) {
      // Radix focuses the trigger
      return;
    }
    event.preventDefault();
    element.focus();
  }, []);

  const onShortcut = useEffectEvent(
    (event: KeyboardEvent, tab: FunPickerTabKey) => {
      event.preventDefault();
      event.stopPropagation();
      if (!open) {
        const { activeElement } = document;
        if (
          activeElement instanceof HTMLElement &&
          activeElement !== document.body
        ) {
          shortcutReturnFocusRef.current = activeElement;
        } else {
          shortcutReturnFocusRef.current = null;
        }
      }
      onChangeTab(tab);
      onOpenChange(true);
    }
  );

  useEffect(() => {
    return tinykeys(
      window,
      {
        '$mod+Shift+J': event => {
          onShortcut(event, FunPickerTabKey.EmojisTab);
        },
        '$mod+Shift+O': event => {
          onShortcut(event, FunPickerTabKey.StickersTab);
        },
        '$mod+Shift+G': event => {
          onShortcut(event, FunPickerTabKey.GifsTab);
        },
      },
      {
        // Override default ignore so shortcuts work while textboxes are focused
        ignore: () => false,
      }
    );
  }, []);

  return (
    <FunPopover
      open={open}
      onOpenChange={handleOpenChange}
      onCloseAutoFocus={handleCloseAutoFocus}
      trigger={props.children}
      placement={props.placement}
      theme={props.theme}
    >
      <FunTabs value={fun.tab} onChange={fun.onChangeTab}>
        <FunTabList>
          <FunPickerTab id={FunPickerTabKey.EmojisTab}>
            {i18n('icu:FunPicker__Tab--Emojis')}
          </FunPickerTab>
          <FunPickerTab id={FunPickerTabKey.StickersTab}>
            {i18n('icu:FunPicker__Tab--Stickers')}
          </FunPickerTab>
          <FunPickerTab id={FunPickerTabKey.GifsTab}>
            {i18n('icu:FunPicker__Tab--Gifs')}
          </FunPickerTab>
        </FunTabList>
        <FunTabPanel id={FunPickerTabKey.EmojisTab}>
          <FunErrorBoundary>
            <FunPanelEmojis
              onSelectEmoji={props.onSelectEmoji}
              onClose={handleClose}
              showCustomizePreferredReactionsButton={false}
              closeOnSelect={false}
            />
          </FunErrorBoundary>
        </FunTabPanel>
        <FunTabPanel id={FunPickerTabKey.StickersTab}>
          <FunErrorBoundary>
            <FunPanelStickers
              showTimeStickers={false}
              onSelectSticker={props.onSelectSticker}
              onAddStickerPack={props.onAddStickerPack}
              onMarkStickerAsFavorite={props.onMarkStickerAsFavorite}
              onClose={handleClose}
            />
          </FunErrorBoundary>
        </FunTabPanel>
        <FunTabPanel id={FunPickerTabKey.GifsTab}>
          <FunErrorBoundary>
            <FunPanelGifs
              onSelectGif={props.onSelectGif}
              onClose={handleClose}
            />
          </FunErrorBoundary>
        </FunTabPanel>
      </FunTabs>
    </FunPopover>
  );
});
