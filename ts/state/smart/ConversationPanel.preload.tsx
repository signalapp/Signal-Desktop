// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { MutableRefObject, JSX } from 'react';
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useSelector } from 'react-redux';
import classNames from 'classnames';
import type { PanelArgsType } from '../../types/Panels.std.ts';
import { createLogger } from '../../logging/log.std.ts';
import { PanelType } from '../../types/Panels.std.ts';
import { toLogFormat } from '../../types/errors.std.ts';
import { SmartAllMedia } from './AllMedia.preload.tsx';
import { SmartAllMediaHeader } from './AllMediaHeader.preload.tsx';
import { SmartChatColorPicker } from './ChatColorPicker.preload.tsx';
import { SmartContactDetail } from './ContactDetail.preload.tsx';
import { SmartConversationDetails } from './ConversationDetails.preload.tsx';
import { SmartConversationNotificationsSettings } from './ConversationNotificationsSettings.preload.tsx';
import { SmartWhileMutedSettings } from './WhileMutedSettings.preload.tsx';
import { SmartGV1Members } from './GV1Members.preload.tsx';
import { SmartGroupLinkManagement } from './GroupLinkManagement.preload.tsx';
import { SmartGroupV2Permissions } from './GroupV2Permissions.preload.tsx';
import { SmartMessageDetail } from './MessageDetail.preload.tsx';
import { SmartPendingInvites } from './PendingInvites.preload.tsx';
import { SmartStickerManager } from './StickerManager.preload.tsx';
import { getConversationTitleForPanelType } from '../../util/getConversationTitleForPanelType.std.ts';
import { getIntl } from '../selectors/user.std.ts';
import {
  getPanelInformation,
  getWasPanelAnimated,
} from '../selectors/nav.std.ts';
import { focusableSelector } from '../../util/focusableSelectors.std.ts';
import { missingCaseError } from '../../util/missingCaseError.std.ts';
import { useReducedMotion } from '../../hooks/useReducedMotion.dom.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { SmartPinnedMessagesPanel } from './PinnedMessagesPanel.preload.tsx';
import { SmartScheduledMessagesPanel } from './ScheduledMessagesPanel.preload.tsx';
import { SmartMiniPlayer } from './MiniPlayer.preload.tsx';
import { SmartGroupMemberLabelEditor } from './GroupMemberLabelEditor.preload.tsx';
import { useNavActions } from '../ducks/nav.std.ts';
import { ErrorBoundary } from '../../components/ErrorBoundary.dom.tsx';
import { SmartStickerManagerHeader } from './StickerManagerHeader.preload.tsx';

const log = createLogger('ConversationPanel');

const ANIMATION_CONFIG = {
  duration: 350,
  easing: 'cubic-bezier(0.17, 0.17, 0, 1)',
  fill: 'forwards' as const,
};

type AnimationProps<T> = {
  ref: MutableRefObject<HTMLDivElement | null>;
  keyframes: Array<T>;
};

function doAnimate({
  onAnimationStarted,
  onAnimationDone,
  overlay,
  panel,
}: {
  isRTL: boolean;
  onAnimationStarted: () => unknown;
  onAnimationDone: () => unknown;
  overlay: AnimationProps<{ backgroundColor: string }>;
  panel: AnimationProps<
    { transform: string } | { left: string } | { right: string }
  >;
}) {
  const animateNode = panel.ref.current;
  if (!animateNode) {
    return;
  }

  const overlayAnimation = overlay.ref.current?.animate(overlay.keyframes, {
    ...ANIMATION_CONFIG,
    id: 'panel-animation-overlay',
  });

  const animation = animateNode.animate(panel.keyframes, {
    ...ANIMATION_CONFIG,
    id: 'panel-animation',
  });

  onAnimationStarted();

  function onFinish() {
    onAnimationDone();
  }

  animation.addEventListener('finish', onFinish);

  return () => {
    overlayAnimation?.cancel();
    animation.removeEventListener('finish', onFinish);
    animation.cancel();
  };
}

export const ConversationPanel = memo(function ConversationPanel({
  conversationId,
}: {
  conversationId: string;
}) {
  const panelInformation = useSelector(getPanelInformation);
  const { panelAnimationDone, panelAnimationStarted } = useNavActions();

  const animateRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const prefersReducedMotion = useReducedMotion();

  const i18n = useSelector(getIntl);
  const isRTL = i18n.getLocaleDirection() === 'rtl';

  const wasAnimated = useSelector(getWasPanelAnimated);

  const [lastPanelDoneAnimating, setLastPanelDoneAnimating] =
    useState<PanelArgsType | null>(null);

  const wasAnimatedRef = useRef(wasAnimated);
  useEffect(() => {
    wasAnimatedRef.current = wasAnimated;
  }, [wasAnimated]);

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect
    setLastPanelDoneAnimating(null);
  }, [
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    panelInformation?.prevPanel,
  ]);

  const onAnimationDone = useCallback(
    (panel: PanelArgsType | null) => {
      setLastPanelDoneAnimating(panel);
      panelAnimationDone();
    },
    [panelAnimationDone]
  );

  useEffect(() => {
    if (prefersReducedMotion || wasAnimatedRef.current) {
      onAnimationDone(panelInformation?.prevPanel ?? null);
      return;
    }

    if (panelInformation?.direction === 'pop') {
      return doAnimate({
        isRTL,
        onAnimationDone: () => {
          onAnimationDone(panelInformation?.prevPanel ?? null);
        },
        onAnimationStarted: panelAnimationStarted,
        overlay: {
          ref: overlayRef,
          keyframes: [
            { backgroundColor: 'rgba(0, 0, 0, 0.2)' },
            { backgroundColor: 'rgba(0, 0, 0, 0)' },
          ],
        },
        panel: {
          ref: animateRef,
          keyframes: [
            { transform: 'translateX(0%)' },
            { transform: isRTL ? 'translateX(-100%)' : 'translateX(100%)' },
          ],
        },
      });
    }

    if (panelInformation?.direction === 'push') {
      return doAnimate({
        isRTL,
        onAnimationDone: () => {
          onAnimationDone(panelInformation?.prevPanel ?? null);
        },
        onAnimationStarted: panelAnimationStarted,
        overlay: {
          ref: overlayRef,
          keyframes: [
            { backgroundColor: 'rgba(0, 0, 0, 0)' },
            { backgroundColor: 'rgba(0, 0, 0, 0.2)' },
          ],
        },
        panel: {
          ref: animateRef,
          keyframes: [
            // Note that we can't use translateX here because it breaks
            // gradients for the message in message details screen.
            // See: https://issues.chromium.org/issues/327027598
            isRTL ? { right: '100%' } : { left: '100%' },
            isRTL ? { right: '0' } : { left: '0' },
          ],
        },
      });
    }

    return undefined;
  }, [
    isRTL,
    onAnimationDone,
    panelAnimationStarted,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    panelInformation?.currPanel,
    panelInformation?.direction,
    panelInformation?.prevPanel,
    prefersReducedMotion,
  ]);

  if (!panelInformation) {
    return null;
  }

  const {
    currPanel: activePanel,
    direction,
    leafPanelOnly,
    prevPanel,
  } = panelInformation;

  if (!direction) {
    return null;
  }

  if (direction === 'pop') {
    return (
      <>
        {activePanel && (
          <PanelContainer
            key={getPanelKey(activePanel)}
            conversationId={conversationId}
            isActive
            panel={activePanel}
          />
        )}
        {lastPanelDoneAnimating !== prevPanel && (
          <div
            key="overlay"
            className="ConversationPanel__overlay"
            ref={overlayRef}
          />
        )}
        {prevPanel && lastPanelDoneAnimating !== prevPanel && (
          <PanelContainer
            key={getPanelKey(prevPanel)}
            conversationId={conversationId}
            isActive={false}
            panel={prevPanel}
            ref={animateRef}
          />
        )}
      </>
    );
  }

  if (direction === 'push' && activePanel) {
    return (
      <>
        {!leafPanelOnly &&
          lastPanelDoneAnimating !== prevPanel &&
          prevPanel && (
            <PanelContainer
              isActive={false}
              conversationId={conversationId}
              panel={prevPanel}
              key={getPanelKey(prevPanel)}
            />
          )}
        <div
          key="overlay"
          className="ConversationPanel__overlay"
          ref={overlayRef}
        />
        <PanelContainer
          key={getPanelKey(activePanel)}
          conversationId={conversationId}
          isActive
          panel={activePanel}
          ref={animateRef}
        />
      </>
    );
  }

  return null;
});

type PanelPropsType = {
  conversationId: string;
  isActive: boolean;
  panel: PanelArgsType;
};

const PanelContainer = forwardRef<HTMLDivElement, PanelPropsType>(
  function PanelContainerInner(
    { conversationId, isActive, panel },
    ref
  ): JSX.Element {
    const i18n = useSelector(getIntl);
    const { popPanelForConversation } = useNavActions();
    const conversationTitle = getConversationTitleForPanelType(
      i18n,
      panel.type
    );

    let info: JSX.Element | undefined;
    if (panel.type === PanelType.AllMedia) {
      info = <SmartAllMediaHeader />;
    } else if (panel.type === PanelType.StickerManager) {
      info = <SmartStickerManagerHeader />;
    } else if (conversationTitle != null) {
      info = (
        <div className="ConversationPanel__header__info">
          <div className="ConversationPanel__header__info__title">
            {conversationTitle}
          </div>
        </div>
      );
    }

    const focusRef = useRef<HTMLDivElement | null>(null);
    useEffect(() => {
      if (!isActive) {
        return;
      }

      if (panel.type === PanelType.GroupMemberLabelEditor) {
        return;
      }

      const focusNode = focusRef.current;
      if (!focusNode) {
        return;
      }

      const elements =
        focusNode.querySelectorAll<HTMLElement>(focusableSelector);
      if (!elements.length) {
        return;
      }
      elements[0]?.focus();
    }, [isActive, panel]);

    return (
      <div className="ConversationPanel" ref={ref}>
        <div className="ConversationPanel__header">
          <button
            aria-label={i18n('icu:goBack')}
            className="ConversationPanel__header__back-button"
            onClick={popPanelForConversation}
            type="button"
          />
          {info}
        </div>
        <SmartMiniPlayer shouldFlow />
        <div
          className={classNames(
            'ConversationPanel__body',
            panel.type !== PanelType.PinnedMessages &&
              panel.type !== PanelType.AllMedia &&
              panel.type !== PanelType.GroupMemberLabelEditor &&
              'ConversationPanel__body--padding'
          )}
          ref={focusRef}
        >
          <PanelElement
            isActive={isActive}
            conversationId={conversationId}
            panel={panel}
          />
        </div>
      </div>
    );
  }
);

function PanelElement({
  conversationId,
  isActive,
  panel,
}: PanelPropsType): JSX.Element | null {
  if (panel.type === PanelType.AllMedia) {
    return <SmartAllMedia conversationId={conversationId} />;
  }

  if (panel.type === PanelType.ChatColorEditor) {
    return <SmartChatColorPicker conversationId={conversationId} />;
  }

  if (panel.type === PanelType.ContactDetails) {
    const { messageId } = panel.args;

    return <SmartContactDetail messageId={messageId} />;
  }

  if (panel.type === PanelType.ConversationDetails) {
    return <SmartConversationDetails conversationId={conversationId} />;
  }

  if (panel.type === PanelType.GroupInvites) {
    return (
      <SmartPendingInvites
        conversationId={conversationId}
        ourAci={itemStorage.user.getCheckedAci()}
      />
    );
  }

  if (panel.type === PanelType.GroupLinkManagement) {
    return <SmartGroupLinkManagement conversationId={conversationId} />;
  }

  if (panel.type === PanelType.GroupMemberLabelEditor) {
    return (
      <SmartGroupMemberLabelEditor
        conversationId={conversationId}
        isActive={isActive}
      />
    );
  }

  if (panel.type === PanelType.GroupPermissions) {
    return <SmartGroupV2Permissions conversationId={conversationId} />;
  }

  if (panel.type === PanelType.GroupV1Members) {
    return <SmartGV1Members conversationId={conversationId} />;
  }

  if (panel.type === PanelType.MessageDetails) {
    const { messageId } = panel.args;

    return <SmartMessageDetail messageId={messageId} />;
  }

  if (panel.type === PanelType.NotificationSettings) {
    return (
      <SmartConversationNotificationsSettings conversationId={conversationId} />
    );
  }

  if (panel.type === PanelType.PinnedMessages) {
    return <SmartPinnedMessagesPanel conversationId={conversationId} />;
  }

  if (panel.type === PanelType.ScheduledMessages) {
    return <SmartScheduledMessagesPanel conversationId={conversationId} />;
  }

  if (panel.type === PanelType.StickerManager) {
    return (
      <ErrorBoundary name="StickerManager">
        <SmartStickerManager />
      </ErrorBoundary>
    );
  }

  if (panel.type === PanelType.WhileMuted) {
    return <SmartWhileMutedSettings conversationId={conversationId} />;
  }

  log.warn(toLogFormat(missingCaseError(panel.type)));
  return null;
}

function getPanelKey(panel: PanelArgsType): string {
  switch (panel.type) {
    case PanelType.AllMedia:
    case PanelType.ChatColorEditor:
    case PanelType.ConversationDetails:
    case PanelType.GroupInvites:
    case PanelType.GroupLinkManagement:
    case PanelType.GroupPermissions:
    case PanelType.GroupV1Members:
    case PanelType.GroupMemberLabelEditor:
    case PanelType.NotificationSettings:
    case PanelType.PinnedMessages:
    case PanelType.StickerManager:
    case PanelType.WhileMuted:
      return panel.type;
    case PanelType.MessageDetails:
    case PanelType.ContactDetails:
      return `${panel.type}:${panel.args.messageId}`;
    case PanelType.ScheduledMessages:
      return `${panel.type}:${panel.args.conversationId}`;
    default:
      log.warn(toLogFormat(missingCaseError(panel)));
      return 'unknown';
  }
}
