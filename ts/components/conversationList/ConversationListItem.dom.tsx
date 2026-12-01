// Copyright 2018 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { FunctionComponent, ReactNode, JSX } from 'react';
import { useCallback, memo } from 'react';
import classNames from 'classnames';

import type { RenderConversationListItemContextMenuProps } from './BaseConversationListItem.dom.tsx';
import { BaseConversationListItem } from './BaseConversationListItem.dom.tsx';
import { MessageBody } from '../conversation/MessageBody.dom.tsx';
import { ContactName } from '../conversation/ContactName.dom.tsx';
import { TypingAnimation } from '../conversation/TypingAnimation.dom.tsx';

import type { LocalizerType, ThemeType } from '../../types/Util.std.ts';
import type { ConversationType } from '../../state/ducks/conversations.preload.ts';
import type { BadgeType } from '../../badges/types.std.ts';
import { isSignalConversation } from '../../util/isReservedConversation.dom.ts';
import { RenderLocation } from '../conversation/MessageTextRenderer.dom.tsx';
import type { LastMessageStatus } from '../../model-types.std.ts';

const EMPTY_OBJECT = Object.freeze(Object.create(null));

export type PropsData = Pick<
  ConversationType,
  | 'avatarPlaceholderGradient'
  | 'acceptedMessageRequest'
  | 'avatarUrl'
  | 'badges'
  | 'color'
  | 'draftPreview'
  | 'draftTimestamp'
  | 'groupId'
  | 'hasAvatar'
  | 'id'
  | 'isBlocked'
  | 'isMe'
  // NOTE: Passed for CI, not used for rendering
  | 'isPinned'
  | 'isSelected'
  | 'lastMessage'
  | 'lastUpdated'
  | 'markedUnread'
  | 'muteExpiresAt'
  | 'phoneNumber'
  | 'profileName'
  | 'removalStage'
  | 'shouldShowDraft'
  | 'title'
  | 'type'
  | 'typingContactIdTimestamps'
  | 'unreadCount'
  | 'unreadMentionsCount'
  | 'serviceId'
> & {
  badge?: BadgeType;
};

type PropsHousekeeping = {
  buttonAriaLabel?: string;
  i18n: LocalizerType;
  onClick: (id: string) => void;
  onMouseDown: (id: string) => void;
  theme: ThemeType;
  renderConversationListItemContextMenu?: (
    props: RenderConversationListItemContextMenuProps
  ) => JSX.Element;
};

export type Props = PropsData & PropsHousekeeping;

export const ConversationListItem: FunctionComponent<Props> = memo(
  function ConversationListItem({
    avatarPlaceholderGradient,
    acceptedMessageRequest,
    avatarUrl,
    badge,
    buttonAriaLabel,
    color,
    draftPreview,
    draftTimestamp,
    groupId,
    hasAvatar,
    i18n,
    id,
    isBlocked,
    isMe,
    isSelected,
    lastMessage,
    lastUpdated,
    markedUnread,
    muteExpiresAt,
    onClick,
    onMouseDown,
    phoneNumber,
    profileName,
    removalStage,
    shouldShowDraft,
    theme,
    title,
    type,
    typingContactIdTimestamps,
    unreadCount,
    unreadMentionsCount,
    serviceId,
    renderConversationListItemContextMenu,
  }) {
    // oxlint-disable-next-line react/purity
    const isMuted = Boolean(muteExpiresAt && Date.now() < muteExpiresAt);
    const isSomeoneTyping =
      Object.keys(typingContactIdTimestamps ?? {}).length > 0;
    const headerName = (
      <>
        {isMe ? (
          <ContactName
            className="module-conversation-list__item--contact-or-conversation__content__header__name__contact-name"
            isMe={isMe}
            title={i18n('icu:noteToSelf')}
          />
        ) : (
          <ContactName
            className="module-conversation-list__item--contact-or-conversation__content__header__name__contact-name"
            isSignalConversation={isSignalConversation({ id, serviceId })}
            title={title}
          />
        )}
        {isMuted && (
          <div className="module-conversation-list__item--contact-or-conversation__content__header__name__mute-icon" />
        )}
      </>
    );

    let headerDate: number | undefined = lastUpdated;
    let messageText: ReactNode = null;
    let messageStatusIcon: ReactNode = null;

    if (isBlocked) {
      messageText = (
        <span className="module-conversation-list__item--contact-or-conversation__content__message__text__blocked">
          {i18n('icu:ConversationListItem--blocked')}
        </span>
      );
    } else if (!acceptedMessageRequest && removalStage !== 'justNotification') {
      messageText = (
        <span className="module-conversation-list__item--contact-or-conversation__content__message__text__message-request">
          {i18n('icu:ConversationListItem--message-request')}
        </span>
      );
    } else if (isSomeoneTyping) {
      messageText = <TypingAnimation i18n={i18n} />;
    } else if (shouldShowDraft && draftPreview) {
      messageText = (
        <>
          <span className="module-conversation-list__item--contact-or-conversation__content__message__text__draft-prefix">
            {i18n('icu:ConversationListItem--draft-prefix')}
          </span>
          <MessageBody
            bodyRanges={draftPreview.bodyRanges}
            disableJumbomoji
            disableLinks
            i18n={i18n}
            isSpoilerExpanded={{}}
            prefix={draftPreview.prefix}
            renderLocation={RenderLocation.ConversationList}
            text={draftPreview.text}
            originalText={draftPreview.text}
          />
        </>
      );
      headerDate = draftTimestamp;
    } else if (lastMessage?.deletedForEveryone) {
      let deletedText: string;
      if (lastMessage.deletedByAdminName != null) {
        deletedText = i18n('icu:message--deletedByAdmin', {
          admin: lastMessage.deletedByAdminName,
        });
      } else if (lastMessage.isOutgoing) {
        deletedText = i18n('icu:message--deletedForEveryone--outgoing');
      } else {
        deletedText = i18n('icu:message--deletedForEveryone--incoming', {
          name: lastMessage.authorName ?? '',
        });
      }
      messageText = (
        <span className="module-conversation-list__item--contact-or-conversation__content__message__text__deleted-for-everyone">
          {deletedText}
        </span>
      );
    } else if (lastMessage) {
      messageText = (
        <MessageBody
          author={type === 'group' ? lastMessage.author : null}
          bodyRanges={lastMessage.bodyRanges}
          disableJumbomoji
          disableLinks
          i18n={i18n}
          isSpoilerExpanded={EMPTY_OBJECT}
          prefix={lastMessage.prefix}
          renderLocation={RenderLocation.ConversationList}
          text={lastMessage.text}
          originalText={lastMessage.text}
        />
      );
      if (lastMessage.status) {
        const StatusIcons: Record<LastMessageStatus, string | null> = {
          paused:
            'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--paused',
          error:
            'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--error',
          'partial-sent':
            'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--partial-sent',
          sending:
            'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--sending',
          sent: 'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--sent',
          delivered:
            'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--delivered',
          read: 'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--read',
          viewed:
            'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon--viewed',
        };

        messageStatusIcon = (
          <div
            className={classNames(
              'module-conversation-list__item--contact-or-conversation__content__message__text__status-icon',
              StatusIcons[lastMessage.status]
            )}
          />
        );
      }
    }

    const onClickItem = useCallback(() => onClick(id), [onClick, id]);
    const onMouseDownItem = useCallback(
      () => onMouseDown(id),
      [onMouseDown, id]
    );

    return (
      <BaseConversationListItem
        avatarPlaceholderGradient={avatarPlaceholderGradient}
        avatarUrl={avatarUrl}
        badge={badge}
        buttonAriaLabel={buttonAriaLabel}
        color={color}
        conversationType={type}
        groupId={groupId}
        hasAvatar={hasAvatar}
        headerDate={headerDate}
        headerName={headerName}
        i18n={i18n}
        id={id}
        isMe={isMe}
        isSelected={Boolean(isSelected)}
        markedUnread={markedUnread}
        messageStatusIcon={messageStatusIcon}
        messageText={messageText}
        messageTextIsAlwaysFullSize
        onClick={onClickItem}
        onMouseDown={onMouseDownItem}
        phoneNumber={phoneNumber}
        profileName={profileName}
        theme={theme}
        title={title}
        unreadCount={unreadCount}
        unreadMentionsCount={unreadMentionsCount}
        serviceId={serviceId}
        renderConversationListItemContextMenu={
          renderConversationListItemContextMenu
        }
      />
    );
  }
);
