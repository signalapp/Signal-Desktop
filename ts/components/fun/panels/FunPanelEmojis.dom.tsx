// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { memo, useCallback, useId, useMemo, useRef, useState } from 'react';
import type { MouseEvent, PointerEvent, JSX } from 'react';
import { VisuallyHidden } from 'react-aria';
import { Popover, Tooltip } from 'radix-ui';
import classNames from 'classnames';
import { tw } from '@signalapp/axo/tw';
import { AxoLayer } from '@signalapp/axo/AxoLayer';
import type { LocalizerType } from '../../../types/I18N.std.ts';
import { strictAssert } from '../../../util/assert.std.ts';
import { missingCaseError } from '../../../util/missingCaseError.std.ts';
import type { FunEmojisSection } from '../constants.dom.tsx';
import {
  FunEmojisBase,
  FunEmojisSectionOrder,
  FunSectionCommon,
} from '../constants.dom.tsx';
import {
  FunGridCell,
  FunGridContainer,
  FunGridHeader,
  FunGridHeaderButton,
  FunGridHeaderIcon,
  FunGridHeaderPopover,
  FunGridHeaderPopoverHeader,
  FunGridHeaderText,
  FunGridRow,
  FunGridRowGroup,
  FunGridScrollerSection,
} from '../base/FunGrid.dom.tsx';
import { FunItemButton } from '../base/FunItem.dom.tsx';
import {
  FunPanel,
  FunPanelBody,
  FunPanelFooter,
  FunPanelHeader,
} from '../base/FunPanel.dom.tsx';
import { FunScroller } from '../base/FunScroller.dom.tsx';
import { FunSearch } from '../base/FunSearch.dom.tsx';
import {
  FunSubNav,
  FunSubNavIcon,
  FunSubNavListBox,
  FunSubNavListBoxItem,
} from '../base/FunSubNav.dom.tsx';
import { FunKeyboard } from '../keyboard/FunKeyboard.dom.tsx';
import type { GridKeyboardState } from '../keyboard/GridKeyboardDelegate.dom.tsx';
import { GridKeyboardDelegate } from '../keyboard/GridKeyboardDelegate.dom.tsx';
import type {
  CellKey,
  CellLayoutNode,
  GridSectionNode,
} from '../virtual/useFunVirtualGrid.dom.tsx';
import { useFunVirtualGrid } from '../virtual/useFunVirtualGrid.dom.tsx';
import { FunSkinTonesList } from '../FunSkinTones.dom.tsx';
import { FunStaticEmoji } from '../FunEmoji.dom.tsx';
import { useFunContext } from '../FunProvider.dom.tsx';
import { FunResults, FunResultsHeader } from '../base/FunResults.dom.tsx';
import { FunTooltip } from '../base/FunTooltip.dom.tsx';
import { Emoji } from '@signalapp/emoji';
import { EmojiSearch } from '@signalapp/emoji/search';

function getTitleForSection(
  i18n: LocalizerType,
  section: FunEmojisSection
): string {
  if (section === FunSectionCommon.SearchResults) {
    return i18n('icu:FunPanelEmojis__SectionTitle--SearchResults');
  }
  if (section === FunSectionCommon.Recents) {
    return i18n('icu:FunPanelEmojis__SectionTitle--Recents');
  }
  if (section === FunEmojisBase.ThisMessage) {
    return i18n('icu:FunPanelEmojis__SectionTitle--ThisMessage');
  }
  if (section === Emoji.Category.SMILIES_AND_PEOPLE) {
    return i18n('icu:FunPanelEmojis__SectionTitle--SmileysAndPeople');
  }
  if (section === Emoji.Category.ANIMALS_AND_NATURE) {
    return i18n('icu:FunPanelEmojis__SectionTitle--AnimalsAndNature');
  }
  if (section === Emoji.Category.FOOD_AND_DRINK) {
    return i18n('icu:FunPanelEmojis__SectionTitle--FoodAndDrink');
  }
  if (section === Emoji.Category.TRAVEL_AND_PLACES) {
    return i18n('icu:FunPanelEmojis__SectionTitle--TravelAndPlaces');
  }
  if (section === Emoji.Category.ACTIVITIES) {
    return i18n('icu:FunPanelEmojis__SectionTitle--Activities');
  }
  if (section === Emoji.Category.OBJECTS) {
    return i18n('icu:FunPanelEmojis__SectionTitle--Objects');
  }
  if (section === Emoji.Category.SYMBOLS) {
    return i18n('icu:FunPanelEmojis__SectionTitle--Symbols');
  }
  if (section === Emoji.Category.FLAGS) {
    return i18n('icu:FunPanelEmojis__SectionTitle--Flags');
  }
  throw missingCaseError(section);
}

const EMOJI_GRID_COLUMNS = 8;
const EMOJI_GRID_CELL_WIDTH = 40;
const EMOJI_GRID_CELL_HEIGHT = 40;

const EMOJI_GRID_SECTION_GAP = 20;
const EMOJI_GRID_HEADER_SIZE = 28;
const EMOJI_GRID_ROW_SIZE = EMOJI_GRID_CELL_HEIGHT;

function toGridSectionNode(
  section: FunEmojisSection,
  emojis: ReadonlyArray<Emoji.Variant>
): GridSectionNode {
  return {
    id: section,
    key: `section-${section}`,
    header: {
      key: `header-${section}`,
    },
    cells: emojis.map(emoji => {
      return {
        key: `cell-${section}-${emoji}`,
        value: emoji,
      };
    }),
  };
}

function getSelectedSection(
  hasSearchQuery: boolean,
  hasRecentEmojis: boolean
): FunEmojisSection {
  if (hasSearchQuery) {
    return FunSectionCommon.SearchResults;
  }
  if (hasRecentEmojis) {
    return FunSectionCommon.Recents;
  }

  return Emoji.Category.SMILIES_AND_PEOPLE;
}

function isKeyboardPointerEvent(event: PointerEvent): boolean {
  // "" means input source could not be determined (not mouse, pen, or touch)
  // https://developer.mozilla.org/en-US/docs/Web/API/PointerEvent/pointerType
  return event.nativeEvent.pointerType === '';
}

export type FunEmojiSelection = Readonly<{
  emoji: Emoji.Variant;
}>;

export type FunPanelEmojisProps = Readonly<{
  onSelectEmoji: (emojiSelection: FunEmojiSelection) => void;
  onClose: () => void;
  showCustomizePreferredReactionsButton: boolean;
  closeOnSelect: boolean;
  messageEmojis?: ReadonlyArray<Emoji.Variant>;
}>;

export function FunPanelEmojis({
  onSelectEmoji,
  onClose,
  showCustomizePreferredReactionsButton,
  closeOnSelect,
  messageEmojis: unstableMessageEmojis = [],
}: FunPanelEmojisProps): JSX.Element {
  const fun = useFunContext();
  const {
    i18n,
    storedSearchInput,
    onStoredSearchInputChange,
    onOpenCustomizePreferredReactionsModal,
    recentEmojis: unstableRecentEmojis,
    onSelectEmoji: onFunSelectEmoji,
  } = fun;

  const scrollerRef = useRef<HTMLDivElement>(null);

  // Don't update recent emojis or this message emojis while the emoji panel is open
  const [recentEmojis] = useState(unstableRecentEmojis);
  const [messageEmojis] = useState(unstableMessageEmojis);

  const [searchInput, setSearchInput] = useState(storedSearchInput);
  const searchQuery = useMemo(() => searchInput.trim(), [searchInput]);

  const [focusedCellKey, setFocusedCellKey] = useState<CellKey | null>(null);
  const [skinTonePopoverOpen, setSkinTonePopoverOpen] = useState(false);

  const [selectedSection, setSelectedSection] = useState(() => {
    const hasSearchQuery = searchQuery !== '';
    const hasRecentEmojis = recentEmojis.length > 0;
    return getSelectedSection(hasSearchQuery, hasRecentEmojis);
  });

  const sections = useMemo(() => {
    const skinTone = fun.emojiSkinToneDefault ?? Emoji.SkinTone.None;

    if (searchQuery !== '') {
      return [
        toGridSectionNode(
          FunSectionCommon.SearchResults,
          EmojiSearch.search(searchQuery).map(result => {
            return Emoji.getVariant(result, skinTone);
          })
        ),
      ];
    }

    const result: Array<GridSectionNode> = [];

    for (const section of FunEmojisSectionOrder) {
      if (section === FunEmojisBase.ThisMessage) {
        if (messageEmojis.length > 0) {
          result.push(
            toGridSectionNode(FunEmojisBase.ThisMessage, messageEmojis)
          );
        }
        continue;
      }
      if (section === FunSectionCommon.Recents) {
        if (recentEmojis.length > 0) {
          result.push(
            toGridSectionNode(
              FunSectionCommon.Recents,
              recentEmojis.map(parent => {
                return Emoji.getVariant(parent, skinTone);
              })
            )
          );
        }
        continue;
      }
      const emojis = Emoji.getCategoryParents(section);
      result.push(
        toGridSectionNode(
          section,
          emojis.map(parent => {
            return Emoji.getVariant(parent, skinTone);
          })
        )
      );
    }

    return result;
  }, [fun.emojiSkinToneDefault, searchQuery, messageEmojis, recentEmojis]);

  const [virtualizer, layout] = useFunVirtualGrid({
    scrollerRef,
    sections,
    columns: EMOJI_GRID_COLUMNS,
    overscan: 8,
    sectionGap: EMOJI_GRID_SECTION_GAP,
    headerSize: EMOJI_GRID_HEADER_SIZE,
    rowSize: EMOJI_GRID_ROW_SIZE,
    focusedCellKey,
  });

  const keyboard = useMemo(() => {
    return new GridKeyboardDelegate(virtualizer, layout);
  }, [virtualizer, layout]);

  const handleSearchInputChange = useCallback(
    (nextSearchInput: string) => {
      const hasSearchQuery = nextSearchInput.trim() !== '';
      const hasRecentEmojis = recentEmojis.length > 0;
      setSearchInput(nextSearchInput);
      setSelectedSection(getSelectedSection(hasSearchQuery, hasRecentEmojis));
      onStoredSearchInputChange(nextSearchInput);
    },
    [onStoredSearchInputChange, recentEmojis]
  );

  const handleSelectSection = useCallback(
    (section: FunEmojisSection) => {
      const layoutSection = layout.sections.find(s => s.id === section);
      strictAssert(layoutSection != null, `Expected section for ${section}`);
      setSelectedSection(section);
      setSearchInput('');
      virtualizer.scrollToOffset(layoutSection.header.item.start, {
        align: 'start',
      });
    },
    [virtualizer, layout]
  );

  const handleScrollSectionChange = useCallback((id: string) => {
    setSelectedSection(id as FunEmojisSection);
  }, []);

  const handleKeyboardStateChange = useCallback(
    (state: GridKeyboardState) => {
      if (state.cell == null) {
        setFocusedCellKey(null);
        return;
      }
      const { cellKey, sectionKey } = state.cell;
      const section = layout.sections.find(s => s.key === sectionKey);
      strictAssert(section != null, `Expected section for ${sectionKey}`);
      setFocusedCellKey(cellKey);
      setSelectedSection(section.id as FunEmojisSection);
    },
    [layout]
  );

  const handleSelectEmoji = useCallback(
    (emojiSelection: FunEmojiSelection, shouldClose: boolean) => {
      onFunSelectEmoji(emojiSelection);
      onSelectEmoji(emojiSelection);
      if (closeOnSelect || shouldClose) {
        setFocusedCellKey(null);
        onClose();
      }
    },
    [onFunSelectEmoji, onSelectEmoji, onClose, closeOnSelect]
  );

  const handleSkinTonePopoverOpenChange = useCallback((open: boolean) => {
    setSkinTonePopoverOpen(open);
  }, []);

  const handleOpenCustomizePreferredReactionsModal = useCallback(() => {
    onOpenCustomizePreferredReactionsModal();
    onClose();
  }, [onOpenCustomizePreferredReactionsModal, onClose]);

  const hasSearchQuery = useMemo(() => {
    return searchInput.length > 0;
  }, [searchInput]);

  return (
    <FunPanel>
      <FunPanelHeader>
        <FunSearch
          i18n={i18n}
          searchInput={searchInput}
          onSearchInputChange={handleSearchInputChange}
          placeholder={i18n('icu:FunPanelEmojis__SearchPlaceholder')}
          label={i18n('icu:FunPanelEmojis__SearchLabel')}
        />
        {showCustomizePreferredReactionsButton && (
          <button
            type="button"
            aria-label={i18n(
              'icu:FunPanelEmojis__CustomizeReactionsButtonLabel'
            )}
            className="FunPanelEmojis__CustomizePreferredReactionsButton"
            onClick={handleOpenCustomizePreferredReactionsModal}
          >
            <span className="FunPanelEmojis__CustomizePreferredReactionsButton__Icon" />
          </button>
        )}
      </FunPanelHeader>

      {!hasSearchQuery && (
        <FunPanelFooter>
          <FunSubNav>
            <FunSubNavListBox
              aria-label={i18n('icu:FunPanelEmojis__SubNavLabel')}
              selected={selectedSection}
              onSelect={handleSelectSection}
            >
              {recentEmojis.length > 0 && (
                <FunSubNavListBoxItem
                  id={FunSectionCommon.Recents}
                  label={i18n(
                    'icu:FunPanelEmojis__SubNavCategoryLabel--Recents'
                  )}
                >
                  <FunSubNavIcon iconClassName="FunSubNav__Icon--Recents" />
                </FunSubNavListBoxItem>
              )}
              <FunSubNavListBoxItem
                id={Emoji.Category.SMILIES_AND_PEOPLE}
                label={i18n(
                  'icu:FunPanelEmojis__SubNavCategoryLabel--SmileysAndPeople'
                )}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--SmileysAndPeople" />
              </FunSubNavListBoxItem>
              <FunSubNavListBoxItem
                id={Emoji.Category.ANIMALS_AND_NATURE}
                label={i18n(
                  'icu:FunPanelEmojis__SubNavCategoryLabel--AnimalsAndNature'
                )}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--AnimalsAndNature" />
              </FunSubNavListBoxItem>
              <FunSubNavListBoxItem
                id={Emoji.Category.FOOD_AND_DRINK}
                label={i18n(
                  'icu:FunPanelEmojis__SubNavCategoryLabel--FoodAndDrink'
                )}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--FoodAndDrink" />
              </FunSubNavListBoxItem>
              <FunSubNavListBoxItem
                id={Emoji.Category.ACTIVITIES}
                label={i18n(
                  'icu:FunPanelEmojis__SubNavCategoryLabel--Activities'
                )}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--Activities" />
              </FunSubNavListBoxItem>
              <FunSubNavListBoxItem
                id={Emoji.Category.TRAVEL_AND_PLACES}
                label={i18n(
                  'icu:FunPanelEmojis__SubNavCategoryLabel--TravelAndPlaces'
                )}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--TravelAndPlaces" />
              </FunSubNavListBoxItem>
              <FunSubNavListBoxItem
                id={Emoji.Category.OBJECTS}
                label={i18n('icu:FunPanelEmojis__SubNavCategoryLabel--Objects')}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--Objects" />
              </FunSubNavListBoxItem>
              <FunSubNavListBoxItem
                id={Emoji.Category.SYMBOLS}
                label={i18n('icu:FunPanelEmojis__SubNavCategoryLabel--Symbols')}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--Symbols" />
              </FunSubNavListBoxItem>
              <FunSubNavListBoxItem
                id={Emoji.Category.FLAGS}
                label={i18n('icu:FunPanelEmojis__SubNavCategoryLabel--Flags')}
              >
                <FunSubNavIcon iconClassName="FunSubNav__Icon--Flags" />
              </FunSubNavListBoxItem>
            </FunSubNavListBox>
          </FunSubNav>
        </FunPanelFooter>
      )}
      <FunPanelBody>
        <Tooltip.Provider skipDelayDuration={0}>
          <FunScroller
            ref={scrollerRef}
            sectionGap={EMOJI_GRID_SECTION_GAP}
            onScrollSectionChange={handleScrollSectionChange}
          >
            {layout.sections.length === 0 && (
              <FunResults aria-busy={false}>
                <FunResultsHeader>
                  {i18n('icu:FunPanelEmojis__SearchResults__EmptyHeading')}{' '}
                  <FunStaticEmoji
                    size={16}
                    role="presentation"
                    emoji={Emoji.assertVariant('🙁')}
                  />
                </FunResultsHeader>
              </FunResults>
            )}
            {layout.sections.length > 0 && (
              <FunKeyboard
                scrollerRef={scrollerRef}
                keyboard={keyboard}
                onStateChange={handleKeyboardStateChange}
              >
                <FunGridContainer
                  totalSize={layout.totalHeight}
                  columnCount={EMOJI_GRID_COLUMNS}
                  cellWidth={EMOJI_GRID_CELL_WIDTH}
                  cellHeight={EMOJI_GRID_CELL_HEIGHT}
                >
                  {layout.sections.map(section => {
                    return (
                      <FunGridScrollerSection
                        key={section.key}
                        id={section.id}
                        sectionOffset={section.sectionOffset}
                        sectionSize={section.sectionSize}
                      >
                        <FunGridHeader
                          id={section.header.key}
                          headerOffset={section.header.headerOffset}
                          headerSize={section.header.headerSize}
                        >
                          <FunGridHeaderText>
                            {getTitleForSection(
                              i18n,
                              section.id as FunEmojisSection
                            )}
                          </FunGridHeaderText>
                          {section.id === Emoji.Category.SMILIES_AND_PEOPLE && (
                            <SectionSkinToneHeaderPopover
                              i18n={i18n}
                              open={skinTonePopoverOpen}
                              onOpenChange={handleSkinTonePopoverOpenChange}
                              onSelectSkinTone={
                                fun.onEmojiSkinToneDefaultChange
                              }
                            />
                          )}
                        </FunGridHeader>
                        <FunGridRowGroup
                          aria-labelledby={section.header.key}
                          colCount={section.colCount}
                          rowCount={section.rowCount}
                          rowGroupOffset={section.rowGroup.rowGroupOffset}
                          rowGroupSize={section.rowGroup.rowGroupSize}
                        >
                          {section.rowGroup.rows.map(row => {
                            return (
                              <Row
                                key={row.key}
                                i18n={i18n}
                                rowIndex={row.rowIndex}
                                cells={row.cells}
                                focusedCellKey={focusedCellKey}
                                emojiSkinToneDefault={fun.emojiSkinToneDefault}
                                onSelectEmoji={handleSelectEmoji}
                                onEmojiSkinToneDefaultChange={
                                  fun.onEmojiSkinToneDefaultChange
                                }
                              />
                            );
                          })}
                        </FunGridRowGroup>
                      </FunGridScrollerSection>
                    );
                  })}
                </FunGridContainer>
              </FunKeyboard>
            )}
          </FunScroller>
        </Tooltip.Provider>
      </FunPanelBody>
    </FunPanel>
  );
}

type RowProps = Readonly<{
  i18n: LocalizerType;
  rowIndex: number;
  cells: ReadonlyArray<CellLayoutNode>;
  focusedCellKey: CellKey | null;
  emojiSkinToneDefault: Emoji.SkinTone | null;
  onSelectEmoji: (
    emojiSelection: FunEmojiSelection,
    shouldClose: boolean
  ) => void;
  onEmojiSkinToneDefaultChange: (emojiSkinTone: Emoji.SkinTone) => void;
}>;

const Row = memo(function Row(props: RowProps): JSX.Element {
  return (
    <FunGridRow rowIndex={props.rowIndex}>
      {props.cells.map(cell => {
        const isTabbable =
          props.focusedCellKey != null
            ? cell.key === props.focusedCellKey
            : cell.rowIndex === 0 && cell.colIndex === 0;
        return (
          <Cell
            key={cell.key}
            i18n={props.i18n}
            emoji={Emoji.unsafeCastMaybeInvalidStringToVariant(cell.value)}
            cellKey={cell.key}
            rowIndex={cell.rowIndex}
            colIndex={cell.colIndex}
            isTabbable={isTabbable}
            emojiSkinToneDefault={props.emojiSkinToneDefault}
            onSelectEmoji={props.onSelectEmoji}
            onEmojiSkinToneDefaultChange={props.onEmojiSkinToneDefaultChange}
          />
        );
      })}
    </FunGridRow>
  );
});

type CellProps = Readonly<{
  i18n: LocalizerType;
  emoji: Emoji.Variant;
  cellKey: CellKey;
  colIndex: number;
  rowIndex: number;
  isTabbable: boolean;
  emojiSkinToneDefault: Emoji.SkinTone | null;
  onSelectEmoji: (
    emojiSelection: FunEmojiSelection,
    shouldClose: boolean
  ) => void;
  onEmojiSkinToneDefaultChange: (emojiSkinTone: Emoji.SkinTone) => void;
}>;

const Cell = memo(function Cell(props: CellProps): JSX.Element {
  const {
    i18n,
    emoji,
    emojiSkinToneDefault,
    onSelectEmoji,
    onEmojiSkinToneDefaultChange,
  } = props;

  const popoverTriggerRef = useRef<HTMLButtonElement>(null);
  const popoverTitleId = useId();
  const [popoverOpen, setPopoverOpen] = useState(false);
  const handlePopoverOpenChange = useCallback((open: boolean) => {
    setPopoverOpen(open);
  }, []);
  const handlePopoverCloseAutoFocus = useCallback((event: Event) => {
    // There's no `Popover.Trigger` for Radix to return focus to
    event.preventDefault();
    popoverTriggerRef.current?.focus();
  }, []);

  const emojiParent = useMemo(() => {
    return Emoji.getParent(emoji);
  }, [emoji]);

  const emojiHasSkinToneVariants = useMemo(() => {
    return Emoji.hasSkinToneVariants(emojiParent);
  }, [emojiParent]);

  const handleClick = useCallback(
    (event: PointerEvent) => {
      if (emojiHasSkinToneVariants && emojiSkinToneDefault == null) {
        setPopoverOpen(true);
        return;
      }
      const emojiSelection: FunEmojiSelection = {
        emoji,
      };
      const shouldClose =
        isKeyboardPointerEvent(event) && !(event.ctrlKey || event.metaKey);
      onSelectEmoji(emojiSelection, shouldClose);
    },
    [emojiHasSkinToneVariants, emojiSkinToneDefault, emoji, onSelectEmoji]
  );

  const handleLongPress = useCallback(() => {
    if (emojiHasSkinToneVariants) {
      setPopoverOpen(true);
    }
  }, [emojiHasSkinToneVariants]);

  const handleContextMenu = useCallback(
    (event: MouseEvent) => {
      if (emojiHasSkinToneVariants) {
        event.stopPropagation();
        event.preventDefault();
        setPopoverOpen(true);
      }
    },
    [emojiHasSkinToneVariants]
  );

  const handleSelectSkinTone = useCallback(
    (skinToneSelection: Emoji.SkinTone) => {
      const variant = Emoji.getVariant(emojiParent, skinToneSelection);
      onEmojiSkinToneDefaultChange(skinToneSelection);
      const emojiSelection: FunEmojiSelection = {
        emoji: variant,
      };
      const shouldClose = true;
      onSelectEmoji(emojiSelection, shouldClose);
    },
    [onEmojiSkinToneDefaultChange, emojiParent, onSelectEmoji]
  );

  const emojiDisplayLabel = useMemo(() => {
    return Emoji.getDisplayLabel(emoji);
  }, [emoji]);

  const emojiCompletionLabel = useMemo(() => {
    return Emoji.getCompletionLabel(emoji);
  }, [emoji]);

  const cellButton = (
    <FunItemButton
      ref={popoverTriggerRef}
      excludeFromTabOrder={!props.isTabbable}
      aria-label={emojiDisplayLabel}
      onClick={handleClick}
      onLongPress={handleLongPress}
      onContextMenu={handleContextMenu}
      longPressAccessibilityDescription={i18n(
        'icu:FunPanelEmojis__SkinTonePicker__LongPressAccessibilityDescription'
      )}
    >
      <FunStaticEmoji role="presentation" size={32} emoji={emoji} />
    </FunItemButton>
  );

  const cellWithTooltip = (
    <FunTooltip
      side="top"
      content={`:${emojiCompletionLabel}:`}
      collisionBoundarySelector=".FunScroller__Viewport"
      collisionPadding={6}
      // `skipDelayDuration=0` doesn't work with `disableHoverableContent`
      // FIX: https://github.com/radix-ui/primitives/pull/3562
      // disableHoverableContent
    >
      {emojiHasSkinToneVariants ? (
        <Popover.Anchor asChild>{cellButton}</Popover.Anchor>
      ) : (
        cellButton
      )}
    </FunTooltip>
  );

  return (
    <FunGridCell
      data-key={props.cellKey}
      colIndex={props.colIndex}
      rowIndex={props.rowIndex}
    >
      {emojiHasSkinToneVariants ? (
        <Popover.Root
          open={popoverOpen}
          onOpenChange={handlePopoverOpenChange}
          modal
        >
          {cellWithTooltip}
          <Popover.Portal>
            <AxoLayer>
              <Popover.Content
                className={classNames(
                  'FunPanelEmojis__CellPopover',
                  tw('legacy-z-index-above-popup')
                )}
                side="bottom"
                sideOffset={6}
                collisionPadding={12}
                aria-labelledby={popoverTitleId}
                onCloseAutoFocus={handlePopoverCloseAutoFocus}
              >
                <Popover.Arrow asChild width={12} height={6}>
                  <svg
                    className="FunPanelEmojis__CellPopoverOverlayArrow"
                    viewBox="0 0 12 6"
                  >
                    <path d="M0 0 L6 6 L12 0" />
                  </svg>
                </Popover.Arrow>
                <div className="FunPanelEmojis__CellPopoverDialog">
                  <VisuallyHidden>
                    <h2 id={popoverTitleId}>
                      {i18n(
                        'icu:FunPanelEmojis__SkinTonePicker__SelectSkinToneForSelectedEmoji',
                        { emojiName: emojiDisplayLabel }
                      )}
                    </h2>
                  </VisuallyHidden>
                  <FunSkinTonesList
                    i18n={i18n}
                    emoji={emojiParent}
                    skinTone={null}
                    onSelectSkinTone={handleSelectSkinTone}
                  />
                </div>
              </Popover.Content>
            </AxoLayer>
          </Popover.Portal>
        </Popover.Root>
      ) : (
        cellWithTooltip
      )}
    </FunGridCell>
  );
});

type SectionSkinToneHeaderPopoverProps = Readonly<{
  i18n: LocalizerType;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelectSkinTone: (emojiSkinTone: Emoji.SkinTone) => void;
}>;

function SectionSkinToneHeaderPopover(
  props: SectionSkinToneHeaderPopoverProps
): JSX.Element {
  const { i18n, onOpenChange, onSelectSkinTone } = props;

  const handleSelectSkinTone = useCallback(
    (emojiSkinTone: Emoji.SkinTone) => {
      onSelectSkinTone(emojiSkinTone);
      onOpenChange(false);
    },
    [onSelectSkinTone, onOpenChange]
  );

  return (
    <Popover.Root open={props.open} onOpenChange={props.onOpenChange} modal>
      <Popover.Trigger asChild>
        <FunGridHeaderButton
          label={i18n('icu:FunPanelEmojis__ChangeSkinToneButtonLabel')}
        >
          <FunGridHeaderIcon iconClassName="FunGrid__HeaderIcon--More" />
        </FunGridHeaderButton>
      </Popover.Trigger>
      <FunGridHeaderPopover>
        <FunGridHeaderPopoverHeader>
          {i18n('icu:FunPanelEmojis__SkinTonePicker__ChooseDefaultLabel')}
        </FunGridHeaderPopoverHeader>
        <FunSkinTonesList
          i18n={i18n}
          emoji={Emoji.assertParent('✋')}
          skinTone={null}
          onSelectSkinTone={handleSelectSkinTone}
        />
      </FunGridHeaderPopover>
    </Popover.Root>
  );
}
