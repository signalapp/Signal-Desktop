// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactNode, JSX, RefObject, MouseEvent } from 'react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import classNames from 'classnames';
import lodash from 'lodash';
import type { DraftBodyRanges } from '../types/BodyRange.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import type { InputApi } from './CompositionInput.dom.tsx';
import type { PreferredBadgeSelectorType } from '../state/selectors/badges.preload.ts';
import type { ReplyType, StorySendStateType } from '../types/Stories.std.ts';
import { StoryViewTargetType } from '../types/Stories.std.ts';
import { Avatar, AvatarSize } from './Avatar.dom.tsx';
import { CompositionInput } from './CompositionInput.dom.tsx';
import { ContactName } from './conversation/ContactName.dom.tsx';
import { Emojify } from './conversation/Emojify.dom.tsx';
import {
  Message,
  MessageInteractivity,
  TextDirection,
} from './conversation/Message.dom.tsx';
import { MessageTimestamp } from './conversation/MessageTimestamp.dom.tsx';
import { Modal } from './Modal.dom.tsx';
import { ReactionPicker } from './conversation/ReactionPicker.dom.tsx';
import { Tabs } from './Tabs.dom.tsx';
import { Theme } from '../util/theme.std.ts';
import { ThemeType } from '../types/Util.std.ts';
import { WidthBreakpoint } from './_util.std.ts';
import { DEFAULT_BUBBLE_COLOR } from '../types/ChatStyle.std.ts';
import { getAvatarColor } from '../types/Avatar.std.ts';
import { shouldNeverBeCalled } from '../util/shouldNeverBeCalled.std.ts';
import { FunEmojiPicker } from './fun/FunEmojiPicker.dom.tsx';
import { FunEmojiPickerButton } from './fun/FunButton.dom.tsx';
import type { FunEmojiSelection } from './fun/panels/FunPanelEmojis.dom.tsx';
import { useConfirmDiscard } from '../hooks/useConfirmDiscard.dom.tsx';
import { AxoContextMenu } from '../axo/menus/AxoContextMenu.dom.tsx';
import type { AxoMenuBuilder } from '../axo/menus/AxoMenuBuilder.dom.tsx';
import { drop } from '../util/drop.std.ts';
import type { ContactModalStateType } from '../types/globalModals.std.ts';
import type { Emoji } from '../axo/emoji.std.ts';
import { AxoConfirmDialog } from '../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { strictAssert } from '../util/assert.std.ts';

const { noop, orderBy } = lodash;

// Menu is disabled so these actions are inaccessible. We also don't support
// link previews, tap to view messages, attachments, or gifts. Just regular
// text messages and reactions.
const MESSAGE_DEFAULT_PROPS = {
  canDeleteForEveryone: false,
  canRetryDeleteForEveryone: false,
  canSendPollVote: false,
  retryDeleteForEveryone: shouldNeverBeCalled,
  clearTargetedMessage: shouldNeverBeCalled,
  containerWidthBreakpoint: WidthBreakpoint.Medium,
  doubleCheckMissingQuoteReference: shouldNeverBeCalled,
  isBlocked: false,
  isMessageRequestAccepted: true,
  isPinned: false,
  isSelected: false,
  isSelectMode: false,
  isSMS: false,
  handleClickCtaButton: shouldNeverBeCalled,
  onToggleSelect: shouldNeverBeCalled,
  onReplyToMessage: shouldNeverBeCalled,
  kickOffAttachmentDownload: shouldNeverBeCalled,
  cancelAttachmentDownload: shouldNeverBeCalled,
  markAttachmentAsCorrupted: shouldNeverBeCalled,
  messageExpanded: shouldNeverBeCalled,
  openGiftBadge: shouldNeverBeCalled,
  openLink: shouldNeverBeCalled,
  previews: [],
  retryMessageSend: shouldNeverBeCalled,
  sendPollVote: shouldNeverBeCalled,
  endPoll: shouldNeverBeCalled,
  pushPanelForConversation: shouldNeverBeCalled,
  renderAudioAttachment: () => <div />,
  saveAttachment: shouldNeverBeCalled,
  saveAttachments: shouldNeverBeCalled,
  scrollToQuotedMessage: shouldNeverBeCalled,
  showConversation: noop,
  showAttachmentDownloadStillInProgressToast: shouldNeverBeCalled,
  showExpiredIncomingTapToViewToast: shouldNeverBeCalled,
  showExpiredOutgoingTapToViewToast: shouldNeverBeCalled,
  showLightbox: shouldNeverBeCalled,
  showLightboxForViewOnceMedia: shouldNeverBeCalled,
  showMediaNoLongerAvailableToast: shouldNeverBeCalled,
  showTapToViewNotAvailableModal: shouldNeverBeCalled,
  startConversationWithSharedContact: shouldNeverBeCalled,
  theme: ThemeType.dark,
  viewStory: shouldNeverBeCalled,
};

export enum StoryViewsNRepliesTab {
  Replies = 'Replies',
  Views = 'Views',
}

export type PropsType = {
  authorTitle: string;
  canReply: boolean;
  deleteGroupStoryReply: (id: string) => void;
  deleteGroupStoryReplyForEveryone: (id: string) => void;
  getPreferredBadge: PreferredBadgeSelectorType;
  group: Pick<ConversationType, 'left'> | undefined;
  hasViewReceiptSetting: boolean;
  hasViewsCapability: boolean;
  i18n: LocalizerType;
  platform: string;
  isFormattingEnabled: boolean;
  isInternalUser?: boolean;
  onChangeViewTarget: (target: StoryViewTargetType) => unknown;
  onClose: () => unknown;
  onReact: (emoji: Emoji.Variant) => unknown;
  onReply: (
    message: string,
    bodyRanges: DraftBodyRanges,
    timestamp: number
  ) => unknown;
  onTextTooLong: () => unknown;
  onSelectEmoji: (emojiSelection: FunEmojiSelection) => unknown;
  ourConversationId: string | undefined;
  preferredReactionEmoji: ReadonlyArray<Emoji.Variant>;
  replies: ReadonlyArray<ReplyType>;
  showContactModal: (payload: ContactModalStateType) => void;
  emojiSkinToneDefault: Emoji.SkinTone | null;
  sortedGroupMembers?: ReadonlyArray<ConversationType>;
  views: ReadonlyArray<StorySendStateType>;
  viewTarget: StoryViewTargetType;
};

export function StoryViewsNRepliesModal({
  authorTitle,
  canReply,
  deleteGroupStoryReply,
  deleteGroupStoryReplyForEveryone,
  getPreferredBadge,
  group,
  hasViewReceiptSetting,
  hasViewsCapability,
  i18n,
  platform,
  isFormattingEnabled,
  isInternalUser,
  onChangeViewTarget,
  onClose,
  onReact,
  onReply,
  onTextTooLong,
  onSelectEmoji,
  ourConversationId,
  preferredReactionEmoji,
  replies,
  showContactModal,
  emojiSkinToneDefault,
  sortedGroupMembers,
  viewTarget,
  views,
}: PropsType): JSX.Element | null {
  const [deleteReplyId, setDeleteReplyId] = useState<string | undefined>(
    undefined
  );
  const [deleteForEveryoneReplyId, setDeleteForEveryoneReplyId] = useState<
    string | undefined
  >(undefined);

  // These states aren't in redux; they are meant to last only as long as this dialog.
  const [revealedSpoilersById, setRevealedSpoilersById] = useState<
    Record<string, Record<number, boolean> | undefined>
  >({});
  const [displayLimitById, setDisplayLimitById] = useState<
    Record<string, number | undefined>
  >({});

  const containerElementRef = useRef<HTMLDivElement | null>(null);
  const inputApiRef = useRef<InputApi | null>(null);
  const shouldScrollToBottomRef = useRef(true);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [messageBodyText, setMessageBodyText] = useState('');
  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);

  const currentTab = useMemo<StoryViewsNRepliesTab>(() => {
    return viewTarget === StoryViewTargetType.Replies
      ? StoryViewsNRepliesTab.Replies
      : StoryViewsNRepliesTab.Views;
  }, [viewTarget]);

  const sortedViews = useMemo(() => {
    return orderBy(views, 'updatedAt', 'desc');
  }, [views]);

  const onTabChange = (tab: string) => {
    onChangeViewTarget(
      tab === StoryViewsNRepliesTab.Replies
        ? StoryViewTargetType.Replies
        : StoryViewTargetType.Views
    );
  };

  const handleEmojiPickerOpenChange = useCallback((open: boolean) => {
    setEmojiPickerOpen(open);
  }, []);

  const handleSelectEmoji = useCallback((emojiSelection: FunEmojiSelection) => {
    if (inputApiRef.current) {
      inputApiRef.current.insertEmoji(emojiSelection);
    }
  }, []);

  let composerElement: JSX.Element | undefined;

  useLayoutEffect(() => {
    if (
      currentTab === StoryViewsNRepliesTab.Replies &&
      replies.length &&
      shouldScrollToBottomRef.current
    ) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
      shouldScrollToBottomRef.current = false;
    }
  }, [currentTab, replies.length]);

  // Only on open: switching tabs must leave focus on the tab
  useEffect(() => {
    inputApiRef.current?.focus();
  }, []);

  const tryClose = useRef<(() => void) | null>(null);
  const [confirmDiscardModal, confirmDiscardIf] = useConfirmDiscard({
    i18n,
    name: 'StoryViewsNRepliesModal',
    tryClose,
    // @ts-expect-error ConfirmationDialog migration: Needs title
    title: null,
    // @ts-expect-error ConfirmationDialog migration: Needs description
    description: null,
  });
  const onTryClose = useCallback(() => {
    confirmDiscardIf(emojiPickerOpen || messageBodyText.length > 0, onClose);
  }, [confirmDiscardIf, emojiPickerOpen, messageBodyText, onClose]);
  // oxlint-disable-next-line react/refs
  tryClose.current = onTryClose;

  if (group && group.left) {
    composerElement = (
      <div className="StoryViewsNRepliesModal__not-a-member">
        {i18n('icu:StoryViewsNRepliesModal__not-a-member')}
      </div>
    );
  } else if (canReply) {
    composerElement = (
      <>
        <ReactionPicker
          autoFocus={false}
          i18n={i18n}
          onPick={emoji => {
            onReact(emoji);
            if (!group && messageBodyText.length === 0) {
              onClose();
            }
          }}
          preferredReactionEmoji={preferredReactionEmoji}
          theme={ThemeType.dark}
        />
        <div className="StoryViewsNRepliesModal__compose-container">
          <div className="StoryViewsNRepliesModal__composer">
            <CompositionInput
              draftText={messageBodyText}
              getPreferredBadge={getPreferredBadge}
              i18n={i18n}
              inputApi={inputApiRef}
              isActive
              isFormattingEnabled={isFormattingEnabled}
              className="StoryViewsNRepliesModal__input"
              onCloseLinkPreview={noop}
              showRecoveryKeyPasteWarning={false}
              onEditorStateChange={({ messageText }) => {
                setMessageBodyText(messageText);
              }}
              onSelectEmoji={onSelectEmoji}
              onSubmit={(...args) => {
                inputApiRef.current?.reset();
                shouldScrollToBottomRef.current = true;
                onReply(...args);
              }}
              onTextTooLong={onTextTooLong}
              ourConversationId={ourConversationId}
              placeholder={
                group
                  ? i18n('icu:StoryViewer__reply-group')
                  : i18n('icu:StoryViewer__reply-placeholder', {
                      firstName: authorTitle,
                    })
              }
              platform={platform}
              quotedMessageId={null}
              sendCounter={0}
              emojiSkinToneDefault={emojiSkinToneDefault}
              sortedGroupMembers={sortedGroupMembers ?? null}
              theme={ThemeType.dark}
              conversationId={null}
              draftBodyRanges={null}
              draftEditMessage={null}
              large={null}
              shouldHidePopovers={null}
              linkPreviewResult={null}
              showViewOnceButton={false}
              isViewOnceActive={false}
              onToggleViewOnce={noop}
            >
              <FunEmojiPicker
                open={emojiPickerOpen}
                onOpenChange={handleEmojiPickerOpenChange}
                onSelectEmoji={handleSelectEmoji}
                placement="top"
                theme={ThemeType.dark}
                closeOnSelect={false}
              >
                <FunEmojiPickerButton i18n={i18n} />
              </FunEmojiPicker>
            </CompositionInput>
          </div>
        </div>
      </>
    );
  }

  let repliesElement: JSX.Element | undefined;

  function shouldCollapse(reply: ReplyType, otherReply?: ReplyType) {
    // deleted reactions get rendered the same as deleted replies
    return (
      reply.conversationId === otherReply?.conversationId &&
      (!otherReply?.reactionEmoji || Boolean(otherReply.deletedForEveryone))
    );
  }

  if (replies.length) {
    repliesElement = (
      <div
        className="StoryViewsNRepliesModal__replies"
        ref={containerElementRef}
      >
        {replies.map((reply, index) => {
          return (
            <ReplyOrReactionMessage
              key={reply.id}
              containerElementRef={containerElementRef}
              deleteGroupStoryReply={() => setDeleteReplyId(reply.id)}
              deleteGroupStoryReplyForEveryone={() =>
                setDeleteForEveryoneReplyId(reply.id)
              }
              displayLimit={displayLimitById[reply.id]}
              getPreferredBadge={getPreferredBadge}
              i18n={i18n}
              platform={platform}
              id={reply.id}
              isInternalUser={isInternalUser}
              isSpoilerExpanded={revealedSpoilersById[reply.id] || {}}
              messageExpanded={(messageId, displayLimit) => {
                const update = {
                  ...displayLimitById,
                  [messageId]: displayLimit,
                };
                setDisplayLimitById(update);
              }}
              reply={reply}
              shouldCollapseAbove={shouldCollapse(reply, replies[index - 1])}
              shouldCollapseBelow={shouldCollapse(reply, replies[index + 1])}
              showContactModal={showContactModal}
              showSpoiler={(messageId, data) => {
                const update = {
                  ...revealedSpoilersById,
                  [messageId]: data,
                };
                setRevealedSpoilersById(update);
              }}
            />
          );
        })}
        <div ref={bottomRef} />
      </div>
    );
  } else if (group) {
    repliesElement = (
      <div className="StoryViewsNRepliesModal__replies--none">
        {i18n('icu:StoryViewsNRepliesModal__no-replies')}
      </div>
    );
  }

  let viewsElement: JSX.Element | undefined;
  if (hasViewsCapability && !hasViewReceiptSetting) {
    viewsElement = (
      <div className="StoryViewsNRepliesModal__read-receipts-off">
        {i18n('icu:StoryViewsNRepliesModal__read-receipts-off')}
      </div>
    );
  } else if (sortedViews.length) {
    viewsElement = (
      <div>
        {sortedViews.map(view => (
          <div
            className="StoryViewsNRepliesModal__view"
            key={view.recipient.id}
          >
            <div>
              <Avatar
                avatarUrl={view.recipient.avatarUrl}
                badge={undefined}
                color={getAvatarColor(view.recipient.color)}
                conversationType="direct"
                i18n={i18n}
                profileName={view.recipient.profileName}
                size={AvatarSize.TWENTY_EIGHT}
                title={view.recipient.title}
              />
              <span className="StoryViewsNRepliesModal__view--name">
                <ContactName title={view.recipient.title} />
              </span>
            </div>
            {view.updatedAt && (
              <MessageTimestamp
                i18n={i18n}
                className="StoryViewsNRepliesModal__view--timestamp"
                timestamp={view.updatedAt}
              />
            )}
          </div>
        ))}
      </div>
    );
  } else if (hasViewsCapability) {
    viewsElement = (
      <div className="StoryViewsNRepliesModal__replies--none">
        {i18n('icu:StoryViewsNRepliesModal__no-views')}
      </div>
    );
  }

  const tabsElement =
    viewsElement && repliesElement ? (
      <Tabs
        selectedTab={currentTab}
        onTabChange={onTabChange}
        className="StoryViewsNRepliesModal__tabs"
        tabs={[
          {
            id: StoryViewsNRepliesTab.Views,
            label: i18n('icu:StoryViewsNRepliesModal__tab--views'),
          },
          {
            id: StoryViewsNRepliesTab.Replies,
            label: i18n('icu:StoryViewsNRepliesModal__tab--replies'),
          },
        ]}
      >
        {({ selectedTab }) => (
          <>
            {selectedTab === StoryViewsNRepliesTab.Views && viewsElement}
            {selectedTab === StoryViewsNRepliesTab.Replies && (
              <>
                {repliesElement}
                {composerElement}
              </>
            )}
          </>
        )}
      </Tabs>
    ) : undefined;

  if (!tabsElement && !viewsElement && !repliesElement && !composerElement) {
    return null;
  }

  if (confirmDiscardModal) {
    return confirmDiscardModal;
  }

  return (
    <>
      <Modal
        modalName="StoryViewsNRepliesModal"
        i18n={i18n}
        className={classNames({
          StoryViewsNRepliesModal: true,
          'StoryViewsNRepliesModal--group': Boolean(group),
        })}
        onClose={onTryClose}
        padded={false}
        theme={Theme.Dark}
      >
        <div className="StoryViewsNRepliesModal__content">
          {tabsElement || (
            <>
              {viewsElement || repliesElement}
              {composerElement}
            </>
          )}
        </div>
      </Modal>
      <AxoConfirmDialog.Root
        open={deleteReplyId != null}
        onOpenChange={() => setDeleteReplyId(undefined)}
        title={i18n('icu:deleteWarning')}
        // @ts-expect-error ConfirmationDialog migration: Needs description
        description={null}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => {
            strictAssert(deleteReplyId != null, 'Missing deleteReplyId');
            deleteGroupStoryReply(deleteReplyId);
          }}
        >
          {i18n('icu:delete')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
      <AxoConfirmDialog.Root
        open={deleteForEveryoneReplyId != null}
        onOpenChange={() => setDeleteForEveryoneReplyId(undefined)}
        title={i18n('icu:deleteWarning')}
        description={i18n('icu:deleteForEveryoneWarning')}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-destructive"
          onClick={() => {
            strictAssert(
              deleteForEveryoneReplyId != null,
              'Missing deleteForEveryoneReplyId'
            );
            deleteGroupStoryReplyForEveryone(deleteForEveryoneReplyId);
          }}
        >
          {i18n('icu:delete')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    </>
  );
}

type ReplyOrReactionMessageProps = {
  containerElementRef: RefObject<HTMLElement | null>;
  deleteGroupStoryReply: (replyId: string) => void;
  deleteGroupStoryReplyForEveryone: (replyId: string) => void;
  displayLimit: number | undefined;
  getPreferredBadge: PreferredBadgeSelectorType;
  i18n: LocalizerType;
  platform: string;
  id: string;
  isInternalUser?: boolean;
  isSpoilerExpanded: Record<number, boolean>;
  onContextMenu?: (ev: MouseEvent) => void;
  reply: ReplyType;
  shouldCollapseAbove: boolean;
  shouldCollapseBelow: boolean;
  showContactModal: (payload: ContactModalStateType) => void;
  messageExpanded: (messageId: string, displayLimit: number) => void;
  showSpoiler: (messageId: string, data: Record<number, boolean>) => void;
};

function ReplyOrReactionMessage({
  containerElementRef,
  deleteGroupStoryReply,
  deleteGroupStoryReplyForEveryone,
  displayLimit,
  getPreferredBadge,
  i18n,
  id,
  isInternalUser,
  isSpoilerExpanded,
  messageExpanded,
  platform,
  reply,
  shouldCollapseAbove,
  shouldCollapseBelow,
  showContactModal,
  showSpoiler,
}: ReplyOrReactionMessageProps) {
  const handleDeleteReply = useCallback(() => {
    deleteGroupStoryReply(reply.id);
  }, [deleteGroupStoryReply, reply.id]);

  const handleDeleteReplyForEveryone = useCallback(() => {
    deleteGroupStoryReplyForEveryone(reply.id);
  }, [deleteGroupStoryReplyForEveryone, reply.id]);

  const handleCopyReplyTimestamp = useCallback(() => {
    drop(window.navigator.clipboard.writeText(String(reply.timestamp)));
  }, [reply.timestamp]);

  const renderMessageContextMenu = useCallback(
    (_renderer: AxoMenuBuilder.Renderer, children: ReactNode) => {
      return (
        <AxoContextMenu.Root>
          <AxoContextMenu.Trigger>{children}</AxoContextMenu.Trigger>
          <AxoContextMenu.Content>
            <AxoContextMenu.Item symbol="trash" onSelect={handleDeleteReply}>
              {i18n('icu:StoryViewsNRepliesModal__delete-reply')}
            </AxoContextMenu.Item>

            {!reply.deletedForEveryone && (
              <AxoContextMenu.Item
                symbol="trash"
                onSelect={handleDeleteReplyForEveryone}
              >
                {i18n('icu:StoryViewsNRepliesModal__delete-reply-for-everyone')}
              </AxoContextMenu.Item>
            )}

            {isInternalUser && (
              <AxoContextMenu.Item
                symbol="copy"
                onSelect={handleCopyReplyTimestamp}
              >
                {i18n('icu:StoryViewsNRepliesModal__copy-reply-timestamp')}
              </AxoContextMenu.Item>
            )}
          </AxoContextMenu.Content>
        </AxoContextMenu.Root>
      );
    },
    [
      i18n,
      reply,
      handleDeleteReply,
      handleDeleteReplyForEveryone,
      isInternalUser,
      handleCopyReplyTimestamp,
    ]
  );

  if (reply.reactionEmoji && !reply.deletedForEveryone) {
    return renderMessageContextMenu(
      'AxoContextMenu',
      <div className="StoryViewsNRepliesModal__reaction" data-id={id}>
        <div className="StoryViewsNRepliesModal__reaction--container">
          <Avatar
            avatarUrl={reply.author.avatarUrl}
            badge={getPreferredBadge(reply.author.badges)}
            color={getAvatarColor(reply.author.color)}
            conversationType="direct"
            i18n={i18n}
            profileName={reply.author.profileName}
            size={AvatarSize.TWENTY_EIGHT}
            theme={ThemeType.dark}
            title={reply.author.title}
          />
          <div className="StoryViewsNRepliesModal__reaction--body">
            <div className="StoryViewsNRepliesModal__reply--title">
              <ContactName
                contactNameColor={reply.contactNameColor}
                title={reply.author.isMe ? i18n('icu:you') : reply.author.title}
              />
            </div>
            {reply.author.isMe
              ? i18n('icu:StoryViewsNRepliesModal__reacted--you')
              : i18n('icu:StoryViewsNRepliesModal__reacted--someone-else')}
            <MessageTimestamp
              i18n={i18n}
              isRelativeTime
              className="StoryViewsNRepliesModal__reply--timestamp"
              timestamp={reply.timestamp}
            />
          </div>
        </div>
        <Emojify text={reply.reactionEmoji} />
      </div>
    );
  }

  return (
    <div className="StoryViewsNRepliesModal__reply" data-id={id}>
      <Message
        {...MESSAGE_DEFAULT_PROPS}
        author={reply.author}
        bodyRanges={reply.bodyRanges}
        contactNameColor={reply.contactNameColor}
        containerElementRef={containerElementRef}
        bubbleColor={DEFAULT_BUBBLE_COLOR}
        conversationId={reply.conversationId}
        conversationTitle={reply.author.title}
        conversationType="group"
        deletedForEveryone={reply.deletedForEveryone}
        direction="incoming"
        displayLimit={displayLimit}
        getPreferredBadge={getPreferredBadge}
        i18n={i18n}
        platform={platform}
        id={reply.id}
        interactivity={MessageInteractivity.Normal}
        isSpoilerExpanded={isSpoilerExpanded}
        isSignalConversation={false}
        isVoiceMessagePlayed={false}
        messageExpanded={messageExpanded}
        readStatus={reply.readStatus}
        renderingContext="StoryViewsNRepliesModal"
        renderMenu={undefined}
        renderMessageContextMenu={renderMessageContextMenu}
        shouldCollapseAbove={shouldCollapseAbove}
        shouldCollapseBelow={shouldCollapseBelow}
        shouldHideMetadata={false}
        showContactModal={showContactModal}
        showSpoiler={showSpoiler}
        text={reply.body}
        isTargeted={false}
        isTargetedCounter={null}
        isTargetedSource={null}
        textDirection={TextDirection.Default}
        timestamp={reply.timestamp}
      />
    </div>
  );
}
