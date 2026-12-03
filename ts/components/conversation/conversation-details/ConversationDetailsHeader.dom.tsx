// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactNode, JSX } from 'react';
import { useState } from 'react';

import { Avatar, AvatarBlur, AvatarSize } from '../../Avatar.dom.tsx';
import { AvatarLightbox } from '../../AvatarLightbox.dom.tsx';
import type { ConversationType } from '../../../state/ducks/conversations.preload.ts';
import { GroupDescription } from '../GroupDescription.dom.tsx';
import { About } from '../About.dom.tsx';
import type { LocalizerType, ThemeType } from '../../../types/Util.std.ts';
import { assertDev } from '../../../util/assert.std.ts';
import { BadgeDialog } from '../../BadgeDialog.dom.tsx';
import type { BadgeType } from '../../../badges/types.std.ts';
import { UserText } from '../../UserText.dom.tsx';
import { isInSystemContacts } from '../../../util/isInSystemContacts.std.ts';
import { AxoContactName } from '../../../axo/AxoContactName.dom.tsx';
import type { ContactModalStateType } from '../../../types/globalModals.std.ts';
import { tw } from '../../../axo/tw.dom.tsx';
import { AxoSymbol } from '../../../axo/AxoSymbol.dom.tsx';
import { OfficialChatInlineBadge } from '../OfficialChatInlineBadge.dom.tsx';

export type Props = {
  areWeASubscriber: boolean;
  badges?: ReadonlyArray<BadgeType>;
  canEdit: boolean;
  conversation: ConversationType;
  i18n: LocalizerType;
  isGroup: boolean;
  isMe: boolean;
  isSignalConversation: boolean;
  membersCount: number | null;
  onNavigateToDonate: () => void;
  pendingAvatarDownload: boolean;
  startAvatarDownload: () => void;
  startEditing: (isGroupTitle: boolean) => void;
  toggleAboutContactModal: (options: ContactModalStateType) => void;
  theme: ThemeType;
};

enum ConversationDetailsHeaderActiveModal {
  ShowingAvatar,
  ShowingBadges,
}

export function ConversationDetailsHeader({
  areWeASubscriber,
  badges,
  canEdit,
  conversation,
  i18n,
  isGroup,
  isMe,
  isSignalConversation,
  membersCount,
  onNavigateToDonate,
  pendingAvatarDownload,
  startAvatarDownload,
  startEditing,
  toggleAboutContactModal,
  theme,
}: Props): JSX.Element {
  const [activeModal, setActiveModal] = useState<
    undefined | ConversationDetailsHeaderActiveModal
  >();

  let preferredBadge: undefined | BadgeType;
  let subtitle: ReactNode;
  let hasNestedButton = false;
  if (isGroup) {
    if (conversation.groupDescription) {
      subtitle = (
        <GroupDescription
          i18n={i18n}
          text={conversation.groupDescription}
          title={conversation.title}
        />
      );
      hasNestedButton = true;
    } else if (canEdit) {
      subtitle = i18n('icu:ConversationDetailsHeader--add-group-description');
    } else if (conversation.deleteData) {
      subtitle = null;
    } else {
      subtitle = i18n('icu:ConversationDetailsHeader--members', {
        number: membersCount ?? 0,
      });
    }
  } else if (!isMe) {
    if (conversation.about) {
      subtitle = (
        <div className="ConversationDetailsHeader__subtitle__about">
          <About text={conversation.about} />
        </div>
      );
    }
    preferredBadge = badges?.[0];
  }

  const shouldShowClickToView =
    !conversation.avatarUrl && !isMe && conversation.hasAvatar;
  const avatarBlur = shouldShowClickToView
    ? AvatarBlur.BlurPictureWithClickToView
    : AvatarBlur.NoBlur;

  const avatar = (
    <Avatar
      blur={avatarBlur}
      badge={preferredBadge}
      conversationType={conversation.type}
      i18n={i18n}
      size={AvatarSize.EIGHTY}
      {...conversation}
      noteToSelf={isMe}
      onClick={() => {
        if (shouldShowClickToView) {
          startAvatarDownload();
          return;
        }
        setActiveModal(ConversationDetailsHeaderActiveModal.ShowingAvatar);
      }}
      loading={pendingAvatarDownload}
      onClickBadge={() => {
        if (shouldShowClickToView) {
          startAvatarDownload();
          return;
        }
        setActiveModal(ConversationDetailsHeaderActiveModal.ShowingBadges);
      }}
      theme={theme}
    />
  );

  let modal: ReactNode;
  switch (activeModal) {
    case ConversationDetailsHeaderActiveModal.ShowingAvatar:
      modal = (
        <AvatarLightbox
          avatarPlaceholderGradient={conversation.avatarPlaceholderGradient}
          avatarColor={conversation.color}
          avatarUrl={conversation.avatarUrl}
          conversationTitle={conversation.title}
          hasAvatar={conversation.hasAvatar}
          i18n={i18n}
          isGroup={isGroup}
          noteToSelf={isMe}
          onClose={() => {
            setActiveModal(undefined);
          }}
        />
      );
      break;
    case ConversationDetailsHeaderActiveModal.ShowingBadges:
      modal = (
        <BadgeDialog
          areWeASubscriber={areWeASubscriber}
          badges={badges || []}
          firstName={conversation.firstName}
          i18n={i18n}
          onClose={() => {
            setActiveModal(undefined);
          }}
          onDonate={() => {
            setActiveModal(undefined);
            onNavigateToDonate();
          }}
          title={conversation.title}
        />
      );
      break;
    default:
      modal = null;
      break;
  }

  if (canEdit) {
    assertDev(isGroup, 'Only groups support editable title');

    return (
      <div
        className="ConversationDetailsHeader"
        data-testid="ConversationDetailsHeader"
      >
        {modal}
        {avatar}
        <button
          type="button"
          onClick={ev => {
            ev.preventDefault();
            ev.stopPropagation();
            startEditing(true);
          }}
          className="ConversationDetailsHeader__edit-button"
        >
          <div className="ConversationDetailsHeader__title">
            <UserText text={conversation.title} />
          </div>
        </button>
        {hasNestedButton ? (
          <div className="ConversationDetailsHeader__subtitle">{subtitle}</div>
        ) : (
          <button
            type="button"
            onClick={ev => {
              if (ev.target instanceof HTMLAnchorElement) {
                return;
              }

              ev.preventDefault();
              ev.stopPropagation();
              startEditing(false);
            }}
            className="ConversationDetailsHeader__edit-button"
          >
            <div className="ConversationDetailsHeader__subtitle">
              {subtitle}
            </div>
          </button>
        )}
      </div>
    );
  }

  let title: JSX.Element;

  if (isMe) {
    title = (
      <div className="ConversationDetailsHeader__title">
        {i18n('icu:noteToSelf')}
        &nbsp;
        <OfficialChatInlineBadge />
      </div>
    );
  } else if (isSignalConversation) {
    title = (
      <div className="ConversationDetailsHeader__title">
        <UserText text={conversation.title} />
        &nbsp;
        <OfficialChatInlineBadge />
      </div>
    );
  } else if (isGroup) {
    title = (
      <div className="ConversationDetailsHeader__title">
        <UserText text={conversation.title} />
      </div>
    );
  } else {
    title = (
      <button
        type="button"
        onClick={ev => {
          ev.preventDefault();
          ev.stopPropagation();
          toggleAboutContactModal({ contactId: conversation.id });
        }}
        className="ConversationDetailsHeader__about-button"
      >
        <div className="ConversationDetailsHeader__title">
          <UserText text={conversation.title} />
          {isInSystemContacts(conversation) && (
            <>
              &nbsp;
              <AxoContactName.SystemContactEmblemStatic />
            </>
          )}
          <span className="ConversationDetailsHeader__about-icon" />
        </div>
      </button>
    );
  }

  return (
    <div
      className="ConversationDetailsHeader"
      data-testid="ConversationDetailsHeader"
    >
      {modal}
      {avatar}
      {title}
      {conversation.terminated && (
        <div
          className={tw(
            'mb-3 px-2 py-1.25',
            'curved-xl bg-primary text-primary',
            'text-start type-body-small'
          )}
        >
          <AxoSymbol.InlineGlyph symbol="group-x" label={null} />
          <span className={tw('ms-1')}>
            {i18n('icu:ConversationDetails__GroupTerminatedBanner')}
          </span>
        </div>
      )}
      {!conversation.terminated && conversation.left && (
        <div
          className={tw(
            'mb-3 px-2 py-1.25',
            'curved-xl bg-primary text-primary',
            'text-start type-body-small'
          )}
        >
          <span className={tw('ms-1')}>
            {i18n('icu:ConversationDetails__NoLongerMemberBanner')}
          </span>
        </div>
      )}
      {subtitle ? (
        <div className="ConversationDetailsHeader__subtitle">{subtitle}</div>
      ) : null}
    </div>
  );
}
