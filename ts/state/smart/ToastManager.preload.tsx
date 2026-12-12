// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useCallback, type JSX } from 'react';
import { useSelector } from 'react-redux';
import type { LanguageTag } from '@signalapp/types';

import type { AnyActionableMegaphone } from '../../types/Megaphone.std.ts';
import { MegaphoneType } from '../../types/Megaphone.std.ts';
import {
  PinReminderState,
  UsernameOnboardingState,
} from '../../types/globalModals.std.ts';
import OS from '../../util/os/osPreload.dom.ts';
import { createLogger } from '../../logging/log.std.ts';
import { drop } from '../../util/drop.std.ts';
import { getIntl } from '../selectors/user.std.ts';
import {
  getGlobalModalsState,
  isShowingAnyModal as getIsShowingAnyModal,
} from '../selectors/globalModals.std.ts';

import { hasSelectedStoryData } from '../selectors/stories.preload.ts';
import { shouldShowLightbox } from '../selectors/lightbox.std.ts';
import {
  getSelectedConversationId,
  getSelectedNavTab,
} from '../selectors/nav.std.ts';
import { getMe } from '../selectors/conversations.dom.ts';
import { useConversationsActions } from '../ducks/conversations.preload.ts';
import { useCallingActions } from '../ducks/calling.preload.ts';
import { useToastActions } from '../ducks/toast.dom.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';
import { useNavActions } from '../ducks/nav.std.ts';
import { NavTab, SettingsPage } from '../../types/Nav.std.ts';
import { getHasCompletedUsernameOnboarding } from '../selectors/items.dom.ts';
import { ToastManager } from '../../components/ToastManager.dom.tsx';
import { ToastType } from '../../types/Toast.std.ts';
import type { WidthBreakpoint } from '../../components/_util.std.ts';
import { getToast } from '../selectors/toast.std.ts';
import { useDonationsActions } from '../ducks/donations.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { getVisibleMegaphonesForDisplay } from '../selectors/megaphones.std.ts';
import { useMegaphonesActions } from '../ducks/megaphones.dom.ts';
import { shouldNeverBeCalled } from '../../util/shouldNeverBeCalled.std.ts';
import { getIsInFullScreenCall } from '../selectors/isInFullScreenCall.std.ts';
import { pinReminderService } from '../../services/pinReminder.dom.ts';
import { useStickersActions } from '../ducks/stickers.preload.ts';
import { getNewLinkedDeviceMegaphone } from '../selectors/linkedDevices.std.ts';
import { useLinkedDevicesActions } from '../ducks/linkedDevices.preload.ts';

const log = createLogger('ToastManager');

async function undoScheduledMessage(messageId: string): Promise<boolean> {
  const { unscheduleScheduledMessage } =
    await import('../../services/scheduledMessages.preload.ts');
  const didUndo = await unscheduleScheduledMessage(messageId);

  if (didUndo) {
    const { notifyScheduledMessagesChanged } =
      await import('../../services/scheduledMessagesManager.preload.ts');
    notifyScheduledMessagesChanged();
  }

  return didUndo;
}

export type SmartPropsType = Readonly<{
  disableMegaphone?: boolean;
  containerWidthBreakpoint: WidthBreakpoint;
  expandNarrowLeftPane: () => void;
}>;

function handleShowDebugLog() {
  window.IPC.showDebugLog();
}

function saveHeapSnapshot() {
  drop(window.IPC.saveHeapSnapshot());
}

export function renderToastManagerWithoutMegaphone(props: {
  containerWidthBreakpoint: WidthBreakpoint;
}): JSX.Element {
  return (
    <SmartToastManager
      disableMegaphone
      expandNarrowLeftPane={shouldNeverBeCalled}
      {...props}
    />
  );
}

export const SmartToastManager = memo(function SmartToastManager({
  disableMegaphone = false,
  containerWidthBreakpoint,
  expandNarrowLeftPane,
}: SmartPropsType) {
  const i18n = useSelector(getIntl);
  const hasCompletedUsernameOnboarding = useSelector(
    getHasCompletedUsernameOnboarding
  );
  const toast = useSelector(getToast);
  const globalModals = useSelector(getGlobalModalsState);
  const isShowingAnyModal = useSelector(getIsShowingAnyModal);
  const isShowingStory = useSelector(hasSelectedStoryData);
  const isShowingLightbox = useSelector(shouldShowLightbox);
  const isInFullScreenCall = useSelector(getIsInFullScreenCall);
  const { username } = useSelector(getMe);
  const selectedNavTab = useSelector(getSelectedNavTab);
  const selectedConversationId = useSelector(getSelectedConversationId);
  const megaphones = useSelector(getVisibleMegaphonesForDisplay);
  const newLinkedDeviceMegaphone = useSelector(getNewLinkedDeviceMegaphone);

  const { changeLocation } = useNavActions();
  const { setDidResume } = useDonationsActions();
  const { clearNewLinkedDevice } = useLinkedDevicesActions();

  const { onUndoArchive } = useConversationsActions();
  const { retryCallQualitySurvey } = useCallingActions();
  const { openFileInFolder, hideToast, showToast } = useToastActions();
  const { togglePinReminder, toggleUsernameOnboarding } =
    useGlobalModalActions();
  const { interactWithMegaphone } = useMegaphonesActions();
  const { markStickerPackAsHidden } = useStickersActions();

  const onUndoHideStickerPack = useCallback(
    (packId: string) => {
      drop(markStickerPackAsHidden(packId, false));
    },
    [markStickerPackAsHidden]
  );

  const onUndoScheduledMessage = useCallback(
    async (messageId: string) => {
      try {
        const didUndo = await undoScheduledMessage(messageId);

        if (!didUndo) {
          showToast({ toastType: ToastType.ScheduledMessageUndoFailed });
          return;
        }

        hideToast();
      } catch (error) {
        log.error('Failed to undo scheduled message:', error);
        showToast({ toastType: ToastType.ScheduledMessageUndoFailed });
      }
    },
    [hideToast, showToast]
  );

  let megaphone: AnyActionableMegaphone | undefined;

  if (newLinkedDeviceMegaphone) {
    const { deviceId, createdAt } = newLinkedDeviceMegaphone;

    megaphone = {
      ...newLinkedDeviceMegaphone,
      onViewDevice: () => {
        drop(clearNewLinkedDevice({ deviceId, createdAt }));
        drop(
          changeLocation({
            tab: NavTab.Settings,
            details: {
              page: SettingsPage.LinkedDevices,
              showDevice: {
                deviceId,
                createdAt,
              },
            },
          })
        );
      },
      onDismiss: () => {
        drop(clearNewLinkedDevice({ deviceId, createdAt }));
      },
    };
    // Feels weird, but we could pop the notfication here...
  } else if (
    !hasCompletedUsernameOnboarding &&
    !username &&
    globalModals.usernameOnboardingState === UsernameOnboardingState.NeverShown
  ) {
    megaphone = {
      type: MegaphoneType.UsernameOnboarding,
      onLearnMore: toggleUsernameOnboarding,
      onDismiss: () => {
        drop(itemStorage.put('hasCompletedUsernameOnboarding', true));
      },
    };
  } else if (megaphones.length > 0) {
    megaphone = {
      // oxlint-disable-next-line typescript/no-non-null-assertion
      ...megaphones[0]!,
      type: MegaphoneType.Remote,
      onInteractWithMegaphone: interactWithMegaphone,
    };
  } else if (globalModals.pinReminderState === PinReminderState.Megaphone) {
    megaphone = {
      type: MegaphoneType.PinReminder,
      onShowModal: () => {
        togglePinReminder(PinReminderState.Modal);
      },
      onDismiss: () => {
        pinReminderService.handleSkipReminder();
      },
    };
  }

  const centerToast =
    isShowingAnyModal ||
    isShowingStory ||
    isShowingLightbox ||
    isInFullScreenCall;

  const isCompositionAreaVisible =
    selectedNavTab === NavTab.Chats && Boolean(selectedConversationId);

  const systemPreferredLanguages =
    window.SignalContext.getPreferredSystemLocales() as Array<LanguageTag>;

  return (
    <ToastManager
      changeLocation={changeLocation}
      i18n={i18n}
      OS={OS.getName()}
      toast={toast}
      megaphone={disableMegaphone ? undefined : megaphone}
      onShowDebugLog={handleShowDebugLog}
      onUndoArchive={onUndoArchive}
      onUndoHideStickerPack={onUndoHideStickerPack}
      onUndoScheduledMessage={onUndoScheduledMessage}
      retryCallQualitySurvey={retryCallQualitySurvey}
      openFileInFolder={openFileInFolder}
      saveHeapSnapshot={saveHeapSnapshot}
      hideToast={hideToast}
      setDidResumeDonation={setDidResume}
      centerToast={centerToast}
      containerWidthBreakpoint={containerWidthBreakpoint}
      expandNarrowLeftPane={expandNarrowLeftPane}
      isCompositionAreaVisible={isCompositionAreaVisible}
      isInFullScreenCall={isInFullScreenCall}
      systemPreferredLanguages={systemPreferredLanguages}
    />
  );
});
