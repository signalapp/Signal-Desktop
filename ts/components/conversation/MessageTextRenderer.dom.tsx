// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo } from 'react';
import type { ReactElement, JSX } from 'react';
import classNames from 'classnames';
import lodash from 'lodash';

import { linkify, SUPPORTED_PROTOCOLS } from './Linkify.dom.tsx';
import type {
  BodyRangesForDisplayType,
  DisplayBodyRangeType,
  DisplayNode,
  HydratedBodyRangeMention,
} from '../../types/BodyRange.std.ts';
import {
  BodyRange,
  collapseRangesToDisplayNodes,
  groupContiguousSpoilers,
  removeHiddenLinks,
} from '../../types/BodyRange.std.ts';
import { AtMention } from './AtMention.dom.tsx';
import { isLinkSneaky } from '../../types/LinkPreview.std.ts';
import { Emojify } from './Emojify.dom.tsx';
import { AddNewLines } from './AddNewLines.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import type { FunJumboEmojiSize } from '../fun/FunEmoji.dom.tsx';
import { Emoji } from '@signalapp/emoji';

const { sortBy } = lodash;

export enum RenderLocation {
  ConversationList = 'ConversationList',
  Quote = 'Quote',
  MediaEditor = 'MediaEditor',
  PinnedMessagesBar = 'PinnedMessagesBar',
  SearchResult = 'SearchResult',
  StoryViewer = 'StoryViewer',
  Timeline = 'Timeline',
}

const RenderLocationClassNames: Record<RenderLocation, string> = {
  [RenderLocation.ConversationList]:
    'MessageTextRenderer__formatting--spoiler-ConversationList',
  [RenderLocation.Quote]: 'MessageTextRenderer__formatting--spoiler-Quote',
  [RenderLocation.MediaEditor]:
    'MessageTextRenderer__formatting--spoiler-MediaEditor',
  [RenderLocation.PinnedMessagesBar]:
    'MessageTextRenderer__formatting--spoiler-PinnedMessagesBar',
  [RenderLocation.SearchResult]:
    'MessageTextRenderer__formatting--spoiler-SearchResult',
  [RenderLocation.StoryViewer]:
    'MessageTextRenderer__formatting--spoiler-StoryViewer',
  [RenderLocation.Timeline]:
    'MessageTextRenderer__formatting--spoiler-Timeline',
};

type Props = {
  bodyRanges: BodyRangesForDisplayType;
  direction: 'incoming' | 'outgoing' | undefined;
  disableLinks: boolean;
  jumboEmojiSize: FunJumboEmojiSize | null;
  i18n: LocalizerType;
  isSpoilerExpanded: Record<number, boolean>;
  messageText: string;
  originalMessageText: string;
  onExpandSpoiler?: (data: Record<number, boolean>) => void;
  onMentionTrigger: (conversationId: string) => void;
  renderLocation: RenderLocation;
  // Sometimes we're passed a string with a suffix (like '...'); we won't process that
  textLength: number;
};

export function MessageTextRenderer({
  bodyRanges,
  direction,
  disableLinks,
  jumboEmojiSize,
  i18n,
  isSpoilerExpanded,
  messageText,
  onExpandSpoiler,
  onMentionTrigger,
  renderLocation,
  textLength,
  originalMessageText,
}: Props): JSX.Element {
  const finalNodes = useMemo(() => {
    const links = disableLinks
      ? []
      : extractLinks(originalMessageText, textLength);

    // We need mentions to come last; they can't have children for proper rendering
    const sortedRanges = sortBy(bodyRanges, range =>
      BodyRange.isMention(range) ? 1 : 0
    );

    // Prepare ranges (assign spoiler ids, drop ones that don't apply
    let spoilerCount = 0;
    const preparedRanges: Array<DisplayBodyRangeType> = [];
    // Collapsed spoilers and mentions don't show the original text
    const hiddenRanges: Array<DisplayBodyRangeType> = [];
    for (const range of sortedRanges) {
      if (
        BodyRange.isFormatting(range) &&
        range.style === BodyRange.Style.SPOILER
      ) {
        spoilerCount += 1;
        preparedRanges.push({ ...range, spoilerId: spoilerCount });
        if (!isSpoilerExpanded[spoilerCount]) {
          hiddenRanges.push(range);
        }
      } else if (range.start < textLength) {
        preparedRanges.push(range);
        if (BodyRange.isMention(range)) {
          hiddenRanges.push(range);
        }
      }
    }

    const nodes = collapseRangesToDisplayNodes(messageText, [
      ...removeHiddenLinks(links, hiddenRanges),
      ...preparedRanges,
    ]);

    // Group all contigusous spoilers to create one parent spoiler element in the DOM
    return groupContiguousSpoilers(nodes);
  }, [
    bodyRanges,
    disableLinks,
    isSpoilerExpanded,
    messageText,
    originalMessageText,
    textLength,
  ]);

  return (
    <>
      {finalNodes.map(node =>
        renderNode({
          direction,
          disableLinks,
          jumboEmojiSize,
          i18n,
          isInvisible: false,
          isSpoilerExpanded,
          node,
          renderLocation,
          onMentionTrigger,
          onExpandSpoiler,
        })
      )}
    </>
  );
}

function renderNode({
  direction,
  disableLinks,
  jumboEmojiSize,
  i18n,
  isInvisible,
  isSpoilerExpanded,
  node,
  onExpandSpoiler,
  onMentionTrigger,
  renderLocation,
}: {
  direction: 'incoming' | 'outgoing' | undefined;
  disableLinks: boolean;
  jumboEmojiSize: FunJumboEmojiSize | null;
  i18n: LocalizerType;
  isInvisible: boolean;
  isSpoilerExpanded: Record<number, boolean>;
  node: DisplayNode;
  onExpandSpoiler?: (data: Record<number, boolean>) => void;
  onMentionTrigger: ((conversationId: string) => void) | undefined;
  renderLocation: RenderLocation;
}): ReactElement {
  const key = node.start;

  if (node.isSpoiler && node.spoilerChildren?.length) {
    const isSpoilerHidden =
      node.isSpoiler && !isSpoilerExpanded[node.spoilerId || 0];
    const content = node.spoilerChildren?.map(spoilerNode =>
      renderNode({
        direction,
        disableLinks,
        jumboEmojiSize,
        i18n,
        isInvisible: isSpoilerHidden,
        isSpoilerExpanded,
        node: spoilerNode,
        renderLocation,
        onMentionTrigger,
        onExpandSpoiler,
      })
    );

    if (!isSpoilerHidden) {
      return (
        <span key={key} data-spoiler>
          {content}
        </span>
      );
    }

    return (
      // oxlint-disable-next-line jsx_a11y/no-static-element-interactions
      <span
        key={key}
        data-spoiler
        tabIndex={disableLinks ? undefined : 0}
        role={disableLinks ? undefined : 'button'}
        aria-label={i18n('icu:MessageTextRenderer--spoiler--label')}
        aria-expanded={false}
        className={classNames(
          'MessageTextRenderer__formatting--spoiler',
          RenderLocationClassNames[renderLocation],
          direction === 'incoming' &&
            'MessageTextRenderer__formatting--spoiler-incoming',
          direction === 'outgoing' &&
            'MessageTextRenderer__formatting--spoiler-outgoing',
          disableLinks
            ? 'MessageTextRenderer__formatting--spoiler--noninteractive'
            : null
        )}
        onClick={
          disableLinks
            ? undefined
            : event => {
                if (onExpandSpoiler) {
                  event.preventDefault();
                  event.stopPropagation();
                  onExpandSpoiler({
                    ...isSpoilerExpanded,
                    [node.spoilerId || 0]: true,
                  });
                }
              }
        }
        onKeyDown={
          disableLinks
            ? undefined
            : event => {
                if (event.key !== 'Enter' && event.key !== ' ') {
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                onExpandSpoiler?.({
                  ...isSpoilerExpanded,
                  [node.spoilerId || 0]: true,
                });
              }
        }
      >
        <span aria-hidden>{content}</span>
      </span>
    );
  }

  let content = renderMentions({
    direction,
    disableLinks,
    jumboEmojiSize,
    isInvisible,
    mentions: node.mentions,
    onMentionTrigger,
    node,
  });

  // We use separate elements for these because we want screenreaders to understand them
  if (node.isBold || node.isKeywordHighlight) {
    content = <strong>{content}</strong>;
  }
  if (node.isItalic) {
    content = <em>{content}</em>;
  }
  if (node.isStrikethrough) {
    content = <s>{content}</s>;
  }

  const formattingClasses = classNames(
    node.isMonospace ? 'MessageTextRenderer__formatting--monospace' : null,
    node.isKeywordHighlight
      ? 'MessageTextRenderer__formatting--keywordHighlight'
      : null,
    isInvisible ? 'MessageTextRenderer__formatting--invisible' : null
  );

  if (
    node.url &&
    SUPPORTED_PROTOCOLS.test(node.url) &&
    !isLinkSneaky(node.url)
  ) {
    return (
      <a
        key={key}
        className={formattingClasses}
        href={node.url}
        target="_blank"
        rel="noreferrer"
        data-monospace={node.isMonospace ? true : undefined}
      >
        {content}
      </a>
    );
  }

  return (
    <span
      key={key}
      className={formattingClasses}
      data-monospace={node.isMonospace ? true : undefined}
    >
      {content}
    </span>
  );
}

function renderMentions({
  direction,
  disableLinks,
  jumboEmojiSize,
  isInvisible,
  mentions,
  node,
  onMentionTrigger,
}: {
  direction: 'incoming' | 'outgoing' | undefined;
  disableLinks: boolean;
  jumboEmojiSize: FunJumboEmojiSize | null;
  isInvisible: boolean;
  mentions: ReadonlyArray<HydratedBodyRangeMention>;
  node: DisplayNode;
  onMentionTrigger: ((conversationId: string) => void) | undefined;
}): ReactElement {
  const result: Array<ReactElement> = [];
  const { text } = node;

  let offset = 0;

  for (const mention of mentions) {
    // collect any previous text
    if (mention.start > offset) {
      result.push(
        renderText({
          isInvisible,
          key: result.length.toString(),
          jumboEmojiSize,
          text: text.slice(offset, mention.start),
        })
      );
    }

    result.push(
      renderMention({
        isInvisible,
        key: result.length.toString(),
        conversationId: mention.conversationID,
        disableLinks,
        direction,
        name: mention.replacementText,
        node,
        onMentionTrigger,
      })
    );

    offset = mention.start + mention.length;
  }

  // collect any text after
  result.push(
    renderText({
      isInvisible,
      key: result.length.toString(),
      jumboEmojiSize,
      text: text.slice(offset, text.length),
    })
  );

  return <>{result}</>;
}

function renderMention({
  conversationId,
  direction,
  disableLinks,
  isInvisible,
  key,
  name,
  node,
  onMentionTrigger,
}: {
  conversationId: string;
  direction: 'incoming' | 'outgoing' | undefined;
  disableLinks: boolean;
  isInvisible: boolean;
  key: string;
  name: string;
  node: DisplayNode;
  onMentionTrigger: ((conversationId: string) => void) | undefined;
}): ReactElement {
  if (disableLinks) {
    return (
      <bdi key={key}>
        @
        <Emojify isInvisible={isInvisible} text={name} />
      </bdi>
    );
  }

  return (
    <AtMention
      key={key}
      id={conversationId}
      isInvisible={isInvisible}
      isStrikethrough={node.isStrikethrough}
      name={name}
      direction={direction}
      onClick={() => {
        if (onMentionTrigger) {
          onMentionTrigger(conversationId);
        }
      }}
      onKeyUp={e => {
        if (
          e.target === e.currentTarget &&
          e.key === 'Enter' &&
          onMentionTrigger
        ) {
          onMentionTrigger(conversationId);
        }
      }}
    />
  );
}
/** Render text that does not contain body ranges or is in between body ranges */
function renderText({
  text,
  jumboEmojiSize,
  isInvisible,
  key,
}: {
  text: string;
  jumboEmojiSize: FunJumboEmojiSize | null;
  isInvisible: boolean;
  key: string;
}) {
  return (
    <Emojify
      key={key}
      isInvisible={isInvisible}
      renderNonEmoji={({ text: innerText, key: innerKey }) => (
        <AddNewLines key={innerKey} text={innerText} />
      )}
      fontSizeOverride={jumboEmojiSize}
      text={text}
    />
  );
}

/** @testexport */
export function extractLinks(
  originalMessageText: string,
  displayedTextLength: number
): ReadonlyArray<BodyRange<{ url: string }>> {
  // to support emojis immediately before links
  // we replace emojis with a space for each byte
  const matches = linkify
    .match(Emoji.replaceEmojiWithSpaces(originalMessageText))
    // Only linkify links that are fully visible
    ?.filter(match => match.lastIndex <= displayedTextLength);

  if (matches == null) {
    return [];
  }

  return matches.map(match => {
    return {
      start: match.index,
      length: match.lastIndex - match.index,
      url: match.url,
    };
  });
}
