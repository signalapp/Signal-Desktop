// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createSelector } from 'reselect';

import type { StateType } from '../reducer.preload.ts';
import type { GlobalModalsStateType } from '../ducks/globalModals.preload.ts';
import {
  PinReminderState,
  UsernameOnboardingState,
} from '../../types/globalModals.std.ts';
import type { StateSelector } from '../types.std.ts';
import type { PinMessageDialogData } from '../smart/PinMessageDialog.preload.tsx';

export const getGlobalModalsState = (state: StateType): GlobalModalsStateType =>
  state.globalModals;

export const isShowingAnyModal = createSelector(
  getGlobalModalsState,
  (globalModalsState): boolean =>
    Object.entries(globalModalsState).some(([key, value]) => {
      if (key === 'usernameOnboardingState') {
        return value === UsernameOnboardingState.Open;
      }

      if (key === 'pinReminderState') {
        return value === PinReminderState.Modal;
      }

      return Boolean(value);
    })
);

export const getCallLinkEditModalRoomId = createSelector(
  getGlobalModalsState,
  ({ callLinkEditModalRoomId }) => callLinkEditModalRoomId
);

export const getCallQualitySurveyProps = createSelector(
  getGlobalModalsState,
  ({ callQualitySurveyProps }) => callQualitySurveyProps
);

export const getCallLinkAddNameModalRoomId = createSelector(
  getGlobalModalsState,
  ({ callLinkAddNameModalRoomId }) => callLinkAddNameModalRoomId
);

export const getCallLinkPendingParticipantContactId = createSelector(
  getGlobalModalsState,
  ({ callLinkPendingParticipantContactId }) =>
    callLinkPendingParticipantContactId
);

export const getConfirmLeaveCallModalState = createSelector(
  getGlobalModalsState,
  ({ confirmLeaveCallModalState }) => confirmLeaveCallModalState
);

export const getAboutContactModalState = createSelector(
  getGlobalModalsState,
  ({ aboutContactModalState }) => aboutContactModalState
);

export const getGroupMemberLabelInfoModalState = createSelector(
  getGlobalModalsState,
  ({ groupMemberLabelInfoModalState }) => groupMemberLabelInfoModalState
);

export const getContactModalState = createSelector(
  getGlobalModalsState,
  ({ contactModalState }) => contactModalState
);

export const getSharePickerProps = createSelector(
  getGlobalModalsState,
  ({ sharePickerProps }) => sharePickerProps
);

export const getIsStoriesSettingsVisible = createSelector(
  getGlobalModalsState,
  ({ isStoriesSettingsVisible }) => isStoriesSettingsVisible
);

export const getSafetyNumberChangedBlockingData = createSelector(
  getGlobalModalsState,
  ({ safetyNumberChangedBlockingData }) => safetyNumberChangedBlockingData
);

export const getDeleteMessagesProps = createSelector(
  getGlobalModalsState,
  ({ deleteMessagesProps }) => deleteMessagesProps
);

export const getDiscardDraftDialogProps = createSelector(
  getGlobalModalsState,
  ({ discardDraftDialogProps }) => discardDraftDialogProps
);

export const getDraftGifMessageSendModalProps = createSelector(
  getGlobalModalsState,
  ({ draftGifMessageSendModalProps }) => draftGifMessageSendModalProps
);

export const getEditHistoryMessages = createSelector(
  getGlobalModalsState,
  ({ editHistoryMessages }) => editHistoryMessages
);

export const getForwardMessagesProps = createSelector(
  getGlobalModalsState,
  ({ forwardMessagesProps }) => forwardMessagesProps
);

export const getEditNicknameAndNoteModalProps = createSelector(
  getGlobalModalsState,
  ({ editNicknameAndNoteModalProps }) => editNicknameAndNoteModalProps
);

export const getNotePreviewModalProps = createSelector(
  getGlobalModalsState,
  ({ notePreviewModalProps }) => notePreviewModalProps
);

export const getPinMessageDialogData: StateSelector<PinMessageDialogData | null> =
  createSelector(
    getGlobalModalsState,
    ({ pinMessageDialogData }) => pinMessageDialogData
  );

export const getPinReminderModalProps = createSelector(
  getGlobalModalsState,
  ({ pinReminderState }) => pinReminderState
);
