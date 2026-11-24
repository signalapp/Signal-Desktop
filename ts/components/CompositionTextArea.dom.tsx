// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef, useCallback, useState, type UIEvent, type JSX } from 'react';
import type { LocalizerType } from '../types/I18N.std.ts';
import type { InputApi } from './CompositionInput.dom.tsx';
import { CompositionInput } from './CompositionInput.dom.tsx';
import type {
  DraftBodyRanges,
  HydratedBodyRangesType,
} from '../types/BodyRange.std.ts';
import type { ThemeType } from '../types/Util.std.ts';
import type { PreferredBadgeSelectorType } from '../state/selectors/badges.preload.ts';
import * as grapheme from '../util/grapheme.std.ts';
import { FunEmojiPicker } from './fun/FunEmojiPicker.dom.tsx';
import type { FunEmojiSelection } from './fun/panels/FunPanelEmojis.dom.tsx';
import { FunEmojiPickerButton } from './fun/FunButton.dom.tsx';
import type { Emoji } from '../axo/emoji.std.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';

export type CompositionTextAreaProps = {
  bodyRanges: HydratedBodyRangesType | null;
  conversationId?: string | null;
  sortedGroupMembers?: ReadonlyArray<ConversationType> | null;
  i18n: LocalizerType;
  isActive: boolean;
  isFormattingEnabled: boolean;
  maxLength?: number;
  placeholder?: string;
  whenToShowRemainingCount?: number;
  onScroll?: (ev: UIEvent<HTMLElement>) => void;
  onSelectEmoji: (emojiSelection: FunEmojiSelection) => void;
  onChange: (
    messageText: string,
    draftBodyRanges: HydratedBodyRangesType,
    caretLocation?: number
  ) => void;
  emojiSkinToneDefault: Emoji.SkinTone;
  onEmojiSkinToneDefaultChange: (emojiSkinToneDefault: Emoji.SkinTone) => void;
  onSubmit: (
    message: string,
    draftBodyRanges: DraftBodyRanges,
    timestamp: number
  ) => void;
  onTextTooLong: () => void;
  ourConversationId: string | undefined;
  platform: string;
  getPreferredBadge: PreferredBadgeSelectorType;
  draftText: string;
  theme: ThemeType;
  convertDraftBodyRangesIntoHydrated: (
    bodyRanges: DraftBodyRanges | undefined
  ) => HydratedBodyRangesType | undefined;
};

/**
 * Essentially an HTML textarea but with support for emoji picker and
 * at-mentions autocomplete.
 *
 * Meant for modals that need to collect a message or caption. It is
 * basically a rectangle input with an emoji selector floating at the top-right
 */
export function CompositionTextArea({
  bodyRanges,
  conversationId,
  sortedGroupMembers,
  draftText,
  getPreferredBadge,
  i18n,
  isActive,
  isFormattingEnabled,
  maxLength,
  onChange,
  onSelectEmoji,
  onScroll,
  onSubmit,
  onTextTooLong,
  ourConversationId,
  placeholder,
  platform,
  emojiSkinToneDefault,
  theme,
  whenToShowRemainingCount = Infinity,
  convertDraftBodyRangesIntoHydrated,
}: CompositionTextAreaProps): JSX.Element {
  const inputApiRef = useRef<InputApi | null>(null);
  const [characterCount, setCharacterCount] = useState(
    grapheme.count(draftText)
  );

  const handleSelectEmoji = useCallback(
    (emojiSelection: FunEmojiSelection) => {
      if (inputApiRef.current) {
        inputApiRef.current.insertEmoji(emojiSelection);
        onSelectEmoji(emojiSelection);
      }
    },
    [onSelectEmoji]
  );

  const focusTextEditInput = useCallback(() => {
    if (inputApiRef.current) {
      inputApiRef.current.focus();
    }
  }, [inputApiRef]);

  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  const handleEmojiPickerOpenChange = useCallback(
    (open: boolean) => {
      setEmojiPickerOpen(open);
      if (!open) {
        focusTextEditInput();
      }
    },
    [focusTextEditInput]
  );

  const handleChange = useCallback(
    ({
      bodyRanges: updatedBodyRanges,
      caretLocation,
      messageText: newValue,
    }: {
      bodyRanges: DraftBodyRanges;
      caretLocation?: number | undefined;
      messageText: string;
    }) => {
      const inputEl = inputApiRef.current;
      if (!inputEl) {
        return;
      }

      const [newValueSized, newCharacterCount] = grapheme.truncateAndSize(
        newValue,
        maxLength
      );

      const hydratedBodyRanges =
        convertDraftBodyRangesIntoHydrated(updatedBodyRanges) ?? [];

      if (maxLength !== undefined) {
        // if we had to truncate
        if (newValueSized.length < newValue.length) {
          // reset quill to the value before the change that pushed it over the max
          // and push the cursor to the end
          //
          // this is not perfect as it pushes the cursor to the end, even if the user
          // was modifying text in the middle of the editor
          // a better solution would be to prevent the change to begin with, but
          // quill makes this VERY difficult
          inputEl.setContents(newValueSized, hydratedBodyRanges, true);
        }
      }
      setCharacterCount(newCharacterCount);
      onChange(newValue, hydratedBodyRanges, caretLocation);
    },
    [maxLength, onChange, convertDraftBodyRangesIntoHydrated]
  );

  return (
    <div className="CompositionTextArea">
      <CompositionInput
        draftBodyRanges={bodyRanges}
        draftText={draftText}
        getPreferredBadge={getPreferredBadge}
        i18n={i18n}
        isActive={isActive}
        isFormattingEnabled={isFormattingEnabled}
        inputApi={inputApiRef}
        large={false}
        className="CompositionTextArea__input"
        onEditorStateChange={handleChange}
        onSelectEmoji={onSelectEmoji}
        onScroll={onScroll}
        onSubmit={onSubmit}
        onTextTooLong={onTextTooLong}
        ourConversationId={ourConversationId}
        placeholder={placeholder}
        platform={platform}
        showRecoveryKeyPasteWarning={false}
        quotedMessageId={null}
        sendCounter={0}
        theme={theme}
        emojiSkinToneDefault={emojiSkinToneDefault}
        // Not provided in the forward modal because there isn't strictly one
        // conversation
        conversationId={conversationId ?? null}
        sortedGroupMembers={sortedGroupMembers ?? null}
        // we don't edit in this context
        draftEditMessage={null}
        // rendered in the forward modal
        linkPreviewResult={null}
        // Panels appear behind this modal
        shouldHidePopovers={null}
        showViewOnceButton={false}
        isViewOnceActive={false}
        onToggleViewOnce={() => undefined}
      />
      <div className="CompositionTextArea__emoji">
        <FunEmojiPicker
          placement="bottom"
          open={emojiPickerOpen}
          onOpenChange={handleEmojiPickerOpenChange}
          onSelectEmoji={handleSelectEmoji}
          closeOnSelect={false}
        >
          <FunEmojiPickerButton i18n={i18n} />
        </FunEmojiPicker>
      </div>
      {maxLength !== undefined &&
        characterCount >= whenToShowRemainingCount && (
          <div className="CompositionTextArea__remaining-character-count">
            {maxLength - characterCount}
          </div>
        )}
    </div>
  );
}
