// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useCallback, type JSX } from 'react';
import { useSelector } from 'react-redux';
import {
  ErrorModal,
  type ErrorModalDataProps,
} from '../../components/ErrorModal.dom.tsx';
import { GlobalModalContainer } from '../../components/GlobalModalContainer.dom.tsx';
import { SmartAboutContactModal } from './AboutContactModal.preload.tsx';
import { SmartAddUserToAnotherGroupModal } from './AddUserToAnotherGroupModal.preload.tsx';
import { SmartContactModal } from './ContactModal.preload.tsx';
import { SmartEditHistoryMessagesModal } from './EditHistoryMessagesModal.preload.tsx';
import { SmartForwardMessagesModal } from './ForwardMessagesModal.preload.tsx';
import { SmartUsernameOnboardingModal } from './UsernameOnboardingModal.preload.tsx';
import { SmartSafetyNumberModal } from './SafetyNumberModal.preload.tsx';
import { SmartSendAnywayDialog } from './SendAnywayDialog.preload.tsx';
import { SmartShortcutGuideModal } from './ShortcutGuideModal.preload.tsx';
import { SmartStickerPreviewModal } from './StickerPreviewModal.preload.tsx';
import { SmartStoriesSettingsModal } from './StoriesSettingsModal.preload.tsx';
import { getConversationsStoppingSend } from '../selectors/conversations.dom.ts';
import { getIntl, getTheme } from '../selectors/user.std.ts';
import { useGlobalModalActions } from '../ducks/globalModals.preload.ts';
import { useScheduleMessage } from '../../hooks/useScheduleMessage.preload.ts';
import { SmartDeleteMessagesModal } from './DeleteMessagesModal.preload.tsx';
import { SmartDiscardDraftDialog } from './DiscardDraftDialog.preload.tsx';
import { SmartMessageRequestActionsConfirmation } from './MessageRequestActionsConfirmation.preload.tsx';
import { getGlobalModalsState } from '../selectors/globalModals.std.ts';
import { SmartEditNicknameAndNoteModal } from './EditNicknameAndNoteModal.preload.tsx';
import { SmartNotePreviewModal } from './NotePreviewModal.preload.tsx';
import { SmartCallLinkEditModal } from './CallLinkEditModal.preload.tsx';
import { SmartCallQualitySurveyDialog } from './CallQualitySurveyDialog.preload.tsx';
import { SmartCallLinkAddNameModal } from './CallLinkAddNameModal.preload.tsx';
import { SmartConfirmLeaveCallModal } from './ConfirmLeaveCallModal.preload.tsx';
import { SmartCallLinkPendingParticipantModal } from './CallLinkPendingParticipantModal.preload.tsx';
import { SmartProfileNameWarningModal } from './ProfileNameWarningModal.preload.tsx';
import { SmartDraftGifMessageSendModal } from './DraftGifMessageSendModal.preload.tsx';
import { SmartKeyTransparencyErrorDialog } from './KeyTransparencyErrorDialog.preload.tsx';
import { DebugLogErrorModal } from '../../components/DebugLogErrorModal.dom.tsx';
import { SmartPlaintextExportWorkflow } from './PlaintextExportWorkflow.preload.tsx';
import { SmartLocalBackupExportWorkflow } from './LocalBackupExportWorkflow.preload.tsx';
import {
  shouldShowPlaintextWorkflow,
  shouldShowLocalBackupWorkflow,
} from '../selectors/backups.std.ts';
import { SmartPinMessageDialog } from './PinMessageDialog.preload.tsx';
import { SmartGroupMemberLabelInfoModal } from './GroupMemberLabelInfoModal.preload.tsx';
import { SmartTerminateGroupFailedModal } from './TerminateGroupFailedModal.preload.tsx';
import { SmartGroupV2JoinDialog } from './GroupV2JoinDialog.preload.tsx';
import { SmartPinReminderModal } from './PinReminderModal.preload.tsx';
import { SmartPinChangeModal } from './PinChangeModal.preload.tsx';

function renderGroupV2JoinDialog(): JSX.Element {
  return <SmartGroupV2JoinDialog />;
}

function renderCallLinkAddNameModal(): JSX.Element {
  return <SmartCallLinkAddNameModal />;
}

function renderCallLinkEditModal(): JSX.Element {
  return <SmartCallLinkEditModal />;
}

function renderCallQualitySurvey(): JSX.Element {
  return <SmartCallQualitySurveyDialog />;
}

function renderCallLinkPendingParticipantModal(): JSX.Element {
  return <SmartCallLinkPendingParticipantModal />;
}

function renderConfirmLeaveCallModal(): JSX.Element {
  return <SmartConfirmLeaveCallModal />;
}

function renderEditHistoryMessagesModal(): JSX.Element {
  return <SmartEditHistoryMessagesModal />;
}

function renderEditNicknameAndNoteModal(): JSX.Element {
  return <SmartEditNicknameAndNoteModal />;
}

function renderProfileNameWarningModal(): JSX.Element {
  return <SmartProfileNameWarningModal />;
}

function renderUsernameOnboarding(): JSX.Element {
  return <SmartUsernameOnboardingModal />;
}

function renderContactModal(): JSX.Element {
  return <SmartContactModal />;
}

function renderDeleteMessagesModal(): JSX.Element {
  return <SmartDeleteMessagesModal />;
}

function renderDiscardDraftDialog(): JSX.Element {
  return <SmartDiscardDraftDialog />;
}

function renderDraftGifMessageSendModal(): JSX.Element {
  return <SmartDraftGifMessageSendModal />;
}

function renderForwardMessagesModal(): JSX.Element {
  return <SmartForwardMessagesModal />;
}

function renderGroupMemberLabelInfoModal(): JSX.Element {
  return <SmartGroupMemberLabelInfoModal />;
}

function renderKeyTransparencyErrorDialog(): JSX.Element {
  return <SmartKeyTransparencyErrorDialog />;
}

function renderMessageRequestActionsConfirmation(): JSX.Element {
  return <SmartMessageRequestActionsConfirmation />;
}

function renderNotePreviewModal(): JSX.Element {
  return <SmartNotePreviewModal />;
}

function renderPinMessageDialog(): JSX.Element {
  return <SmartPinMessageDialog />;
}

function renderPinChangeModal(): JSX.Element {
  return <SmartPinChangeModal />;
}

function renderPinReminderModal(): JSX.Element {
  return <SmartPinReminderModal />;
}

function renderPlaintextExportWorkflow(): JSX.Element {
  return <SmartPlaintextExportWorkflow />;
}

function renderLocalBackupExportWorkflow(): JSX.Element {
  return <SmartLocalBackupExportWorkflow />;
}

function renderStoriesSettings(): JSX.Element {
  return <SmartStoriesSettingsModal />;
}

function renderSendAnywayDialog(): JSX.Element {
  return <SmartSendAnywayDialog />;
}

function renderShortcutGuideModal(): JSX.Element {
  return <SmartShortcutGuideModal />;
}

function renderAboutContactModal(): JSX.Element {
  return <SmartAboutContactModal />;
}

export const SmartGlobalModalContainer = memo(
  function SmartGlobalModalContainer() {
    const conversationsStoppingSend = useSelector(getConversationsStoppingSend);
    const i18n = useSelector(getIntl);
    const theme = useSelector(getTheme);
    const shouldShowPlaintextExportWorkflow = useSelector(
      shouldShowPlaintextWorkflow
    );
    const shouldShowLocalBackupExportWorkflow = useSelector(
      shouldShowLocalBackupWorkflow
    );

    const hasSafetyNumberChangeModal = conversationsStoppingSend.length > 0;

    const {
      aboutContactModalState,
      addUserToAnotherGroupModalContactId,
      backfillFailureModalKind,
      callLinkAddNameModalRoomId,
      callLinkEditModalRoomId,
      callQualitySurveyProps,
      callLinkPendingParticipantContactId,
      confirmLeaveCallModalState,
      contactModalState,
      criticalIdlePrimaryDeviceModal,
      debugLogErrorModalProps,
      deleteMessagesProps,
      discardDraftDialogProps,
      draftGifMessageSendModalProps,
      editHistoryMessages,
      editNicknameAndNoteModalProps,
      errorModalProps,
      forwardMessagesProps,
      groupMemberLabelInfoModalState,
      groupV2JoinDialogOpen,
      lowDiskSpaceBackupImportModal,
      mediaPermissionsModalProps,
      messageRequestActionsConfirmationProps,
      notePreviewModalProps,
      pinMessageDialogData,
      pinReminderState,
      isPinChangeModalVisible,
      isProfileNameWarningModalVisible,
      profileNameWarningModalConversationType,
      isShortcutGuideModalVisible,
      isSignalConnectionsVisible,
      isStoriesSettingsVisible,
      isKeyTransparencyErrorVisible,
      isKeyTransparencyOnboardingVisible,
      isWhatsNewVisible,
      isScheduleMessageModalVisible,
      scheduleMessageModalConversationId,
      isScheduledMessagesEducationVisible,
      usernameOnboardingState,
      safetyNumberChangedBlockingData,
      safetyNumberModalContactId,
      stickerPackPreviewId,
      tapToViewNotAvailableModalData,
      terminateGroupFailedModal,
      userNotFoundModalState,
    } = useSelector(getGlobalModalsState);

    const {
      closeDebugLogErrorModal,
      closeErrorModal,
      closeMediaPermissionsModal,
      hideCriticalIdlePrimaryDeviceModal,
      hideLowDiskSpaceBackupImportModal,
      hideTapToViewNotAvailableModal,
      hideUserNotFoundModal,
      hideWhatsNewModal,
      hideBackfillFailureModal,
      hideKeyTransparencyOnboardingDialog,
      finishKeyTransparencyOnboarding,
      toggleSignalConnectionsModal,
      hideScheduleMessageModal,
      hideScheduledMessagesEducation,
    } = useGlobalModalActions();

    const { handleSchedule } = useScheduleMessage();

    const onScheduleMessage = useCallback(
      (timestamp: number) => {
        if (scheduleMessageModalConversationId == null) {
          return;
        }
        void handleSchedule(scheduleMessageModalConversationId, timestamp);
      },
      [handleSchedule, scheduleMessageModalConversationId]
    );

    const renderAddUserToAnotherGroup = useCallback(() => {
      return (
        <SmartAddUserToAnotherGroupModal
          contactID={String(addUserToAnotherGroupModalContactId)}
        />
      );
    }, [addUserToAnotherGroupModalContactId]);

    const renderSafetyNumber = useCallback(
      () => (
        <SmartSafetyNumberModal
          contactID={String(safetyNumberModalContactId)}
        />
      ),
      [safetyNumberModalContactId]
    );

    const renderStickerPreviewModal = useCallback(
      () =>
        stickerPackPreviewId ? (
          <SmartStickerPreviewModal packId={stickerPackPreviewId} />
        ) : null,
      [stickerPackPreviewId]
    );

    const renderErrorModal = useCallback(
      (props: ErrorModalDataProps) => (
        <ErrorModal
          onClose={closeErrorModal}
          title={props.title}
          description={props.description}
        />
      ),
      [closeErrorModal]
    );

    const renderDebugLogErrorModal = useCallback(
      ({ description }: { description?: string }) => (
        <DebugLogErrorModal
          description={description}
          i18n={i18n}
          onClose={closeDebugLogErrorModal}
          onSubmitDebugLog={() => window.IPC.showDebugLog()}
        />
      ),
      [closeDebugLogErrorModal, i18n]
    );

    const renderTerminateGroupFailedModal = useCallback(
      () =>
        terminateGroupFailedModal ? (
          <SmartTerminateGroupFailedModal
            conversationId={terminateGroupFailedModal.conversationId}
            options={terminateGroupFailedModal.options}
          />
        ) : null,
      [terminateGroupFailedModal]
    );

    return (
      <GlobalModalContainer
        addUserToAnotherGroupModalContactId={
          addUserToAnotherGroupModalContactId
        }
        backfillFailureModalKind={backfillFailureModalKind}
        callLinkAddNameModalRoomId={callLinkAddNameModalRoomId}
        callLinkEditModalRoomId={callLinkEditModalRoomId}
        callQualitySurveyProps={callQualitySurveyProps}
        renderCallQualitySurvey={renderCallQualitySurvey}
        callLinkPendingParticipantContactId={
          callLinkPendingParticipantContactId
        }
        confirmLeaveCallModalState={confirmLeaveCallModalState}
        contactModalState={contactModalState}
        criticalIdlePrimaryDeviceModal={criticalIdlePrimaryDeviceModal}
        debugLogErrorModalProps={debugLogErrorModalProps}
        editHistoryMessages={editHistoryMessages}
        editNicknameAndNoteModalProps={editNicknameAndNoteModalProps}
        errorModalProps={errorModalProps}
        deleteMessagesProps={deleteMessagesProps}
        discardDraftDialogProps={discardDraftDialogProps}
        draftGifMessageSendModalProps={draftGifMessageSendModalProps}
        forwardMessagesProps={forwardMessagesProps}
        groupMemberLabelInfoModalState={groupMemberLabelInfoModalState}
        hideCriticalIdlePrimaryDeviceModal={hideCriticalIdlePrimaryDeviceModal}
        hideLowDiskSpaceBackupImportModal={hideLowDiskSpaceBackupImportModal}
        lowDiskSpaceBackupImportModal={lowDiskSpaceBackupImportModal}
        terminateGroupFailedModal={terminateGroupFailedModal}
        groupV2JoinDialogOpen={groupV2JoinDialogOpen}
        messageRequestActionsConfirmationProps={
          messageRequestActionsConfirmationProps
        }
        mediaPermissionsModalProps={mediaPermissionsModalProps}
        closeMediaPermissionsModal={closeMediaPermissionsModal}
        openSystemMediaPermissions={window.IPC.openSystemMediaPermissions}
        notePreviewModalProps={notePreviewModalProps}
        pinMessageDialogData={pinMessageDialogData}
        hasSafetyNumberChangeModal={hasSafetyNumberChangeModal}
        hideBackfillFailureModal={hideBackfillFailureModal}
        hideUserNotFoundModal={hideUserNotFoundModal}
        hideWhatsNewModal={hideWhatsNewModal}
        hideKeyTransparencyOnboardingDialog={
          hideKeyTransparencyOnboardingDialog
        }
        finishKeyTransparencyOnboarding={finishKeyTransparencyOnboarding}
        hideTapToViewNotAvailableModal={hideTapToViewNotAvailableModal}
        i18n={i18n}
        isAboutContactModalVisible={aboutContactModalState != null}
        isKeyTransparencyErrorVisible={isKeyTransparencyErrorVisible}
        isKeyTransparencyOnboardingVisible={isKeyTransparencyOnboardingVisible}
        isPinChangeModalVisible={isPinChangeModalVisible}
        isProfileNameWarningModalVisible={isProfileNameWarningModalVisible}
        isShortcutGuideModalVisible={isShortcutGuideModalVisible}
        isSignalConnectionsVisible={isSignalConnectionsVisible}
        isStoriesSettingsVisible={isStoriesSettingsVisible}
        isWhatsNewVisible={isWhatsNewVisible}
        renderAboutContactModal={renderAboutContactModal}
        renderAddUserToAnotherGroup={renderAddUserToAnotherGroup}
        renderCallLinkAddNameModal={renderCallLinkAddNameModal}
        renderCallLinkEditModal={renderCallLinkEditModal}
        renderCallLinkPendingParticipantModal={
          renderCallLinkPendingParticipantModal
        }
        renderConfirmLeaveCallModal={renderConfirmLeaveCallModal}
        renderContactModal={renderContactModal}
        renderDebugLogErrorModal={renderDebugLogErrorModal}
        renderEditHistoryMessagesModal={renderEditHistoryMessagesModal}
        renderEditNicknameAndNoteModal={renderEditNicknameAndNoteModal}
        renderErrorModal={renderErrorModal}
        renderDeleteMessagesModal={renderDeleteMessagesModal}
        renderDiscardDraftDialog={renderDiscardDraftDialog}
        renderDraftGifMessageSendModal={renderDraftGifMessageSendModal}
        renderForwardMessagesModal={renderForwardMessagesModal}
        renderGroupMemberLabelInfoModal={renderGroupMemberLabelInfoModal}
        renderKeyTransparencyErrorDialog={renderKeyTransparencyErrorDialog}
        renderMessageRequestActionsConfirmation={
          renderMessageRequestActionsConfirmation
        }
        renderNotePreviewModal={renderNotePreviewModal}
        renderPinChangeModal={renderPinChangeModal}
        renderPinMessageDialog={renderPinMessageDialog}
        renderPinReminderModal={renderPinReminderModal}
        renderPlaintextExportWorkflow={renderPlaintextExportWorkflow}
        renderLocalBackupExportWorkflow={renderLocalBackupExportWorkflow}
        renderProfileNameWarningModal={renderProfileNameWarningModal}
        renderUsernameOnboarding={renderUsernameOnboarding}
        renderSafetyNumber={renderSafetyNumber}
        renderSendAnywayDialog={renderSendAnywayDialog}
        renderShortcutGuideModal={renderShortcutGuideModal}
        renderStickerPreviewModal={renderStickerPreviewModal}
        renderStoriesSettings={renderStoriesSettings}
        renderTerminateGroupFailedModal={renderTerminateGroupFailedModal}
        renderGroupV2JoinDialog={renderGroupV2JoinDialog}
        safetyNumberChangedBlockingData={safetyNumberChangedBlockingData}
        safetyNumberModalContactId={safetyNumberModalContactId}
        shouldShowPlaintextExportWorkflow={shouldShowPlaintextExportWorkflow}
        isScheduleMessageModalVisible={isScheduleMessageModalVisible}
        hideScheduleMessageModal={hideScheduleMessageModal}
        isScheduledMessagesEducationVisible={
          isScheduledMessagesEducationVisible
        }
        hideScheduledMessagesEducation={hideScheduledMessagesEducation}
        onScheduleMessage={onScheduleMessage}
        shouldShowLocalBackupExportWorkflow={
          shouldShowLocalBackupExportWorkflow
        }
        stickerPackPreviewId={stickerPackPreviewId}
        tapToViewNotAvailableModalData={tapToViewNotAvailableModalData}
        theme={theme}
        toggleSignalConnectionsModal={toggleSignalConnectionsModal}
        userNotFoundModalState={userNotFoundModalState}
        usernameOnboardingState={usernameOnboardingState}
        pinReminderState={pinReminderState}
        profileNameWarningModalConversationType={
          profileNameWarningModalConversationType
        }
      />
    );
  }
);
