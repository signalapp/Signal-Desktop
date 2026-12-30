// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AxoDialog } from '@signalapp/axo/AxoDialog';
import { AxoSearchField } from '@signalapp/axo/AxoSearchField';
import { AxoTheme } from '@signalapp/axo/AxoTheme';
import { tw } from '@signalapp/axo/tw';

import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import type { PreferredBadgeSelectorType } from '../state/selectors/badges.std.ts';
import type { SharedItemType } from '../types/Share.std.ts';
import type { LocalizerType } from '../types/I18N.std.ts';
import type { ThemeType } from '../types/Util.std.ts';
import { filterAndSortConversations } from '../util/filterAndSortConversations.std.ts';
import {
  asyncShouldNeverBeCalled,
  shouldNeverBeCalled,
} from '../util/shouldNeverBeCalled.std.ts';
import { SizeObserver } from '../hooks/useSizeObserver.dom.tsx';
import { ContactCheckboxDisabledReason } from './conversationList/ContactCheckbox.dom.tsx';
import type { Row } from './ConversationList.dom.tsx';
import { ConversationList, RowType } from './ConversationList.dom.tsx';
import { UserText } from './UserText.dom.tsx';

export type SharePickerModalPropsType = Readonly<{
  candidateConversations: ReadonlyArray<ConversationType>;
  getPreferredBadge: PreferredBadgeSelectorType;
  i18n: LocalizerType;
  items: ReadonlyArray<SharedItemType>;
  regionCode: string | undefined;
  theme: ThemeType;
  onClose: () => void;
  onShare: (conversationId: string) => void;
}>;

export function SharePickerModal({
  candidateConversations,
  getPreferredBadge,
  i18n,
  items,
  regionCode,
  theme,
  onClose,
  onShare,
}: SharePickerModalPropsType): JSX.Element {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedContact, setSelectedContact] = useState<
    ConversationType | undefined
  >(undefined);
  const [filteredConversations, setFilteredConversations] = useState(
    filterAndSortConversations(candidateConversations, '', regionCode)
  );

  const normalizedSearchTerm = searchTerm.trim();
  useEffect(() => {
    const timeout = setTimeout(() => {
      setFilteredConversations(
        filterAndSortConversations(
          candidateConversations,
          normalizedSearchTerm,
          regionCode
        )
      );
    }, 200);
    return () => {
      clearTimeout(timeout);
    };
  }, [
    candidateConversations,
    normalizedSearchTerm,
    regionCode,
  ]);

  const selectedConversationId = selectedContact?.id;

  const contactLookup = useMemo(() => {
    const map = new Map<string, ConversationType>();
    candidateConversations.forEach(contact => {
      map.set(contact.id, contact);
    });
    return map;
  }, [candidateConversations]);

  const toggleSelectedConversation = useCallback(
    (conversationId: string) => {
      if (selectedConversationId === conversationId) {
        setSelectedContact(undefined);
        return;
      }

      const contact = contactLookup.get(conversationId);
      if (contact != null && contact.announcementsOnly && !contact.areWeAdmin) {
        return;
      }
      setSelectedContact(contact);
    },
    [contactLookup, selectedConversationId]
  );

  const handleOpenChange = useCallback(
    (open: boolean) => {
      if (!open) {
        onClose();
      }
    },
    [onClose]
  );

  const handleShare = useCallback(() => {
    if (selectedConversationId == null) {
      return;
    }
    onShare(selectedConversationId);
  }, [onShare, selectedConversationId]);

  const rowCount = filteredConversations.length;
  const getRow = (index: number): undefined | Row => {
    const contact = filteredConversations[index];
    if (!contact) {
      return undefined;
    }

    return {
      type: RowType.ContactCheckbox,
      contact,
      isChecked: selectedConversationId === contact.id,
    };
  };

  return (
    <AxoTheme.Override theme="auto">
      <AxoDialog.Root open onOpenChange={handleOpenChange}>
        <AxoDialog.Content size="md" escape="cancel-is-noop">
          <AxoDialog.Header>
            <AxoDialog.Title>{i18n('icu:SharePickerModal__title')}</AxoDialog.Title>
            <AxoDialog.Close />
          </AxoDialog.Header>
          <AxoDialog.Search>
            <AxoSearchField.Root
              value={searchTerm}
              onValueChange={setSearchTerm}
              disabled={candidateConversations.length === 0}
            >
              <AxoSearchField.Icon />
              <AxoSearchField.Input
                placeholder={i18n('icu:contactSearchPlaceholder')}
                autoFocus
              />
              <AxoSearchField.Clear />
            </AxoSearchField.Root>
          </AxoDialog.Search>
          <AxoDialog.Body
            scrollbarWidth="none"
            padding="deprecated-only-scrollbar-gutter"
          >
            <div className={tw('flex h-90 flex-col')}>
              {candidateConversations.length ? (
                <SizeObserver>
                  {(ref, size) => (
                    <div ref={ref}>
                      <ConversationList
                        dimensions={size?.hidden === false ? size : undefined}
                        getPreferredBadge={getPreferredBadge}
                        getRow={getRow}
                        i18n={i18n}
                        onClickArchiveButton={shouldNeverBeCalled}
                        onClickContactCheckbox={(
                          conversationId: string,
                          disabledReason:
                            | undefined
                            | ContactCheckboxDisabledReason
                        ) => {
                          if (disabledReason == null) {
                            toggleSelectedConversation(conversationId);
                          }
                        }}
                        lookupConversationWithoutServiceId={
                          asyncShouldNeverBeCalled
                        }
                        showConversation={shouldNeverBeCalled}
                        showUserNotFoundModal={shouldNeverBeCalled}
                        setIsFetchingUUID={shouldNeverBeCalled}
                        onClickClearFilterButton={shouldNeverBeCalled}
                        onPreloadConversation={shouldNeverBeCalled}
                        onSelectConversation={shouldNeverBeCalled}
                        blockConversation={shouldNeverBeCalled}
                        removeConversation={shouldNeverBeCalled}
                        onOutgoingAudioCallInConversation={
                          shouldNeverBeCalled
                        }
                        onOutgoingVideoCallInConversation={
                          shouldNeverBeCalled
                        }
                        renderMessageSearchResult={() => {
                          shouldNeverBeCalled();
                          return <div />;
                        }}
                        rowCount={rowCount}
                        shouldRecomputeRowHeights={false}
                        resetShouldRecomputeRowHeights={shouldNeverBeCalled}
                        showChooseGroupMembers={shouldNeverBeCalled}
                        showFindByUsername={shouldNeverBeCalled}
                        showFindByPhoneNumber={shouldNeverBeCalled}
                        theme={theme}
                      />
                    </div>
                  )}
                </SizeObserver>
              ) : (
                <div>{i18n('icu:noContactsFound')}</div>
              )}
            </div>
          </AxoDialog.Body>
          <AxoDialog.Footer>
            <AxoDialog.FooterContent>
              {selectedContact != null ? (
                <UserText text={selectedContact.title} />
              ) : (
                `${items.length}`
              )}
            </AxoDialog.FooterContent>
            <AxoDialog.Actions>
              <AxoDialog.IconAction
                variant="strong-primary"
                symbol="send-fill"
                label={i18n('icu:SharePickerModal__send')}
                disabled={selectedConversationId == null}
                onClick={handleShare}
              />
            </AxoDialog.Actions>
          </AxoDialog.Footer>
        </AxoDialog.Content>
      </AxoDialog.Root>
    </AxoTheme.Override>
  );
}
