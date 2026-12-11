// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { FocusScope } from 'radix-ui/internal';
import type { UIEvent, JSX, KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from 'react';
import { tinykeys } from 'tinykeys';
import classNames from 'classnames';
import type { DraftBodyRanges } from '../types/BodyRange.std.ts';
import type { LocalizerType } from '../types/Util.std.ts';
import type {
  ConversationType,
  SaveAttachmentActionCreatorType,
} from '../state/ducks/conversations.preload.ts';
import type { PreferredBadgeSelectorType } from '../state/selectors/badges.std.ts';
import type { ReplyStateType, StoryViewType } from '../types/Stories.std.ts';
import type { StoryDistributionIdString } from '../types/StoryDistributionId.std.ts';
import type { ShowToastAction } from '../state/ducks/toast.dom.ts';
import type { ViewStoryActionCreatorType } from '../state/ducks/stories.preload.ts';
import { createLogger } from '../logging/log.std.ts';
import { AnimatedEmojiGalore } from './AnimatedEmojiGalore.dom.tsx';
import { Avatar, AvatarSize } from './Avatar.dom.tsx';
import { I18n } from './I18n.dom.tsx';
import { MessageTimestamp } from './conversation/MessageTimestamp.dom.tsx';
import { SendStatus } from '../messages/MessageSendState.std.ts';
import { Spinner } from './Spinner.dom.tsx';
import { StoryDetailsModal } from './StoryDetailsModal.dom.tsx';
import { StoryDistributionListName } from './StoryDistributionListName.dom.tsx';
import { StoryImage } from './StoryImage.dom.tsx';
import {
  ResolvedSendStatus,
  StoryViewDirectionType,
  StoryViewModeType,
  StoryViewTargetType,
} from '../types/Stories.std.ts';
import { StoryViewsNRepliesModal } from './StoryViewsNRepliesModal.dom.tsx';
import { ToastType } from '../types/Toast.std.ts';
import { getAvatarColor } from '../types/Avatar.std.ts';
import { getStoryBackground } from '../util/getStoryBackground.std.ts';
import { getStoryDuration } from '../util/getStoryDuration.dom.ts';
import { isVideoAttachment } from '../util/Attachment.std.ts';
import { graphemeAndLinkAwareSlice } from '../util/graphemeAndLinkAwareSlice.std.ts';
import { useEscapeHandling } from '../hooks/useEscapeHandling.dom.ts';
import { useRetryStorySend } from '../hooks/useRetryStorySend.dom.tsx';
import { resolveStorySendStatus } from '../util/resolveStorySendStatus.std.ts';
import { strictAssert } from '../util/assert.std.ts';
import { MessageBody } from './conversation/MessageBody.dom.tsx';
import { RenderLocation } from './conversation/MessageTextRenderer.dom.tsx';
import { arrow } from '../util/keyboard.dom.ts';
import { StoryProgressSegment } from './StoryProgressSegment.dom.tsx';
import type { FunEmojiSelection } from './fun/panels/FunPanelEmojis.dom.tsx';
import type { ContactModalStateType } from '../types/globalModals.std.ts';
import type { Emoji } from '@signalapp/emoji';
import { AxoConfirmDialog } from '@signalapp/axo/AxoConfirmDialog';
import { AxoDropdownMenu } from '@signalapp/axo/AxoDropdownMenu';
import { AxoIconButton } from '@signalapp/axo/AxoIconButton';
import { AxoTheme } from '@signalapp/axo/AxoTheme';

const log = createLogger('StoryViewer');

function renderStrong(parts: Array<JSX.Element | string>) {
  return <strong>{parts}</strong>;
}

export type PropsType = {
  currentIndex: number;
  deleteGroupStoryReply: (id: string) => void;
  deleteGroupStoryReplyForEveryone: (id: string) => void;
  deleteStoryForEveryone: (story: StoryViewType) => unknown;
  distributionList?: { id: StoryDistributionIdString; name: string };
  getPreferredBadge: PreferredBadgeSelectorType;
  group?: Pick<
    ConversationType,
    | 'acceptedMessageRequest'
    | 'avatarUrl'
    | 'color'
    | 'id'
    | 'name'
    | 'profileName'
    | 'sortedGroupMembers'
    | 'title'
    | 'left'
    | 'terminated'
  >;
  hasActiveCall?: boolean;
  hasAllStoriesUnmuted: boolean;
  hasViewReceiptSetting: boolean;
  i18n: LocalizerType;
  isFormattingEnabled: boolean;
  isInternalUser?: boolean;
  isSignalConversation?: boolean;
  isWindowActive: boolean;
  loadStoryReplies: (conversationId: string, messageId: string) => unknown;
  markStoryRead: (mId: string) => unknown;
  numStories: number;
  onGoToConversation: (conversationId: string) => unknown;
  onHideStory: (conversationId: string) => unknown;
  onTextTooLong: () => unknown;
  onReactToStory: (emoji: Emoji.Variant, story: StoryViewType) => unknown;
  onReplyToStory: (
    message: string,
    bodyRanges: DraftBodyRanges,
    timestamp: number,
    story: StoryViewType
  ) => unknown;
  onSelectEmoji: (emojiSelection: FunEmojiSelection) => unknown;
  onMediaPlaybackStart: () => void;
  ourConversationId: string | undefined;
  platform: string;
  preferredReactionEmoji: ReadonlyArray<Emoji.Variant>;
  queueStoryDownload: (storyId: string) => unknown;
  replyState?: ReplyStateType;
  retryMessageSend: (messageId: string) => unknown;
  saveAttachment: SaveAttachmentActionCreatorType;
  setHasAllStoriesUnmuted: (isUnmuted: boolean) => unknown;
  showContactModal: (payload: ContactModalStateType) => void;
  showToast: ShowToastAction;
  emojiSkinToneDefault: Emoji.SkinTone | null;
  story: StoryViewType;
  storyViewMode: StoryViewModeType;
  viewStory: ViewStoryActionCreatorType;
  viewTarget?: StoryViewTargetType;
};

const CAPTION_BUFFER = 20;
const CAPTION_INITIAL_LENGTH = 200;
const MOUSE_IDLE_TIME = 3000;

enum Arrow {
  None,
  Left,
  Right,
}

export function StoryViewer({
  currentIndex,
  deleteGroupStoryReply,
  deleteGroupStoryReplyForEveryone,
  deleteStoryForEveryone,
  distributionList,
  getPreferredBadge,
  group,
  hasActiveCall,
  hasAllStoriesUnmuted,
  hasViewReceiptSetting,
  i18n,
  isFormattingEnabled,
  isInternalUser,
  isSignalConversation,
  isWindowActive,
  loadStoryReplies,
  markStoryRead,
  numStories,
  onGoToConversation,
  onHideStory,
  onReactToStory,
  onReplyToStory,
  onTextTooLong,
  onSelectEmoji,
  onMediaPlaybackStart,
  ourConversationId,
  platform,
  preferredReactionEmoji,
  queueStoryDownload,
  replyState,
  retryMessageSend,
  saveAttachment,
  setHasAllStoriesUnmuted,
  showContactModal,
  showToast,
  emojiSkinToneDefault,
  story,
  storyViewMode,
  viewStory,
  viewTarget,
}: PropsType): JSX.Element {
  const [isShowingContextMenu, setIsShowingContextMenu] =
    useState<boolean>(false);
  const [storyDuration, setStoryDuration] = useState<number | undefined>();
  const [hasConfirmHideStory, setHasConfirmHideStory] = useState(false);
  const [reactionEmoji, setReactionEmoji] = useState<
    Emoji.Variant | undefined
  >();
  const [confirmDeleteStory, setConfirmDeleteStory] = useState<
    StoryViewType | undefined
  >();

  const {
    attachment,
    bodyRanges,
    canReply,
    isHidden,
    messageId,
    messageIdForLogging,
    sendState,
    timestamp,
  } = story;
  const { avatarUrl, color, isMe, firstName, profileName, title } =
    story.sender;

  const conversationId = group?.id || story.sender.id;

  const sendStatus = sendState ? resolveStorySendStatus(sendState) : undefined;
  const { hasAlert, renderAlert, setWasManuallyRetried, wasManuallyRetried } =
    useRetryStorySend(i18n, sendStatus);

  const [currentViewTarget, setCurrentViewTarget] = useState(
    viewTarget ?? null
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setCurrentViewTarget(viewTarget ?? null);
  }, [viewTarget]);

  const onClose = useCallback(() => {
    viewStory({
      closeViewer: true,
    });
  }, [viewStory]);

  const onEscape = useCallback(() => {
    if (currentViewTarget != null) {
      setCurrentViewTarget(null);
    } else {
      onClose();
    }
  }, [currentViewTarget, onClose]);

  useEscapeHandling(onEscape);

  // Caption related hooks
  const [hasExpandedCaption, setHasExpandedCaption] = useState<boolean>(false);
  const [isSpoilerExpanded, setIsSpoilerExpanded] = useState<
    Record<number, boolean>
  >({});

  const caption = useMemo(() => {
    const value = attachment?.caption;

    if (!value) {
      return;
    }

    if (hasExpandedCaption) {
      return { text: value, hasReadMore: false };
    }

    return graphemeAndLinkAwareSlice(
      value,
      CAPTION_INITIAL_LENGTH,
      CAPTION_BUFFER
    );
  }, [attachment?.caption, hasExpandedCaption]);

  // Reset expansion if messageId changes
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setHasExpandedCaption(false);
    setIsSpoilerExpanded({});
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    messageId,
  ]);

  // messageId is set as a dependency so that we can reset the story duration
  // when a new story is selected in case the same story (and same attachment)
  // are sequentially posted.
  useEffect(() => {
    let shouldCancel = false;
    void (async function hydrateStoryDuration() {
      if (!attachment) {
        return;
      }
      const duration = await getStoryDuration(attachment);
      if (shouldCancel) {
        return;
      }
      log.info('stories.setStoryDuration', {
        contentType: attachment.textAttachment
          ? 'text'
          : attachment.contentType,
        duration,
      });
      setStoryDuration(duration);
    })();

    return () => {
      shouldCancel = true;
    };
  }, [
    attachment,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    messageId,
  ]);

  // This guarantees that we'll have a valid ref to the animation when we need it
  strictAssert(currentIndex != null, "StoryViewer: currentIndex can't be null");

  const [pauseStory, setPauseStory] = useState(false);
  const [pressing, setPressing] = useState(false);
  const [longPress, setLongPress] = useState(false);

  useEffect(() => {
    let timer: NodeJS.Timeout | undefined;
    if (pressing) {
      timer = setTimeout(() => {
        setLongPress(true);
      }, 200);
    } else {
      // oxlint-disable-next-line react/set-state-in-effect
      setLongPress(false);
    }
    return () => {
      if (timer) {
        clearTimeout(timer);
      }
    };
  }, [pressing]);

  useEffect(() => {
    if (!isWindowActive) {
      // oxlint-disable-next-line react/set-state-in-effect
      setPauseStory(true);
    }
  }, [isWindowActive]);

  // Reset the stuff that pauses a story when you switch story views
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setConfirmDeleteStory(undefined);
    setHasConfirmHideStory(false);
    setHasExpandedCaption(false);
    setIsSpoilerExpanded({});
    setIsShowingContextMenu(false);
    setPauseStory(false);
    setStoryDuration(undefined);
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    story.messageId,
  ]);

  const alertElement = renderAlert();

  const shouldPauseViewing =
    storyDuration == null ||
    hasAlert ||
    Boolean(confirmDeleteStory) ||
    currentViewTarget != null ||
    hasActiveCall ||
    hasConfirmHideStory ||
    hasExpandedCaption ||
    isShowingContextMenu ||
    pauseStory ||
    Boolean(reactionEmoji) ||
    pressing;

  useEffect(() => {
    markStoryRead(messageId);
    log.info('stories.markStoryRead', { message: messageIdForLogging });
  }, [markStoryRead, messageId, messageIdForLogging]);

  const canFreelyNavigateStories =
    storyViewMode === StoryViewModeType.All ||
    storyViewMode === StoryViewModeType.Hidden ||
    storyViewMode === StoryViewModeType.MyStories ||
    storyViewMode === StoryViewModeType.Unread;

  const canNavigateLeft =
    (storyViewMode === StoryViewModeType.User && currentIndex > 0) ||
    canFreelyNavigateStories;

  const canNavigateRight =
    (storyViewMode === StoryViewModeType.User &&
      currentIndex < numStories - 1) ||
    canFreelyNavigateStories;

  function handleNavigatDirectionShortcut(
    event: KeyboardEvent,
    canNavigateInDirection: boolean,
    viewDirection: StoryViewDirectionType
  ) {
    if (currentViewTarget != null) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (!canNavigateInDirection) {
      return;
    }

    viewStory({
      storyId: story.messageId,
      storyViewMode,
      viewDirection,
    });
  }

  const onNavigateNextShortcut = useEffectEvent((event: KeyboardEvent) => {
    handleNavigatDirectionShortcut(
      event,
      canNavigateRight,
      StoryViewDirectionType.Next
    );
  });

  const onNavigatePrevShortcut = useEffectEvent((event: KeyboardEvent) => {
    handleNavigatDirectionShortcut(
      event,
      canNavigateLeft,
      StoryViewDirectionType.Previous
    );
  });

  useEffect(() => {
    return tinykeys(window, {
      [arrow('start')]: onNavigatePrevShortcut,
      [arrow('end')]: onNavigateNextShortcut,
    });
  }, []);

  const groupId = group?.id;
  const isGroupStory = Boolean(groupId);
  useEffect(() => {
    if (!groupId) {
      return;
    }
    loadStoryReplies(groupId, messageId);
  }, [groupId, loadStoryReplies, messageId]);

  const [arrowToShow, setArrowToShow] = useState<Arrow>(Arrow.None);

  useEffect(() => {
    if (arrowToShow === Arrow.None) {
      return;
    }

    let mouseMoveExpiration: number | undefined;
    let timer: NodeJS.Timeout | undefined;

    function updateLastMouseMove() {
      mouseMoveExpiration = Date.now() + MOUSE_IDLE_TIME;

      if (timer === undefined) {
        checkMouseIdle();
      }
    }

    function checkMouseIdle() {
      timer = undefined;

      if (mouseMoveExpiration === undefined) {
        return;
      }

      const remaining = mouseMoveExpiration - Date.now();
      if (remaining <= 0) {
        setArrowToShow(Arrow.None);
        return;
      }

      timer = setTimeout(checkMouseIdle, remaining);
    }

    document.addEventListener('mousemove', updateLastMouseMove);

    return () => {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      mouseMoveExpiration = undefined;
      timer = undefined;
      document.removeEventListener('mousemove', updateLastMouseMove);
    };
  }, [arrowToShow]);

  const replies =
    replyState && replyState.messageId === messageId ? replyState.replies : [];
  const views = sendState
    ? sendState.filter(({ status }) => status === SendStatus.Viewed)
    : [];
  const replyCount = replies.length;
  const viewCount = views.length;

  const hasAudio = isVideoAttachment(attachment);
  const isStoryMuted = !hasAllStoriesUnmuted || !hasAudio;

  let muteClassName: string;
  let muteAriaLabel: string;
  if (hasAudio) {
    muteAriaLabel = hasAllStoriesUnmuted
      ? i18n('icu:StoryViewer__mute')
      : i18n('icu:StoryViewer__unmute');

    muteClassName = hasAllStoriesUnmuted
      ? 'StoryViewer__mute'
      : 'StoryViewer__unmute';
  } else {
    muteAriaLabel = i18n('icu:Stories__toast--hasNoSound');
    muteClassName = 'StoryViewer__soundless';
  }

  const isSent = Boolean(sendState);

  let contextMenuItems: JSX.Element | undefined;

  if (isSent) {
    // TODO: DESKTOP-9943
    contextMenuItems = (
      <>
        <AxoDropdownMenu.Item
          symbol="info"
          onSelect={() => setCurrentViewTarget(StoryViewTargetType.Details)}
        >
          {i18n('icu:StoryListItem__info')}
        </AxoDropdownMenu.Item>
        <AxoDropdownMenu.Item
          symbol="trash"
          onSelect={() => setConfirmDeleteStory(story)}
        >
          {i18n('icu:StoryListItem__delete')}
        </AxoDropdownMenu.Item>
      </>
    );
  } else if (!isSignalConversation) {
    contextMenuItems = (
      <>
        <AxoDropdownMenu.Item
          symbol="info"
          onSelect={() => setCurrentViewTarget(StoryViewTargetType.Details)}
        >
          {i18n('icu:StoryListItem__info')}
        </AxoDropdownMenu.Item>
        {isHidden ? (
          <AxoDropdownMenu.Item
            symbol="check-circle"
            onSelect={() => onHideStory(conversationId)}
          >
            {i18n('icu:StoryListItem__unhide')}
          </AxoDropdownMenu.Item>
        ) : (
          <AxoDropdownMenu.Item
            symbol="x-circle"
            onSelect={() => setHasConfirmHideStory(true)}
          >
            {i18n('icu:StoryListItem__hide')}
          </AxoDropdownMenu.Item>
        )}
        <AxoDropdownMenu.Item
          symbol="open"
          onSelect={() => onGoToConversation(conversationId)}
        >
          {i18n('icu:StoryListItem__go-to-chat')}
        </AxoDropdownMenu.Item>
      </>
    );
  }

  function doRetryMessageSend() {
    if (wasManuallyRetried) {
      return;
    }

    if (
      sendStatus !== ResolvedSendStatus.Failed &&
      sendStatus !== ResolvedSendStatus.PartiallySent
    ) {
      return;
    }

    setWasManuallyRetried(true);
    retryMessageSend(messageId);
  }

  function isDescendentEvent(event: UIEvent) {
    // Can occur when the user clicks on the overlay of an open modal
    return event.currentTarget.contains(event.target as Node);
  }

  // .StoryViewer has events to pause the story, but certain elements it
  // contains should not trigger that behavior.
  const stopPauseBubblingProps = {
    onMouseDown: (event: UIEvent) => event.stopPropagation(),
    onKeyDown: (event: ReactKeyboardEvent) => {
      // Let Escape reach useEscapeHandling so it can close the viewer
      if (event.key !== 'Escape') {
        event.stopPropagation();
      }
    },
  };

  return (
    // Untrapped while the legacy replies modal (not a Radix layer) is open
    <FocusScope.Root asChild trapped={currentViewTarget == null} loop>
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        tabIndex={0}
        onMouseDown={event => {
          if (isDescendentEvent(event)) {
            setPressing(true);
          }
        }}
        onDragStart={() => setPressing(false)}
        onMouseUp={() => setPressing(false)}
        onKeyDown={event => {
          if (isDescendentEvent(event) && event.code === 'Space') {
            setPressing(true);
          }
        }}
        onKeyUp={event => {
          if (event.code === 'Space') {
            setPressing(false);
          }
        }}
      >
        {alertElement}
        <div
          className="StoryViewer__overlay"
          style={{ background: getStoryBackground(attachment) }}
        />
        <div className="StoryViewer__content">
          {canNavigateLeft && (
            <button
              aria-label={i18n('icu:back')}
              className={classNames(
                'StoryViewer__arrow StoryViewer__arrow--left',
                {
                  'StoryViewer__arrow--visible': arrowToShow === Arrow.Left,
                }
              )}
              onClick={() =>
                viewStory({
                  storyId: story.messageId,
                  storyViewMode,
                  viewDirection: StoryViewDirectionType.Previous,
                })
              }
              onMouseMove={() => setArrowToShow(Arrow.Left)}
              type="button"
            />
          )}
          <div className="StoryViewer__protection StoryViewer__protection--top" />
          <div
            className="StoryViewer__container"
            onDoubleClick={() =>
              setCurrentViewTarget(StoryViewTargetType.Replies)
            }
          >
            <StoryImage
              attachment={attachment}
              firstName={firstName || title}
              isMe={isMe}
              i18n={i18n}
              isPaused={shouldPauseViewing}
              isMuted={isStoryMuted}
              label={i18n('icu:lightboxImageAlt')}
              className="StoryViewer__story"
              queueStoryDownload={queueStoryDownload}
              storyId={messageId}
              onMediaPlaybackStart={onMediaPlaybackStart}
            >
              {reactionEmoji && (
                <div className="StoryViewer__animated-emojis">
                  <AnimatedEmojiGalore
                    emoji={reactionEmoji}
                    onAnimationEnd={() => {
                      setReactionEmoji(undefined);
                    }}
                  />
                </div>
              )}
            </StoryImage>
            {hasExpandedCaption && (
              <button
                aria-label={i18n('icu:close-popup')}
                onClick={() => setHasExpandedCaption(false)}
                type="button"
              />
            )}
          </div>

          <div
            className={classNames(
              'StoryViewer__protection',
              'StoryViewer__protection--bottom',
              {
                'StoryViewer__protection--has-caption': caption != null,
              }
            )}
          />

          {hasExpandedCaption && (
            <div className="StoryViewer__protection StoryViewer__protection--whole" />
          )}

          {canNavigateRight && (
            <button
              aria-label={i18n('icu:forward')}
              className={classNames(
                'StoryViewer__arrow StoryViewer__arrow--right',
                {
                  'StoryViewer__arrow--visible': arrowToShow === Arrow.Right,
                }
              )}
              onClick={() =>
                viewStory({
                  storyId: story.messageId,
                  storyViewMode,
                  viewDirection: StoryViewDirectionType.Next,
                })
              }
              onMouseMove={() => setArrowToShow(Arrow.Right)}
              type="button"
            />
          )}

          <div className="StoryViewer__meta">
            {caption && (
              <div
                className={classNames('StoryViewer__caption', {
                  'StoryViewer__caption--expanded': hasExpandedCaption,
                })}
              >
                <MessageBody
                  bodyRanges={bodyRanges}
                  i18n={i18n}
                  isSpoilerExpanded={isSpoilerExpanded}
                  onExpandSpoiler={data => setIsSpoilerExpanded(data)}
                  renderLocation={RenderLocation.StoryViewer}
                  text={caption.text}
                  originalText={caption.text}
                />
                {caption.hasReadMore && !hasExpandedCaption && (
                  <button
                    className="MessageBody__read-more"
                    onClick={() => {
                      setHasExpandedCaption(true);
                    }}
                    onKeyDown={(ev: ReactKeyboardEvent) => {
                      if (ev.key === 'Space' || ev.key === 'Enter') {
                        setHasExpandedCaption(true);
                      }
                    }}
                    type="button"
                  >
                    ...
                    {i18n('icu:MessageBody--read-more')}
                  </button>
                )}
              </div>
            )}
            <div className="StoryViewer__meta__playback-bar">
              <div className="StoryViewer__meta__playback-bar__container">
                <Avatar
                  avatarUrl={avatarUrl}
                  badge={undefined}
                  color={getAvatarColor(color)}
                  conversationType="direct"
                  i18n={i18n}
                  profileName={profileName}
                  size={AvatarSize.TWENTY_EIGHT}
                  title={title}
                />
                {group && (
                  <Avatar
                    avatarUrl={group.avatarUrl}
                    badge={undefined}
                    className="StoryViewer__meta--group-avatar"
                    color={getAvatarColor(group.color)}
                    conversationType="group"
                    i18n={i18n}
                    profileName={group.profileName}
                    size={AvatarSize.TWENTY_EIGHT}
                    title={group.title}
                  />
                )}
                <div className="StoryViewer__meta--title-container">
                  <div className="StoryViewer__meta--title">
                    {(group &&
                      i18n('icu:Stories__from-to-group', {
                        name: isMe ? i18n('icu:you') : title,
                        group: group.title,
                      })) ||
                      (isMe ? i18n('icu:you') : title)}
                  </div>
                  <MessageTimestamp
                    i18n={i18n}
                    isRelativeTime
                    className="StoryViewer__meta--timestamp"
                    timestamp={timestamp}
                  />
                  {distributionList && (
                    <div className="StoryViewer__meta__list">
                      <StoryDistributionListName
                        id={distributionList.id}
                        name={distributionList.name}
                        i18n={i18n}
                      />
                    </div>
                  )}
                </div>
              </div>
              <div
                className="StoryViewer__meta__playback-controls"
                {...stopPauseBubblingProps}
              >
                <button
                  aria-label={
                    pauseStory || longPress
                      ? i18n('icu:StoryViewer__play')
                      : i18n('icu:StoryViewer__pause')
                  }
                  className={
                    pauseStory || longPress
                      ? 'StoryViewer__play'
                      : 'StoryViewer__pause'
                  }
                  onClick={() => setPauseStory(!pauseStory)}
                  type="button"
                />
                <button
                  aria-label={muteAriaLabel}
                  className={muteClassName}
                  onClick={
                    hasAudio
                      ? () => setHasAllStoriesUnmuted(!hasAllStoriesUnmuted)
                      : () => showToast({ toastType: ToastType.StoryMuted })
                  }
                  type="button"
                />
                {contextMenuItems && (
                  <AxoTheme.Override theme="force-dark">
                    <AxoDropdownMenu.Root
                      open={isShowingContextMenu}
                      onOpenChange={setIsShowingContextMenu}
                    >
                      <AxoDropdownMenu.Trigger>
                        <AxoIconButton.Root
                          variant="implied-secondary"
                          size="sm"
                          symbol="more"
                          label={i18n('icu:MyStories__more')}
                        />
                      </AxoDropdownMenu.Trigger>
                      <AxoDropdownMenu.Content>
                        {contextMenuItems}
                      </AxoDropdownMenu.Content>
                    </AxoDropdownMenu.Root>
                  </AxoTheme.Override>
                )}
              </div>
            </div>
            <div className="StoryViewer__progress" {...stopPauseBubblingProps}>
              {Array.from(Array(numStories), (_, index) => (
                <StoryProgressSegment
                  key={`${story.messageId}-${index}-${currentIndex}`}
                  index={index}
                  currentIndex={currentIndex}
                  duration={storyDuration ?? null}
                  playing={!shouldPauseViewing}
                  onFinish={() => {
                    viewStory({
                      storyId: story.messageId,
                      storyViewMode,
                      viewDirection: StoryViewDirectionType.Next,
                    });
                  }}
                />
              ))}
            </div>
            <div className="StoryViewer__actions" {...stopPauseBubblingProps}>
              {sendStatus === ResolvedSendStatus.Failed &&
                !wasManuallyRetried && (
                  <button
                    className="StoryViewer__actions__failed"
                    onClick={doRetryMessageSend}
                    type="button"
                  >
                    {i18n('icu:StoryViewer__failed')}
                  </button>
                )}
              {sendStatus === ResolvedSendStatus.PartiallySent &&
                !wasManuallyRetried && (
                  <button
                    className="StoryViewer__actions__failed"
                    onClick={doRetryMessageSend}
                    type="button"
                  >
                    {i18n('icu:StoryViewer__partial-fail')}
                  </button>
                )}
              {sendStatus === ResolvedSendStatus.Sending && (
                <div className="StoryViewer__sending">
                  <Spinner svgSize="small" />
                  {i18n('icu:StoryViewer__sending')}
                </div>
              )}
              {(canReply ||
                (isSent && sendStatus === ResolvedSendStatus.Sent)) && (
                <button
                  className="StoryViewer__reply"
                  onClick={() =>
                    setCurrentViewTarget(StoryViewTargetType.Replies)
                  }
                  tabIndex={0}
                  type="button"
                >
                  {isSent || replyCount > 0 ? (
                    <span className="StoryViewer__reply__chevron">
                      <span>
                        {isSent && !hasViewReceiptSetting && !replyCount && (
                          <>{i18n('icu:StoryViewer__views-off')}</>
                        )}
                        {isSent && hasViewReceiptSetting && (
                          <I18n
                            i18n={i18n}
                            id="icu:MyStories__views--strong"
                            components={{
                              views: viewCount,
                              strong: renderStrong,
                            }}
                          />
                        )}
                        {(isSent || viewCount > 0) && replyCount > 0 && ' '}
                        {replyCount > 0 && (
                          <I18n
                            i18n={i18n}
                            id="icu:MyStories__replies"
                            components={{ replyCount, strong: renderStrong }}
                          />
                        )}
                      </span>
                    </span>
                  ) : null}
                  {!isSent && !replyCount && (
                    <span className="StoryViewer__reply__arrow">
                      {isGroupStory
                        ? i18n('icu:StoryViewer__reply-group')
                        : i18n('icu:StoryViewer__reply')}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>
          <button
            aria-label={i18n('icu:close')}
            className="StoryViewer__close-button"
            onClick={onClose}
            tabIndex={0}
            type="button"
          />
        </div>
        {currentViewTarget === StoryViewTargetType.Details && (
          <StoryDetailsModal
            attachment={attachment}
            getPreferredBadge={getPreferredBadge}
            i18n={i18n}
            isInternalUser={isInternalUser}
            onClose={() => setCurrentViewTarget(null)}
            saveAttachment={saveAttachment}
            sender={story.sender}
            sendState={sendState}
            timestamp={timestamp}
            expirationTimestamp={story.expirationTimestamp}
          />
        )}
        {(currentViewTarget === StoryViewTargetType.Replies ||
          currentViewTarget === StoryViewTargetType.Views) && (
          <StoryViewsNRepliesModal
            authorTitle={firstName || title}
            canReply={Boolean(canReply)}
            getPreferredBadge={getPreferredBadge}
            hasViewReceiptSetting={hasViewReceiptSetting}
            hasViewsCapability={isSent}
            i18n={i18n}
            platform={platform}
            isFormattingEnabled={isFormattingEnabled}
            isInternalUser={isInternalUser}
            group={group}
            onClose={() => setCurrentViewTarget(null)}
            onReact={emoji => {
              onReactToStory(emoji, story);
              if (!isGroupStory) {
                showToast({ toastType: ToastType.StoryReact });
              }
              setReactionEmoji(emoji);
            }}
            onReply={(message, replyBodyRanges, replyTimestamp) => {
              if (!isGroupStory) {
                setCurrentViewTarget(null);
                showToast({ toastType: ToastType.StoryReply });
              }
              onReplyToStory(message, replyBodyRanges, replyTimestamp, story);
            }}
            onTextTooLong={onTextTooLong}
            onSelectEmoji={onSelectEmoji}
            ourConversationId={ourConversationId}
            preferredReactionEmoji={preferredReactionEmoji}
            replies={replies}
            showContactModal={showContactModal}
            emojiSkinToneDefault={emojiSkinToneDefault}
            sortedGroupMembers={group?.sortedGroupMembers}
            views={views}
            viewTarget={currentViewTarget}
            onChangeViewTarget={setCurrentViewTarget}
            deleteGroupStoryReply={deleteGroupStoryReply}
            deleteGroupStoryReplyForEveryone={deleteGroupStoryReplyForEveryone}
          />
        )}

        <AxoConfirmDialog.Root
          open={hasConfirmHideStory}
          onOpenChange={setHasConfirmHideStory}
          // @ts-expect-error ConfirmationDialog migration: Needs title
          title={null}
          description={i18n('icu:StoryListItem__hide-modal--body', {
            name: firstName ?? '',
          })}
        >
          <AxoConfirmDialog.Cancel />
          <AxoConfirmDialog.Action
            variant="strong-primary"
            onClick={() => {
              onHideStory(conversationId);
              onClose();
            }}
          >
            {i18n('icu:StoryListItem__hide-modal--confirm')}
          </AxoConfirmDialog.Action>
        </AxoConfirmDialog.Root>

        <AxoConfirmDialog.Root
          open={confirmDeleteStory != null}
          onOpenChange={() => setConfirmDeleteStory(undefined)}
          // @ts-expect-error ConfirmationDialog migration: Needs title
          title={null}
          description={
            group?.terminated
              ? i18n('icu:MyStories__delete-group-story-for-me')
              : i18n('icu:MyStories__delete')
          }
        >
          <AxoConfirmDialog.Cancel />
          <AxoConfirmDialog.Action
            variant="strong-destructive"
            onClick={() => {
              strictAssert(
                confirmDeleteStory != null,
                'Missing confirmDeleteStory'
              );
              deleteStoryForEveryone(confirmDeleteStory);
            }}
          >
            {i18n('icu:delete')}
          </AxoConfirmDialog.Action>
        </AxoConfirmDialog.Root>
      </div>
    </FocusScope.Root>
  );
}
