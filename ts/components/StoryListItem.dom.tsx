// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';
import type {
  ConversationStoryType,
  StoryViewType,
} from '../types/Stories.std.ts';
import type { ConversationType } from '../state/ducks/conversations.preload.ts';
import type { LocalizerType, ThemeType } from '../types/Util.std.ts';
import type { PreferredBadgeSelectorType } from '../state/selectors/badges.preload.ts';
import type { ViewUserStoriesActionCreatorType } from '../state/ducks/stories.preload.ts';
import { Avatar, AvatarSize } from './Avatar.dom.tsx';
import { SIGNAL_ACI } from '../types/ReservedConversations.std.ts';
import { StoryViewTargetType, HasStories } from '../types/Stories.std.ts';

import { MessageTimestamp } from './conversation/MessageTimestamp.dom.tsx';
import { StoryImage } from './StoryImage.dom.tsx';
import { getAvatarColor } from '../types/Avatar.std.ts';
import { OfficialChatInlineBadge } from './conversation/OfficialChatInlineBadge.dom.tsx';
import { AxoConfirmDialog } from '../axo/dialogs/AxoConfirmDialog.dom.tsx';
import { AxoContextMenu } from '../axo/menus/AxoContextMenu.dom.tsx';

export type PropsType = Pick<ConversationStoryType, 'group' | 'isHidden'> & {
  conversationId: string;
  getPreferredBadge: PreferredBadgeSelectorType;
  hasReplies?: boolean;
  hasRepliesFromSelf?: boolean;
  i18n: LocalizerType;
  onGoToConversation: (conversationId: string) => unknown;
  onHideStory: (conversationId: string) => unknown;
  queueStoryDownload: (storyId: string) => unknown;
  onMediaPlaybackStart: () => void;
  story: StoryViewType;
  theme: ThemeType;
  viewUserStories: ViewUserStoriesActionCreatorType;
};

function StoryListItemAvatar({
  avatarPlaceholderGradient,
  avatarUrl,
  avatarStoryRing,
  badges,
  color,
  getPreferredBadge,
  i18n,
  profileName,
  title,
  theme,
}: Pick<
  ConversationType,
  'avatarPlaceholderGradient' | 'avatarUrl' | 'color' | 'profileName' | 'title'
> & {
  avatarStoryRing?: HasStories;
  badges?: ConversationType['badges'];
  getPreferredBadge: PreferredBadgeSelectorType;
  i18n: LocalizerType;
  theme: ThemeType;
}): JSX.Element {
  return (
    <Avatar
      avatarPlaceholderGradient={avatarPlaceholderGradient}
      avatarUrl={avatarUrl}
      badge={badges ? getPreferredBadge(badges) : undefined}
      color={getAvatarColor(color)}
      conversationType="direct"
      i18n={i18n}
      profileName={profileName}
      size={AvatarSize.FORTY_EIGHT}
      storyRing={avatarStoryRing}
      theme={theme}
      title={title}
    />
  );
}

export function StoryListItem({
  conversationId,
  getPreferredBadge,
  group,
  hasReplies,
  hasRepliesFromSelf,
  i18n,
  isHidden,
  onGoToConversation,
  onHideStory,
  onMediaPlaybackStart,
  queueStoryDownload,
  story,
  theme,
  viewUserStories,
}: PropsType): JSX.Element {
  const [hasConfirmHideStory, setHasConfirmHideStory] = useState(false);

  const { attachment, isUnread, sender, timestamp } = story;

  const { firstName, title } = sender;

  const isSignalOfficial = sender.serviceId === SIGNAL_ACI;

  let avatarStoryRing: HasStories | undefined;
  if (attachment) {
    avatarStoryRing = isUnread ? HasStories.Unread : HasStories.Read;
  }

  let repliesElement: JSX.Element | undefined;
  if (group === undefined && hasRepliesFromSelf) {
    repliesElement = <div className="StoryListItem__info--replies--self" />;
  } else if (group && (hasReplies || hasRepliesFromSelf)) {
    repliesElement = <div className="StoryListItem__info--replies--others" />;
  }

  return (
    <>
      <AxoContextMenu.Root>
        <AxoContextMenu.Trigger>
          <button
            type="button"
            className="StoryListItem__button"
            onClick={() => viewUserStories({ conversationId })}
          >
            <StoryListItemAvatar
              avatarStoryRing={avatarStoryRing}
              getPreferredBadge={getPreferredBadge}
              i18n={i18n}
              theme={theme}
              {...(group || sender)}
            />
            <div className="StoryListItem__info">
              <div className="StoryListItem__info--title">
                {group ? group.title : title}
                {isSignalOfficial && (
                  <>
                    &nbsp;
                    <OfficialChatInlineBadge />
                  </>
                )}
              </div>
              {!isSignalOfficial && (
                <MessageTimestamp
                  i18n={i18n}
                  isRelativeTime
                  className="StoryListItem__info--timestamp"
                  timestamp={timestamp}
                />
              )}
              {repliesElement}
            </div>

            <div className="StoryListItem__previews">
              <StoryImage
                attachment={attachment}
                firstName={firstName || title}
                i18n={i18n}
                isThumbnail
                label=""
                className="StoryListItem__previews--image"
                queueStoryDownload={queueStoryDownload}
                storyId={story.messageId}
                onMediaPlaybackStart={onMediaPlaybackStart}
              />
            </div>
          </button>
        </AxoContextMenu.Trigger>
        <AxoContextMenu.Content>
          {isHidden ? (
            <AxoContextMenu.Item
              symbol="check-circle"
              onSelect={() => onHideStory(conversationId)}
            >
              {i18n('icu:StoryListItem__unhide')}
            </AxoContextMenu.Item>
          ) : (
            <AxoContextMenu.Item
              symbol="x-circle"
              onSelect={() => setHasConfirmHideStory(true)}
            >
              {i18n('icu:StoryListItem__hide')}
            </AxoContextMenu.Item>
          )}
          {!isSignalOfficial && (
            <>
              <AxoContextMenu.Item
                symbol="info"
                onSelect={() =>
                  viewUserStories({
                    conversationId,
                    viewTarget: StoryViewTargetType.Details,
                  })
                }
              >
                {i18n('icu:StoryListItem__info')}
              </AxoContextMenu.Item>
              <AxoContextMenu.Item
                symbol="open"
                onSelect={() => onGoToConversation(conversationId)}
              >
                {i18n('icu:StoryListItem__go-to-chat')}
              </AxoContextMenu.Item>
            </>
          )}
        </AxoContextMenu.Content>
      </AxoContextMenu.Root>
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
          onClick={() => onHideStory(conversationId)}
        >
          {i18n('icu:StoryListItem__hide-modal--confirm')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
    </>
  );
}
