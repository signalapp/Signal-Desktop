// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useMemo, useCallback } from 'react';
import { useSelector } from 'react-redux';
import { ThemeType } from '../../types/Util.std.ts';
import { LinkPreviewSourceType } from '../../types/LinkPreview.std.ts';
import type { LinkPreviewDraftType } from '../../types/LinkPreview.std.ts';
import type {
  DraftBodyRanges,
  HydratedBodyRangesType,
} from '../../types/BodyRange.std.ts';
import type { StoryDraftAttachmentType } from '../../types/Stories.std.ts';
import type { StoryDistributionIdString } from '../../types/StoryDistributionId.std.ts';
import { StoryCreator } from '../../components/StoryCreator.dom.tsx';
import {
  getCandidateContactsForNewGroup,
  getConversationSelector,
  getGroupStories,
  getMe,
  getNonGroupStories,
  selectMostRecentActiveStoryTimestampByGroupOrDistributionList,
} from '../selectors/conversations.dom.ts';
import { getAllSignalConnections } from '../selectors/conversations-extra.dom.ts';
import { getDistributionListsWithMembers } from '../selectors/storyDistributionLists.dom.ts';
import {
  getIntl,
  getPlatform,
  getUserConversationId,
} from '../selectors/user.std.ts';
import { getAddStoryData } from '../selectors/stories.preload.ts';
import { getLinkPreview } from '../selectors/linkPreviews.std.ts';
import { getPreferredBadgeSelector } from '../selectors/badges.std.ts';
import {
  getEmojiSkinToneDefault,
  getHasSetMyStoriesPrivacy,
  getTextFormattingEnabled,
} from '../selectors/items.dom.ts';
import { imageToBlurHash } from '../../util/imageToBlurHash.dom.ts';
import { processAttachment } from '../../util/processAttachment.preload.ts';
import { hydrateRanges } from '../../util/BodyRange.node.ts';
import { useHydrateDraftLinkPreview } from '../../hooks/useHydrateDraftLinkPreview.std.ts';
import { useEmojisActions } from '../ducks/emojis.dom.ts';
import { useAudioPlayerActions } from '../ducks/audioPlayer.preload.ts';
import { useComposerActions } from '../ducks/composer.preload.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';
import { useLinkPreviewActions } from '../ducks/linkPreviews.preload.ts';
import { useStoriesActions } from '../ducks/stories.preload.ts';
import { useStoryDistributionListsActions } from '../ducks/storyDistributionLists.preload.ts';
import { useStickersActions } from '../ducks/stickers.preload.ts';

export type PropsType = {
  file?: File;
  onClose: () => unknown;
};

// The draft in redux is the last preview loaded, not necessarily the applied one
function getAppliedLinkPreview(
  draftAttachment: StoryDraftAttachmentType,
  linkPreview: LinkPreviewDraftType | undefined
): LinkPreviewDraftType | undefined {
  if (draftAttachment.type !== 'text') {
    return undefined;
  }
  if (linkPreview == null) {
    return undefined;
  }
  if (draftAttachment.attachment.preview?.url !== linkPreview.url) {
    return undefined;
  }
  return linkPreview;
}

export const SmartStoryCreator = memo(function SmartStoryCreator() {
  const { debouncedMaybeGrabLinkPreview } = useLinkPreviewActions();
  const {
    sendStoryModalOpenStateChanged,
    sendStoryMessage,
    verifyStoryListMembers,
    setAddStoryData,
  } = useStoriesActions();
  const { toggleGroupsForStorySend } = useConversationsActions();
  const {
    allowsRepliesChanged,
    createDistributionList,
    deleteDistributionList,
    hideMyStoriesFrom,
    removeMembersFromDistributionList,
    setMyStoriesToAllSignalConnections,
    updateStoryViewers,
  } = useStoryDistributionListsActions();
  const { toggleSignalConnectionsModal } = useGlobalModalActions();

  const conversationSelector = useSelector(getConversationSelector);
  const ourConversationId = useSelector(getUserConversationId);
  const candidateConversations = useSelector(getCandidateContactsForNewGroup);
  const distributionLists = useSelector(getDistributionListsWithMembers);
  const getPreferredBadge = useSelector(getPreferredBadgeSelector);
  const groupConversations = useSelector(getNonGroupStories);
  const groupStories = useSelector(getGroupStories);
  const hasSetMyStoriesPrivacy = useSelector(getHasSetMyStoriesPrivacy);
  const i18n = useSelector(getIntl);
  const linkPreviewForSource = useSelector(getLinkPreview);
  const me = useSelector(getMe);
  const signalConnections = useSelector(getAllSignalConnections);
  const mostRecentActiveStoryTimestampByGroupOrDistributionList = useSelector(
    selectMostRecentActiveStoryTimestampByGroupOrDistributionList
  );

  const addStoryData = useSelector(getAddStoryData);
  let file: File | undefined;
  const isSending = addStoryData?.sending || false;

  if (addStoryData?.type === 'Media') {
    // Note that the source type is ReadonlyDeep<File>, but browser APIs don't
    // support that. Hence the cast.
    file = addStoryData.file;
  }

  const emojiSkinToneDefault = useSelector(getEmojiSkinToneDefault);
  const { onUseEmoji } = useEmojisActions();
  const { pauseVoiceNotePlayer } = useAudioPlayerActions();
  const { onTextTooLong } = useComposerActions();
  const { markStickerAsFavorite } = useStickersActions();

  const isFormattingEnabled = useSelector(getTextFormattingEnabled);
  const platform = useSelector(getPlatform);

  const linkPreview = useMemo(() => {
    return linkPreviewForSource(LinkPreviewSourceType.StoryCreator);
  }, [linkPreviewForSource]);

  const linkPreviewForUI = useHydrateDraftLinkPreview(linkPreview);

  const convertDraftBodyRangesIntoHydrated = useCallback(
    (
      bodyRanges: DraftBodyRanges | undefined
    ): HydratedBodyRangesType | undefined => {
      return hydrateRanges(bodyRanges, conversationSelector);
    },
    [conversationSelector]
  );

  const onSend = useCallback(
    (
      listIds: Array<StoryDistributionIdString>,
      conversationIds: Array<string>,
      draftAttachment: StoryDraftAttachmentType,
      bodyRanges: DraftBodyRanges | undefined
    ) => {
      const appliedLinkPreview = getAppliedLinkPreview(
        draftAttachment,
        linkPreview
      );
      return sendStoryMessage(
        listIds,
        conversationIds,
        draftAttachment,
        appliedLinkPreview,
        bodyRanges
      );
    },
    [linkPreview, sendStoryMessage]
  );

  return (
    <StoryCreator
      candidateConversations={candidateConversations}
      convertDraftBodyRangesIntoHydrated={convertDraftBodyRangesIntoHydrated}
      debouncedMaybeGrabLinkPreview={debouncedMaybeGrabLinkPreview}
      distributionLists={distributionLists}
      file={file}
      getPreferredBadge={getPreferredBadge}
      groupConversations={groupConversations}
      groupStories={groupStories}
      hasFirstStoryPostExperience={!hasSetMyStoriesPrivacy}
      i18n={i18n}
      imageToBlurHash={imageToBlurHash}
      isFormattingEnabled={isFormattingEnabled}
      isSending={isSending}
      linkPreview={linkPreviewForUI}
      me={me}
      mostRecentActiveStoryTimestampByGroupOrDistributionList={
        mostRecentActiveStoryTimestampByGroupOrDistributionList
      }
      onClose={() => setAddStoryData(undefined)}
      onDeleteList={deleteDistributionList}
      onDistributionListCreated={createDistributionList}
      onHideMyStoriesFrom={hideMyStoriesFrom}
      onMarkStickerAsFavorite={markStickerAsFavorite}
      onMediaPlaybackStart={pauseVoiceNotePlayer}
      onSelectEmoji={onUseEmoji}
      onRemoveMembers={removeMembersFromDistributionList}
      onRepliesNReactionsChanged={allowsRepliesChanged}
      onSelectedStoryList={verifyStoryListMembers}
      onSend={onSend}
      onTextTooLong={onTextTooLong}
      onViewersUpdated={updateStoryViewers}
      ourConversationId={ourConversationId}
      platform={platform}
      processAttachment={processAttachment}
      sendStoryModalOpenStateChanged={sendStoryModalOpenStateChanged}
      setMyStoriesToAllSignalConnections={setMyStoriesToAllSignalConnections}
      signalConnections={signalConnections}
      sortedGroupMembers={null}
      emojiSkinToneDefault={emojiSkinToneDefault}
      theme={ThemeType.dark}
      toggleGroupsForStorySend={toggleGroupsForStorySend}
      toggleSignalConnectionsModal={toggleSignalConnectionsModal}
    />
  );
});
