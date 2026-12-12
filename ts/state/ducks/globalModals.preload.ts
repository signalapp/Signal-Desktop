// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { CallSummary } from '@signalapp/ringrtc';
import type { ReadonlyDeep } from 'type-fest';
import { v7 as generateUuid } from 'uuid';
import OS from '../../util/os/osPreload.dom.ts';
import type { ExplodePromiseResultType } from '../../util/explodePromise.std.ts';
import type {
  GroupV2PendingMemberType,
  ReadonlyMessageAttributesType,
} from '../../model-types.std.ts';
import type {
  MessageChangedActionType,
  MessageDeletedActionType,
} from './conversations.preload.ts';
import type { MessagePropsType } from '../selectors/message.preload.ts';
import type { RecipientsByConversation } from './stories.preload.ts';
import type { SafetyNumberChangeSource } from '../../types/SafetyNumberChangeSource.std.ts';
import * as SingleServePromise from '../../services/singleServePromise.std.ts';
import { isKeyTransparencyAvailable } from '../../services/keyTransparency.preload.ts';
import * as Stickers from '../../types/Stickers.preload.ts';
import {
  type ContactModalStateType,
  PinReminderState,
} from '../../types/globalModals.std.ts';
import { UsernameOnboardingState } from '../../types/globalModals.std.ts';
import { createLogger } from '../../logging/log.std.ts';
import {
  canForward,
  getMessagePropsSelector,
  getPropsForAttachment,
} from '../selectors/message.preload.ts';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import { longRunningTaskWrapper } from '../../util/longRunningTaskWrapper.dom.tsx';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';
import { isGroupV1 } from '../../util/whatTypeOfConversation.dom.ts';
import { sleep } from '../../util/sleep.std.ts';
import { SECOND } from '../../util/durations/index.std.ts';
import { maybeDeleteAttachmentFile } from '../../util/migrations.preload.ts';
import { getGroupMigrationMembers } from '../../groups.preload.ts';
import {
  MESSAGE_CHANGED,
  MESSAGE_DELETED,
  actions as conversationsActions,
} from './conversations.preload.ts';
import { isDownloaded } from '../../util/Attachment.std.ts';
import type { MessageRequestState } from '../../components/conversation/MessageRequestActionsConfirmation.dom.tsx';
import type { MessageForwardDraft } from '../../types/ForwardDraft.std.ts';
import type { AttachmentForUIType } from '../../types/Attachment.std.ts';
import { hydrateRanges } from '../../util/BodyRange.node.ts';
import {
  getConversationSelector,
  getHasMaxPinnedMessages,
  type GetConversationByIdType,
} from '../selectors/conversations.dom.ts';
import { missingCaseError } from '../../util/missingCaseError.std.ts';
import { ForwardMessagesModalType } from '../../components/ForwardMessagesModal.dom.tsx';
import type { CallLinkType } from '../../types/CallLink.std.ts';
import type { LocalizerType } from '../../types/I18N.std.ts';
import { linkCallRoute } from '../../util/signalRoutes.std.ts';
import type { StartCallData } from '../../components/ConfirmLeaveCallModal.dom.tsx';
import type { CallQualitySurvey } from '../../types/CallQualitySurvey.std.ts';
import { getMessageById } from '../../messages/getMessageById.dom.ts';
import type { TapToViewNotAvailableModalData } from '../../components/TapToViewNotAvailableModal.dom.tsx';
import type { BackfillFailureModalKind } from '../../components/BackfillFailureModal.dom.tsx';
import type { SmartDraftGifMessageSendModalProps } from '../smart/DraftGifMessageSendModal.preload.tsx';
import { onCriticalIdlePrimaryDeviceModalDismissed } from '../../util/handleServerAlerts.dom.ts';
import type { PinMessageDialogData } from '../smart/PinMessageDialog.preload.tsx';
import type {
  ActionCreator,
  AsyncStateThunk,
  SyncStateThunk,
} from '../types.std.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import type { ErrorModalDataProps } from '../../components/ErrorModal.dom.tsx';
import { isDownloadableOrBackfillable } from '../../util/downloadAttachment.preload.ts';
import { backupsService } from '../../services/backups/index.preload.ts';
import { getHasMediaBackups } from '../selectors/items.dom.ts';
import { registrationJobQueue } from '../../jobs/registrationJobQueue.preload.ts';
import { toLogFormat } from '../../types/errors.std.ts';
import { pinReminderService } from '../../services/pinReminder.dom.ts';
import { drop } from '../../util/drop.std.ts';
import { showToast, type ToastActionType } from './toast.dom.ts';
import { ToastType } from '../../types/Toast.std.ts';
import { DataWriter } from '../../sql/Client.dom.ts';

const log = createLogger('globalModals');

// State

export type EditHistoryMessagesType = ReadonlyDeep<
  Array<ReadonlyMessageAttributesType>
>;
export type EditNicknameAndNoteModalPropsType = ReadonlyDeep<{
  conversationId: string;
}>;
export type DiscardDraftDialogPropsType = ReadonlyDeep<{
  conversationId: string;
  messageId: string;
}>;
export type DeleteMessagesPropsType = ReadonlyDeep<{
  conversationId: string;
  messageIds: ReadonlyArray<string>;
  onDelete?: () => void;
}>;
export type ForwardMessagePropsType = ReadonlyDeep<MessagePropsType>;
export type ForwardMessagesPropsType = ReadonlyDeep<{
  type: ForwardMessagesModalType;
  messageDrafts: Array<MessageForwardDraft>;
  onForward?: () => void;
}>;
export type MessageRequestActionsConfirmationPropsType = ReadonlyDeep<{
  conversationId: string;
  state: MessageRequestState;
}>;
export type NotePreviewModalPropsType = ReadonlyDeep<{
  conversationId: string;
}>;
export type SafetyNumberChangedBlockingDataType = ReadonlyDeep<{
  promiseUuid: SingleServePromise.SingleServePromiseIdString;
  source?: SafetyNumberChangeSource;
}>;

type MigrateToGV2PropsType = ReadonlyDeep<{
  areWeInvited: boolean;
  conversationId: string;
  droppedMemberIds: Array<string>;
  hasMigrated: boolean;
  invitedMemberIds: Array<string>;
}>;

export type CallQualitySurveyPropsType = ReadonlyDeep<{
  callSummary: CallSummary;
  callType: CallQualitySurvey.CallType;
}>;

export type GroupMemberLabelInfoPropsType = ReadonlyDeep<{
  conversationId: string;
}>;

export type GlobalModalsStateType = ReadonlyDeep<{
  addUserToAnotherGroupModalContactId?: string;
  aboutContactModalState: ContactModalStateType | null;
  backfillFailureModalKind: BackfillFailureModalKind | null;
  callLinkAddNameModalRoomId: string | null;
  callLinkEditModalRoomId: string | null;
  callLinkPendingParticipantContactId: string | undefined;
  callQualitySurveyProps: CallQualitySurveyPropsType | null;
  confirmLeaveCallModalState: StartCallData | null;
  contactModalState?: ContactModalStateType;
  criticalIdlePrimaryDeviceModal: boolean;
  deleteMessagesProps?: DeleteMessagesPropsType;
  discardDraftDialogProps: DiscardDraftDialogPropsType | null;
  draftGifMessageSendModalProps: SmartDraftGifMessageSendModalProps | null;
  debugLogErrorModalProps?: {
    description?: string;
  };
  editHistoryMessages?: EditHistoryMessagesType;
  editNicknameAndNoteModalProps: EditNicknameAndNoteModalPropsType | null;
  errorModalProps: ErrorModalDataProps | null;
  forwardMessagesProps?: ForwardMessagesPropsType;
  gv2MigrationProps?: MigrateToGV2PropsType;
  groupMemberLabelInfoModalState?: GroupMemberLabelInfoPropsType;
  groupV2JoinDialogOpen: boolean;
  hasConfirmationModal: boolean;
  isPinChangeModalVisible: boolean;
  isProfileNameWarningModalVisible: boolean;
  profileNameWarningModalConversationType?: string;
  isShortcutGuideModalVisible: boolean;
  isSignalConnectionsVisible: boolean;
  isStoriesSettingsVisible: boolean;
  isWhatsNewVisible: boolean;
  isKeyTransparencyErrorVisible: boolean;
  isKeyTransparencyOnboardingVisible: boolean;
  isScheduleMessageModalVisible: boolean;
  scheduleMessageModalConversationId: string | null;
  isScheduledMessagesEducationVisible: boolean;
  lowDiskSpaceBackupImportModal: {
    bytesNeeded: number;
  } | null;
  messageRequestActionsConfirmationProps: MessageRequestActionsConfirmationPropsType | null;
  notePreviewModalProps: NotePreviewModalPropsType | null;
  pinMessageDialogData: PinMessageDialogData | null;
  pinReminderState: PinReminderState;
  usernameOnboardingState: UsernameOnboardingState;
  mediaPermissionsModalProps?: {
    mediaType: 'camera' | 'microphone';
    requestor: 'call' | 'voiceNote';
    osName: 'macos' | 'windows';
    abortController: AbortController;
  };
  safetyNumberChangedBlockingData?: SafetyNumberChangedBlockingDataType;
  safetyNumberModalContactId?: string;
  stickerPackPreviewId?: string;
  tapToViewNotAvailableModalData: TapToViewNotAvailableModalData | null;
  terminateGroupFailedModal: {
    conversationId: string;
    options?: { deleteData: boolean };
  } | null;
  userNotFoundModalState?: UserNotFoundModalStateType;
}>;

// Actions

const SHOW_TAP_TO_VIEW_NOT_AVAILABLE_MODAL =
  'globalModals/SHOW_TAP_TO_VIEW_NOT_AVAILABLE_MODAL';
const HIDE_TAP_TO_VIEW_NOT_AVAILABLE_MODAL =
  'globalModals/HIDE_TAP_TO_VIEW_NOT_AVAILABLE_MODAL';
const SHOW_BACKFILL_FAILURE_MODAL = 'globalModals/SHOW_BACKFILL_FAILURE_MODAL';
const HIDE_BACKFILL_FAILURE_MODAL = 'globalModals/HIDE_BACKFILL_FAILURE_MODAL';
const HIDE_CONTACT_MODAL = 'globalModals/HIDE_CONTACT_MODAL';
const SHOW_CONTACT_MODAL = 'globalModals/SHOW_CONTACT_MODAL';
const HIDE_WHATS_NEW_MODAL = 'globalModals/HIDE_WHATS_NEW_MODAL_MODAL';
const SHOW_WHATS_NEW_MODAL = 'globalModals/SHOW_WHATS_NEW_MODAL_MODAL';
const HIDE_KEY_TRANSPARENCY_ERROR_DIALOG =
  'globalModals/HIDE_KEY_TRANSPARENCY_ERROR_DIALOG';
const SHOW_KEY_TRANSPARENCY_ERROR_DIALOG =
  'globalModals/SHOW_KEY_TRANSPARENCY_ERROR_DIALOG';
const HIDE_KEY_TRANSPARENCY_ONBOARDING_DIALOG =
  'globalModals/HIDE_KEY_TRANSPARENCY_ONBOARDING_DIALOG';
const SHOW_KEY_TRANSPARENCY_ONBOARDING_DIALOG =
  'globalModals/SHOW_KEY_TRANSPARENCY_ONBOARDING_DIALOG';
const HIDE_SERVICE_ID_NOT_FOUND_MODAL =
  'globalModals/HIDE_SERVICE_ID_NOT_FOUND_MODAL';
const SHOW_SERVICE_ID_NOT_FOUND_MODAL =
  'globalModals/SHOW_SERVICE_ID_NOT_FOUND_MODAL';
const SHOW_STORIES_SETTINGS = 'globalModals/SHOW_STORIES_SETTINGS';
const HIDE_STORIES_SETTINGS = 'globalModals/HIDE_STORIES_SETTINGS';
const SHOW_SCHEDULE_MESSAGE_MODAL = 'globalModals/SHOW_SCHEDULE_MESSAGE_MODAL';
const HIDE_SCHEDULE_MESSAGE_MODAL = 'globalModals/HIDE_SCHEDULE_MESSAGE_MODAL';
const SHOW_SCHEDULED_MESSAGES_EDUCATION =
  'globalModals/SHOW_SCHEDULED_MESSAGES_EDUCATION';
const HIDE_SCHEDULED_MESSAGES_EDUCATION =
  'globalModals/HIDE_SCHEDULED_MESSAGES_EDUCATION';
const TOGGLE_DELETE_MESSAGES_MODAL =
  'globalModals/TOGGLE_DELETE_MESSAGES_MODAL';
export const TOGGLE_DISCARD_DRAFT_DIALOG =
  'globalModals/TOGGLE_DISCARD_DRAFT_DIALOG';
const TOGGLE_DRAFT_GIF_MESSAGE_SEND_MODAL =
  'globalModals/TOGGLE_DRAFT_GIF_MESSAGE_SEND_MODAL';
const TOGGLE_FORWARD_MESSAGES_MODAL =
  'globalModals/TOGGLE_FORWARD_MESSAGES_MODAL';
const TOGGLE_NOTE_PREVIEW_MODAL = 'globalModals/TOGGLE_NOTE_PREVIEW_MODAL';
const TOGGLE_PROFILE_NAME_WARNING_MODAL =
  'globalModals/TOGGLE_PROFILE_NAME_WARNING_MODAL';
const TOGGLE_SAFETY_NUMBER_MODAL = 'globalModals/TOGGLE_SAFETY_NUMBER_MODAL';
const TOGGLE_ADD_USER_TO_ANOTHER_GROUP_MODAL =
  'globalModals/TOGGLE_ADD_USER_TO_ANOTHER_GROUP_MODAL';
const TOGGLE_CALL_LINK_ADD_NAME_MODAL =
  'globalModals/TOGGLE_CALL_LINK_ADD_NAME_MODAL';
const TOGGLE_CALL_LINK_EDIT_MODAL = 'globalModals/TOGGLE_CALL_LINK_EDIT_MODAL';
const TOGGLE_CALL_LINK_PENDING_PARTICIPANT_MODAL =
  'globalModals/TOGGLE_CALL_LINK_PENDING_PARTICIPANT_MODAL';
export const SHOW_CALL_QUALITY_SURVEY = 'globalModals/SHOW_CALL_QUALITY_SURVEY';
export const HIDE_CALL_QUALITY_SURVEY = 'globalModals/HIDE_CALL_QUALITY_SURVEY';
const TOGGLE_ABOUT_MODAL = 'globalModals/TOGGLE_ABOUT_MODAL';
const SHOW_PIN_CHANGE_MODAL = 'globalModals/SHOW_PIN_CHANGE_MODAL';
const HIDE_PIN_CHANGE_MODAL = 'globalModals/HIDE_PIN_CHANGE_MODAL';
const TOGGLE_PIN_REMINDER = 'globalModals/TOGGLE_PIN_REMINDER';
const TOGGLE_SIGNAL_CONNECTIONS_MODAL =
  'globalModals/TOGGLE_SIGNAL_CONNECTIONS_MODAL';
export const SHOW_SEND_ANYWAY_DIALOG = 'globalModals/SHOW_SEND_ANYWAY_DIALOG';
const HIDE_SEND_ANYWAY_DIALOG = 'globalModals/HIDE_SEND_ANYWAY_DIALOG';
const SHOW_GV2_MIGRATION_DIALOG = 'globalModals/SHOW_GV2_MIGRATION_DIALOG';
const CLOSE_GV2_MIGRATION_DIALOG = 'globalModals/CLOSE_GV2_MIGRATION_DIALOG';
const SHOW_STICKER_PACK_PREVIEW = 'globalModals/SHOW_STICKER_PACK_PREVIEW';
const CLOSE_STICKER_PACK_PREVIEW = 'globalModals/CLOSE_STICKER_PACK_PREVIEW';
const CLOSE_ERROR_MODAL = 'globalModals/CLOSE_ERROR_MODAL';
export const SHOW_ERROR_MODAL = 'globalModals/SHOW_ERROR_MODAL';
const CLOSE_DEBUG_LOG_ERROR_MODAL = 'globalModals/CLOSE_DEBUG_LOG_ERROR_MODAL';
const SHOW_DEBUG_LOG_ERROR_MODAL = 'globalModals/SHOW_DEBUG_LOG_ERROR_MODAL';
const TOGGLE_EDIT_NICKNAME_AND_NOTE_MODAL =
  'globalModals/TOGGLE_EDIT_NICKNAME_AND_NOTE_MODAL';
const TOGGLE_GROUP_MEMBER_LABEL_INFO_MODAL =
  'globalModals/TOGGLE_GROUP_MEMBER_LABEL_INFO_MODAL';
const TOGGLE_MESSAGE_REQUEST_ACTIONS_CONFIRMATION =
  'globalModals/TOGGLE_MESSAGE_REQUEST_ACTIONS_CONFIRMATION';
const CLOSE_SHORTCUT_GUIDE_MODAL = 'globalModals/CLOSE_SHORTCUT_GUIDE_MODAL';
const SHOW_SHORTCUT_GUIDE_MODAL = 'globalModals/SHOW_SHORTCUT_GUIDE_MODAL';
const TOGGLE_CONFIRMATION_MODAL = 'globalModals/TOGGLE_CONFIRMATION_MODAL';
const SHOW_EDIT_HISTORY_MODAL = 'globalModals/SHOW_EDIT_HISTORY_MODAL';
const CLOSE_EDIT_HISTORY_MODAL = 'globalModals/CLOSE_EDIT_HISTORY_MODAL';
const TOGGLE_USERNAME_ONBOARDING = 'globalModals/TOGGLE_USERNAME_ONBOARDING';
const TOGGLE_CONFIRM_LEAVE_CALL_MODAL =
  'globalModals/TOGGLE_CONFIRM_LEAVE_CALL_MODAL';
const CLOSE_MEDIA_PERMISSIONS_MODAL =
  'globalModals/CLOSE_MEDIA_PERMISSIONS_MODAL';
const SHOW_MEDIA_PERMISSIONS_MODAL =
  'globalModals/SHOW_MEDIA_PERMISSIONS_MODAL';
const SHOW_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL =
  'globalModals/SHOW_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL';
const HIDE_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL =
  'globalModals/HIDE_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL';
const SHOW_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL =
  'globalModals/SHOW_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL';
const HIDE_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL =
  'globalModals/HIDE_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL';
const TOGGLE_PIN_MESSAGE_DIALOG = 'globalModals/TOGGLE_PIN_MESSAGE_DIALOG';
export const SHOW_TERMINATE_GROUP_FAILED_MODAL =
  'globalModals/SHOW_TERMINATE_GROUP_FAILED_MODAL';
const HIDE_TERMINATE_GROUP_FAILED_MODAL =
  'globalModals/HIDE_TERMINATE_GROUP_FAILED_MODAL';
const TOGGLE_GROUP_V2_JOIN_DIALOG = 'globalModals/TOGGLE_GROUP_V2_JOIN_DIALOG';

export type UserNotFoundModalStateType = ReadonlyDeep<
  | {
      type: 'phoneNumber';
      phoneNumber: string;
    }
  | {
      type: 'username';
      username: string;
    }
>;

type HideTapToViewNotAvailableModalActionType = ReadonlyDeep<{
  type: typeof HIDE_TAP_TO_VIEW_NOT_AVAILABLE_MODAL;
}>;

type ShowTapToViewNotAvailableModalActionType = ReadonlyDeep<{
  type: typeof SHOW_TAP_TO_VIEW_NOT_AVAILABLE_MODAL;
  payload: TapToViewNotAvailableModalData;
}>;

type HideBackfillFailureModalActionType = ReadonlyDeep<{
  type: typeof HIDE_BACKFILL_FAILURE_MODAL;
}>;

type ShowBackfillFailureModalActionType = ReadonlyDeep<{
  type: typeof SHOW_BACKFILL_FAILURE_MODAL;
  payload: BackfillFailureModalKind;
}>;

type HideContactModalActionType = ReadonlyDeep<{
  type: typeof HIDE_CONTACT_MODAL;
}>;

type ShowContactModalActionType = ReadonlyDeep<{
  type: typeof SHOW_CONTACT_MODAL;
  payload: ContactModalStateType;
}>;

type HideWhatsNewModalActionType = ReadonlyDeep<{
  type: typeof HIDE_WHATS_NEW_MODAL;
}>;

type ShowWhatsNewModalActionType = ReadonlyDeep<{
  type: typeof SHOW_WHATS_NEW_MODAL;
}>;

type HideKeyTransparencyErrorDialogActionType = ReadonlyDeep<{
  type: typeof HIDE_KEY_TRANSPARENCY_ERROR_DIALOG;
}>;

type ShowKeyTransparencyErrorDialogActionType = ReadonlyDeep<{
  type: typeof SHOW_KEY_TRANSPARENCY_ERROR_DIALOG;
}>;

type HideKeyTransparencyOnboardingDialogActionType = ReadonlyDeep<{
  type: typeof HIDE_KEY_TRANSPARENCY_ONBOARDING_DIALOG;
}>;

type ShowKeyTransparencyOnboardingDialogActionType = ReadonlyDeep<{
  type: typeof SHOW_KEY_TRANSPARENCY_ONBOARDING_DIALOG;
}>;

type HideUserNotFoundModalActionType = ReadonlyDeep<{
  type: typeof HIDE_SERVICE_ID_NOT_FOUND_MODAL;
}>;

export type ShowUserNotFoundModalActionType = ReadonlyDeep<{
  type: typeof SHOW_SERVICE_ID_NOT_FOUND_MODAL;
  payload: UserNotFoundModalStateType;
}>;

type ToggleDeleteMessagesModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_DELETE_MESSAGES_MODAL;
  payload: DeleteMessagesPropsType | undefined;
}>;

export type ToggleDiscardDraftDialogActionType = ReadonlyDeep<{
  type: typeof TOGGLE_DISCARD_DRAFT_DIALOG;
  payload: DiscardDraftDialogPropsType | null;
}>;

type ToggleDraftGifMessageSendModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_DRAFT_GIF_MESSAGE_SEND_MODAL;
  payload: SmartDraftGifMessageSendModalProps | null;
}>;

type ToggleForwardMessagesModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_FORWARD_MESSAGES_MODAL;
  payload: ForwardMessagesPropsType | undefined;
}>;

export type ToggleConfirmLeaveCallModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_CONFIRM_LEAVE_CALL_MODAL;
  payload: StartCallData | null;
}>;

type ToggleNotePreviewModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_NOTE_PREVIEW_MODAL;
  payload: NotePreviewModalPropsType | null;
}>;

export type ToggleProfileNameWarningModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_PROFILE_NAME_WARNING_MODAL;
  payload?: {
    conversationType: string;
  };
}>;

type ToggleSafetyNumberModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_SAFETY_NUMBER_MODAL;
  payload: string | undefined;
}>;

type ToggleAddUserToAnotherGroupModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_ADD_USER_TO_ANOTHER_GROUP_MODAL;
  payload: string | undefined;
}>;

type ToggleCallLinkAddNameModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_CALL_LINK_ADD_NAME_MODAL;
  payload: string | null;
}>;

type ToggleCallLinkEditModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_CALL_LINK_EDIT_MODAL;
  payload: string | null;
}>;

type ToggleCallLinkPendingParticipantModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_CALL_LINK_PENDING_PARTICIPANT_MODAL;
  payload: string | undefined;
}>;

export type ShowCallQualitySurveyActionType = ReadonlyDeep<{
  type: typeof SHOW_CALL_QUALITY_SURVEY;
  payload: CallQualitySurveyPropsType;
}>;

export type HideCallQualitySurveyActionType = ReadonlyDeep<{
  type: typeof HIDE_CALL_QUALITY_SURVEY;
}>;

type ToggleAboutContactModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_ABOUT_MODAL;
  payload: ContactModalStateType | null;
}>;

type ToggleSignalConnectionsModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_SIGNAL_CONNECTIONS_MODAL;
}>;

type ToggleConfirmationModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_CONFIRMATION_MODAL;
  payload: boolean;
}>;

type ToggleUsernameOnboardingActionType = ReadonlyDeep<{
  type: typeof TOGGLE_USERNAME_ONBOARDING;
}>;

type ShowStoriesSettingsActionType = ReadonlyDeep<{
  type: typeof SHOW_STORIES_SETTINGS;
}>;

type HideStoriesSettingsActionType = ReadonlyDeep<{
  type: typeof HIDE_STORIES_SETTINGS;
}>;

type StartMigrationToGV2ActionType = ReadonlyDeep<{
  type: typeof SHOW_GV2_MIGRATION_DIALOG;
  payload: MigrateToGV2PropsType;
}>;

type ShowScheduleMessageModalActionType = ReadonlyDeep<{
  type: typeof SHOW_SCHEDULE_MESSAGE_MODAL;
  payload: { conversationId: string };
}>;

type HideScheduleMessageModalActionType = ReadonlyDeep<{
  type: typeof HIDE_SCHEDULE_MESSAGE_MODAL;
}>;

type ShowScheduledMessagesEducationActionType = ReadonlyDeep<{
  type: typeof SHOW_SCHEDULED_MESSAGES_EDUCATION;
}>;

type HideScheduledMessagesEducationActionType = ReadonlyDeep<{
  type: typeof HIDE_SCHEDULED_MESSAGES_EDUCATION;
}>;

type CloseGV2MigrationDialogActionType = ReadonlyDeep<{
  type: typeof CLOSE_GV2_MIGRATION_DIALOG;
}>;

export type ShowSendAnywayDialogActionType = ReadonlyDeep<{
  type: typeof SHOW_SEND_ANYWAY_DIALOG;
  payload: SafetyNumberChangedBlockingDataType & {
    untrustedByConversation: RecipientsByConversation;
  };
}>;

type HideSendAnywayDialogActiontype = ReadonlyDeep<{
  type: typeof HIDE_SEND_ANYWAY_DIALOG;
}>;

export type ShowStickerPackPreviewActionType = ReadonlyDeep<{
  type: typeof SHOW_STICKER_PACK_PREVIEW;
  payload: string;
}>;

type CloseStickerPackPreviewActionType = ReadonlyDeep<{
  type: typeof CLOSE_STICKER_PACK_PREVIEW;
}>;

type CloseErrorModalActionType = ReadonlyDeep<{
  type: typeof CLOSE_ERROR_MODAL;
}>;

export type ShowErrorModalActionType = ReadonlyDeep<{
  type: typeof SHOW_ERROR_MODAL;
  payload: ErrorModalDataProps;
}>;

type CloseDebugLogErrorModalActionType = ReadonlyDeep<{
  type: typeof CLOSE_DEBUG_LOG_ERROR_MODAL;
}>;

type ShowDebugLogErrorModalActionType = ReadonlyDeep<{
  type: typeof SHOW_DEBUG_LOG_ERROR_MODAL;
  payload: {
    description?: string;
  };
}>;

type CloseMediaPermissionsModalActionType = ReadonlyDeep<{
  type: typeof CLOSE_MEDIA_PERMISSIONS_MODAL;
}>;

type ShowMediaPermissionsModalActionType = ReadonlyDeep<{
  type: typeof SHOW_MEDIA_PERMISSIONS_MODAL;
  payload: {
    mediaType: 'camera' | 'microphone';
    requestor: 'call' | 'voiceNote';
    osName: 'macos' | 'windows';
    abortController: AbortController;
  };
}>;

type ShowCriticalIdlePrimaryDeviceModalActionType = ReadonlyDeep<{
  type: typeof SHOW_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL;
}>;

type HideCriticalIdlePrimaryDeviceModalActionType = ReadonlyDeep<{
  type: typeof HIDE_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL;
}>;

type ShowLowDiskSpaceBackupImportModalActionType = ReadonlyDeep<{
  type: typeof SHOW_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL;
  payload: {
    bytesNeeded: number;
  };
}>;

type HideLowDiskSpaceBackupImportModalActionType = ReadonlyDeep<{
  type: typeof HIDE_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL;
}>;

type ToggleEditNicknameAndNoteModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_EDIT_NICKNAME_AND_NOTE_MODAL;
  payload: EditNicknameAndNoteModalPropsType | null;
}>;

type ToggleGroupMemberLabelInfoModalActionType = ReadonlyDeep<{
  type: typeof TOGGLE_GROUP_MEMBER_LABEL_INFO_MODAL;
  payload: GroupMemberLabelInfoPropsType | undefined;
}>;

type ToggleMessageRequestActionsConfirmationActionType = ReadonlyDeep<{
  type: typeof TOGGLE_MESSAGE_REQUEST_ACTIONS_CONFIRMATION;
  payload: MessageRequestActionsConfirmationPropsType | null;
}>;

type CloseShortcutGuideModalActionType = ReadonlyDeep<{
  type: typeof CLOSE_SHORTCUT_GUIDE_MODAL;
}>;

type ShowShortcutGuideModalActionType = ReadonlyDeep<{
  type: typeof SHOW_SHORTCUT_GUIDE_MODAL;
}>;

type ShowEditHistoryModalActionType = ReadonlyDeep<{
  type: typeof SHOW_EDIT_HISTORY_MODAL;
  payload: {
    messages: EditHistoryMessagesType;
  };
}>;

type CloseEditHistoryModalActionType = ReadonlyDeep<{
  type: typeof CLOSE_EDIT_HISTORY_MODAL;
}>;

type TogglePinMessageDialogActionType = ReadonlyDeep<{
  type: typeof TOGGLE_PIN_MESSAGE_DIALOG;
  payload: PinMessageDialogData | null;
}>;

type HidePinChangeModalActionType = ReadonlyDeep<{
  type: typeof HIDE_PIN_CHANGE_MODAL;
}>;

type ShowPinChangeModalActionType = ReadonlyDeep<{
  type: typeof SHOW_PIN_CHANGE_MODAL;
}>;

// Not to be confused with pinned messages
type TogglePinReminderActionType = ReadonlyDeep<{
  type: typeof TOGGLE_PIN_REMINDER;
  payload: PinReminderState;
}>;

export type ShowTerminateGroupFailedModalActionType = ReadonlyDeep<{
  type: typeof SHOW_TERMINATE_GROUP_FAILED_MODAL;
  payload: {
    conversationId: string;
    options?: { deleteData: boolean };
  };
}>;

type HideTerminateGroupFailedModalActionType = ReadonlyDeep<{
  type: typeof HIDE_TERMINATE_GROUP_FAILED_MODAL;
}>;

type ToggleGroupV2JoinDialogActionType = ReadonlyDeep<{
  type: typeof TOGGLE_GROUP_V2_JOIN_DIALOG;
  payload: boolean;
}>;

export type GlobalModalsActionType = ReadonlyDeep<
  | CloseEditHistoryModalActionType
  | CloseDebugLogErrorModalActionType
  | CloseErrorModalActionType
  | CloseMediaPermissionsModalActionType
  | CloseGV2MigrationDialogActionType
  | CloseShortcutGuideModalActionType
  | CloseStickerPackPreviewActionType
  | HideBackfillFailureModalActionType
  | HideCallQualitySurveyActionType
  | HideContactModalActionType
  | HideCriticalIdlePrimaryDeviceModalActionType
  | HideKeyTransparencyErrorDialogActionType
  | HideKeyTransparencyOnboardingDialogActionType
  | HideLowDiskSpaceBackupImportModalActionType
  | HidePinChangeModalActionType
  | HideSendAnywayDialogActiontype
  | HideStoriesSettingsActionType
  | HideTapToViewNotAvailableModalActionType
  | HideTerminateGroupFailedModalActionType
  | HideUserNotFoundModalActionType
  | HideWhatsNewModalActionType
  | HideScheduleMessageModalActionType
  | HideScheduledMessagesEducationActionType
  | MessageChangedActionType
  | MessageDeletedActionType
  | ShowBackfillFailureModalActionType
  | ShowCallQualitySurveyActionType
  | ShowCriticalIdlePrimaryDeviceModalActionType
  | ShowContactModalActionType
  | ShowDebugLogErrorModalActionType
  | ShowEditHistoryModalActionType
  | ShowErrorModalActionType
  | ShowKeyTransparencyErrorDialogActionType
  | ShowKeyTransparencyOnboardingDialogActionType
  | ShowLowDiskSpaceBackupImportModalActionType
  | ShowMediaPermissionsModalActionType
  | ShowPinChangeModalActionType
  | ShowSendAnywayDialogActionType
  | ShowShortcutGuideModalActionType
  | ShowStickerPackPreviewActionType
  | ShowStoriesSettingsActionType
  | ShowTapToViewNotAvailableModalActionType
  | ShowTerminateGroupFailedModalActionType
  | ShowUserNotFoundModalActionType
  | ShowWhatsNewModalActionType
  | ShowScheduleMessageModalActionType
  | ShowScheduledMessagesEducationActionType
  | StartMigrationToGV2ActionType
  | ToggleAboutContactModalActionType
  | ToggleAddUserToAnotherGroupModalActionType
  | ToggleCallLinkAddNameModalActionType
  | ToggleCallLinkEditModalActionType
  | ToggleCallLinkPendingParticipantModalActionType
  | ToggleConfirmationModalActionType
  | ToggleConfirmLeaveCallModalActionType
  | ToggleDeleteMessagesModalActionType
  | ToggleDiscardDraftDialogActionType
  | ToggleDraftGifMessageSendModalActionType
  | ToggleEditNicknameAndNoteModalActionType
  | ToggleForwardMessagesModalActionType
  | ToggleGroupMemberLabelInfoModalActionType
  | ToggleGroupV2JoinDialogActionType
  | ToggleMessageRequestActionsConfirmationActionType
  | ToggleNotePreviewModalActionType
  | TogglePinReminderActionType
  | ToggleProfileNameWarningModalActionType
  | ToggleSafetyNumberModalActionType
  | ToggleSignalConnectionsModalActionType
  | ToggleUsernameOnboardingActionType
  | TogglePinMessageDialogActionType
>;

// Action Creators

export const actions = {
  closeDebugLogErrorModal,
  closeEditHistoryModal,
  closeErrorModal,
  closeGV2MigrationDialog,
  closeShortcutGuideModal,
  closeStickerPackPreview,
  closeMediaPermissionsModal,
  ensureSystemMediaPermissions,
  finishKeyTransparencyOnboarding,
  hideBackfillFailureModal,
  hideBlockingSafetyNumberChangeDialog,
  hideCallQualitySurvey,
  hideContactModal,
  hideCriticalIdlePrimaryDeviceModal,
  hideKeyTransparencyErrorDialog,
  hideKeyTransparencyOnboardingDialog,
  hideLowDiskSpaceBackupImportModal,
  hidePinChangeModal,
  hideStoriesSettings,
  hideTapToViewNotAvailableModal,
  hideTerminateGroupFailedModal,
  hideUserNotFoundModal,
  hideWhatsNewModal,
  maybeShowPinReminder,
  showBackfillFailureModal,
  showBlockingSafetyNumberChangeDialog,
  showCallQualitySurvey,
  showContactModal,
  showCriticalIdlePrimaryDeviceModal,
  showDebugLogErrorModal,
  showEditHistoryModal,
  showErrorModal,
  showGV2MigrationDialog,
  showKeyTransparencyErrorDialog,
  showKeyTransparencyOnboardingDialog,
  showLowDiskSpaceBackupImportModal,
  showPinChangeModal,
  showShareCallLinkViaSignal,
  showShortcutGuideModal,
  showStickerPackPreview,
  showStoriesSettings,
  showTapToViewNotAvailableModal,
  showTerminateGroupFailedModal,
  showUserNotFoundModal,
  showWhatsNewModal,
  submitPinChangeModal,
  toggleAboutContactModal,
  toggleAddUserToAnotherGroupModal,
  toggleCallLinkAddNameModal,
  toggleCallLinkEditModal,
  toggleCallLinkPendingParticipantModal,
  toggleConfirmationModal,
  toggleConfirmLeaveCallModal,
  toggleDeleteMessagesModal,
  toggleDiscardDraftDialog,
  toggleDraftGifMessageSendModal,
  toggleEditNicknameAndNoteModal,
  toggleForwardMessagesModal,
  toggleGroupMemberLabelInfoModal,
  toggleGroupV2JoinDialog,
  toggleMessageRequestActionsConfirmation,
  toggleNotePreviewModal,
  togglePinReminder,
  toggleProfileNameWarningModal,
  toggleSafetyNumberModal,
  toggleSignalConnectionsModal,
  toggleUsernameOnboarding,
  showScheduleMessageModal,
  hideScheduleMessageModal,
  showScheduledMessagesEducation,
  hideScheduledMessagesEducation,
  showPinMessageDialog,
  hidePinMessageDialog,
};

export const useGlobalModalActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

function hideTapToViewNotAvailableModal(): HideTapToViewNotAvailableModalActionType {
  return {
    type: HIDE_TAP_TO_VIEW_NOT_AVAILABLE_MODAL,
  };
}

function showScheduleMessageModal(
  conversationId: string
): ShowScheduleMessageModalActionType {
  return {
    type: SHOW_SCHEDULE_MESSAGE_MODAL,
    payload: { conversationId },
  };
}

function hideScheduleMessageModal(): HideScheduleMessageModalActionType {
  return {
    type: HIDE_SCHEDULE_MESSAGE_MODAL,
  };
}

function showScheduledMessagesEducation(): ShowScheduledMessagesEducationActionType {
  return {
    type: SHOW_SCHEDULED_MESSAGES_EDUCATION,
  };
}

function hideScheduledMessagesEducation(): HideScheduledMessagesEducationActionType {
  return {
    type: HIDE_SCHEDULED_MESSAGES_EDUCATION,
  };
}

function showTapToViewNotAvailableModal(
  payload: TapToViewNotAvailableModalData
): ShowTapToViewNotAvailableModalActionType {
  return {
    type: SHOW_TAP_TO_VIEW_NOT_AVAILABLE_MODAL,
    payload,
  };
}

function showBackfillFailureModal(
  payload: BackfillFailureModalKind
): ShowBackfillFailureModalActionType {
  return {
    type: SHOW_BACKFILL_FAILURE_MODAL,
    payload,
  };
}

function hideBackfillFailureModal(): HideBackfillFailureModalActionType {
  return {
    type: HIDE_BACKFILL_FAILURE_MODAL,
  };
}

function showCallQualitySurvey(
  payload: CallQualitySurveyPropsType
): ShowCallQualitySurveyActionType {
  return {
    type: SHOW_CALL_QUALITY_SURVEY,
    payload,
  };
}

export function hideCallQualitySurvey(): SyncStateThunk<HideCallQualitySurveyActionType> {
  return dispatch => {
    window.IPC.closeDebugLog();
    window.IPC.closeCallDiagnostic();
    dispatch({ type: HIDE_CALL_QUALITY_SURVEY });
  };
}

function hideContactModal(): HideContactModalActionType {
  return {
    type: HIDE_CONTACT_MODAL,
  };
}

function showContactModal({
  activeCallDemuxId,
  contactId,
  conversationId,
}: {
  contactId: string;
  conversationId?: string;
  activeCallDemuxId?: number;
}): ShowContactModalActionType {
  return {
    type: SHOW_CONTACT_MODAL,
    payload: {
      activeCallDemuxId,
      contactId,
      conversationId,
    },
  };
}

function hideWhatsNewModal(): HideWhatsNewModalActionType {
  return {
    type: HIDE_WHATS_NEW_MODAL,
  };
}

function showWhatsNewModal(): ShowWhatsNewModalActionType {
  return {
    type: SHOW_WHATS_NEW_MODAL,
  };
}

function hideKeyTransparencyErrorDialog(): HideKeyTransparencyErrorDialogActionType {
  return {
    type: HIDE_KEY_TRANSPARENCY_ERROR_DIALOG,
  };
}

function showKeyTransparencyErrorDialog(): ShowKeyTransparencyErrorDialogActionType {
  return {
    type: SHOW_KEY_TRANSPARENCY_ERROR_DIALOG,
  };
}

function hideKeyTransparencyOnboardingDialog(): HideKeyTransparencyOnboardingDialogActionType {
  return {
    type: HIDE_KEY_TRANSPARENCY_ONBOARDING_DIALOG,
  };
}

function showKeyTransparencyOnboardingDialog(): ShowKeyTransparencyOnboardingDialogActionType {
  return {
    type: SHOW_KEY_TRANSPARENCY_ONBOARDING_DIALOG,
  };
}

function hideUserNotFoundModal(): HideUserNotFoundModalActionType {
  return {
    type: HIDE_SERVICE_ID_NOT_FOUND_MODAL,
  };
}

function showUserNotFoundModal(
  payload: UserNotFoundModalStateType
): ShowUserNotFoundModalActionType {
  return {
    type: SHOW_SERVICE_ID_NOT_FOUND_MODAL,
    payload,
  };
}

function hideStoriesSettings(): HideStoriesSettingsActionType {
  return { type: HIDE_STORIES_SETTINGS };
}

function showStoriesSettings(): ShowStoriesSettingsActionType {
  return { type: SHOW_STORIES_SETTINGS };
}

function showGV2MigrationDialog(
  conversationId: string
): AsyncStateThunk<StartMigrationToGV2ActionType> {
  return async dispatch => {
    const conversation = window.ConversationController.get(conversationId);
    if (!conversation) {
      throw new Error(
        'showGV2MigrationDialog: Expected a conversation to be found. Doing nothing'
      );
    }

    const idForLogging = conversation.idForLogging();

    if (!isGroupV1(conversation.attributes)) {
      throw new Error(
        `showGV2MigrationDialog/${idForLogging}: Cannot start, not a GroupV1 group`
      );
    }

    // Note: this call will throw if, after generating member lists, we are no longer a
    //   member or are in the pending member list.
    const { droppedGV2MemberIds, pendingMembersV2 } =
      await longRunningTaskWrapper({
        idForLogging,
        name: 'getGroupMigrationMembers',
        task: () => getGroupMigrationMembers(conversation),
      });

    const invitedMemberIds = pendingMembersV2.map(
      (item: GroupV2PendingMemberType) => item.serviceId
    );

    dispatch({
      type: SHOW_GV2_MIGRATION_DIALOG,
      payload: {
        areWeInvited: false,
        conversationId,
        droppedMemberIds: droppedGV2MemberIds,
        hasMigrated: false,
        invitedMemberIds,
      },
    });
  };
}

function closeGV2MigrationDialog(): CloseGV2MigrationDialogActionType {
  return {
    type: CLOSE_GV2_MIGRATION_DIALOG,
  };
}

function toggleDeleteMessagesModal(
  props: DeleteMessagesPropsType | undefined
): ToggleDeleteMessagesModalActionType {
  return {
    type: TOGGLE_DELETE_MESSAGES_MODAL,
    payload: props,
  };
}

function toggleDiscardDraftDialog(
  props: DiscardDraftDialogPropsType | null
): ToggleDiscardDraftDialogActionType {
  return {
    type: TOGGLE_DISCARD_DRAFT_DIALOG,
    payload: props,
  };
}

function toggleDraftGifMessageSendModal(
  props: SmartDraftGifMessageSendModalProps | null
): ToggleDraftGifMessageSendModalActionType {
  return {
    type: TOGGLE_DRAFT_GIF_MESSAGE_SEND_MODAL,
    payload: props,
  };
}

function toMessageForwardDraft(
  props: ForwardMessagePropsType,
  getConversation: GetConversationByIdType
): MessageForwardDraft {
  return {
    attachments: props.attachments ?? [],
    bodyRanges: hydrateRanges(props.bodyRanges, getConversation),
    hasContact: Boolean(props.contact),
    isSticker: Boolean(props.isSticker),
    messageBody: props.text,
    originalMessageId: props.id,
    previews: props.previews ?? [],
  };
}

export type ForwardMessagesPayload = ReadonlyDeep<
  | {
      type: ForwardMessagesModalType.Forward;
      messageIds: ReadonlyArray<string>;
    }
  | {
      type:
        | ForwardMessagesModalType.ForwardAttachment
        | ForwardMessagesModalType.ShareCallLink;
      draft: MessageForwardDraft;
    }
>;

function toggleForwardMessagesModal(
  payload: ForwardMessagesPayload | null,
  onForward?: () => void
): AsyncStateThunk<ToggleForwardMessagesModalActionType> {
  return async (dispatch, getState) => {
    if (payload == null) {
      dispatch({
        type: TOGGLE_FORWARD_MESSAGES_MODAL,
        payload: undefined,
      });
      return;
    }

    let messageDrafts: ReadonlyArray<MessageForwardDraft>;
    const hasMediaBackups = getHasMediaBackups(getState());

    if (payload.type === ForwardMessagesModalType.Forward) {
      const messages = await Promise.all(
        payload.messageIds.map(messageId => getMessageById(messageId))
      );
      for (const message of messages) {
        if (message != null && !canForward(message.attributes)) {
          log.warn('toggleForwardMessagesModal: Cannot forward message');
          return;
        }
      }

      messageDrafts = await Promise.all(
        payload.messageIds.map(async messageId => {
          const message = await getMessageById(messageId);
          if (!message) {
            throw new Error(
              'toggleForwardMessagesModal: failed to find target message'
            );
          }
          const { attachments = [] } = message.attributes;

          if (
            !attachments.every(
              attachment =>
                isDownloaded(attachment) ||
                !isDownloadableOrBackfillable({
                  attachment,
                  attachmentType: 'attachment',
                  isStory: message.attributes.type === 'story',
                  hasMediaBackups,
                })
            )
          ) {
            void dispatch(
              conversationsActions.kickOffAttachmentDownload({ messageId })
            );
          }

          const state = getState();
          const messagePropsSelector = getMessagePropsSelector(state);
          const conversationSelector = getConversationSelector(state);

          const messageProps = messagePropsSelector(message.attributes);
          const messageDraft = toMessageForwardDraft(
            {
              ...messageProps,
              attachments: (messageProps.attachments ?? []).filter(attachment =>
                isDownloadableOrBackfillable({
                  attachment,
                  attachmentType: 'attachment',
                  isStory: message.attributes.type === 'story',
                  hasMediaBackups,
                })
              ),
            },
            conversationSelector
          );

          return messageDraft;
        })
      );
    } else if (
      payload.type === ForwardMessagesModalType.ForwardAttachment ||
      payload.type === ForwardMessagesModalType.ShareCallLink
    ) {
      messageDrafts = [payload.draft];
    } else {
      throw missingCaseError(payload.type);
    }

    messageDrafts = await Promise.all(
      messageDrafts.map(async draft => {
        if (draft.attachments == null) {
          return draft;
        }
        return {
          ...draft,
          attachments: await Promise.all(
            draft.attachments.map(async attachment => {
              if (attachment.path == null) {
                return attachment;
              }

              return {
                ...attachment,
                reuseToken: await DataWriter.protectAttachmentPathFromDeletion({
                  path: attachment.path,
                }),
              };
            })
          ),
        };
      })
    );

    dispatch({
      type: TOGGLE_FORWARD_MESSAGES_MODAL,
      payload: { type: payload.type, messageDrafts, onForward },
    });
  };
}

async function releaseForwardMessagesAttachments(
  props: ForwardMessagesPropsType | undefined
): Promise<void> {
  if (props == null) {
    return;
  }

  await Promise.all(
    props.messageDrafts.map(async draft => {
      if (draft.attachments == null) {
        return;
      }

      await Promise.all(
        draft.attachments.map(async attachment => {
          if (attachment.path == null) {
            return;
          }
          await DataWriter.releaseAttachmentPathProtections(attachment);
          await maybeDeleteAttachmentFile(attachment.path);
        })
      );
    })
  );
}

function showShareCallLinkViaSignal(
  callLink: CallLinkType,
  i18n: LocalizerType
): SyncStateThunk<ToggleForwardMessagesModalActionType> {
  return dispatch => {
    const url = linkCallRoute
      .toWebUrl({
        key: callLink.rootKey,
      })
      .toString();
    void dispatch(
      toggleForwardMessagesModal({
        type: ForwardMessagesModalType.ShareCallLink,
        draft: {
          originalMessageId: null,
          hasContact: false,
          isSticker: false,
          previews: [
            {
              title: callLink.name,
              url,
              isCallLink: true,
            },
          ],
          messageBody: i18n(
            'icu:ShareCallLinkViaSignal__DraftMessageText',
            { url },
            { bidi: 'strip' }
          ),
        },
      })
    );
  };
}

export function toggleConfirmLeaveCallModal(
  payload: StartCallData | null
): ToggleConfirmLeaveCallModalActionType {
  return {
    type: TOGGLE_CONFIRM_LEAVE_CALL_MODAL,
    payload,
  };
}

function toggleNotePreviewModal(
  payload: NotePreviewModalPropsType | null
): ToggleNotePreviewModalActionType {
  return {
    type: TOGGLE_NOTE_PREVIEW_MODAL,
    payload,
  };
}

function toggleProfileNameWarningModal(
  conversationType?: string
): ToggleProfileNameWarningModalActionType {
  return {
    type: TOGGLE_PROFILE_NAME_WARNING_MODAL,
    payload: conversationType ? { conversationType } : undefined,
  };
}

function toggleSafetyNumberModal(
  safetyNumberModalContactId?: string
): SyncStateThunk<
  | ShowKeyTransparencyOnboardingDialogActionType
  | ToggleSafetyNumberModalActionType
> {
  return dispatch => {
    if (
      isKeyTransparencyAvailable() &&
      safetyNumberModalContactId != null &&
      !itemStorage.get('hasSeenKeyTransparencyOnboarding')
    ) {
      dispatch(showKeyTransparencyOnboardingDialog());
    }
    dispatch({
      type: TOGGLE_SAFETY_NUMBER_MODAL,
      payload: safetyNumberModalContactId,
    });
  };
}

function toggleAddUserToAnotherGroupModal(
  contactId?: string
): ToggleAddUserToAnotherGroupModalActionType {
  return {
    type: TOGGLE_ADD_USER_TO_ANOTHER_GROUP_MODAL,
    payload: contactId,
  };
}

function toggleCallLinkAddNameModal(
  roomId: string | null
): ToggleCallLinkAddNameModalActionType {
  return {
    type: TOGGLE_CALL_LINK_ADD_NAME_MODAL,
    payload: roomId,
  };
}

function toggleCallLinkEditModal(
  roomId: string | null
): ToggleCallLinkEditModalActionType {
  return {
    type: TOGGLE_CALL_LINK_EDIT_MODAL,
    payload: roomId,
  };
}

function toggleCallLinkPendingParticipantModal(
  contactId?: string
): ToggleCallLinkPendingParticipantModalActionType {
  return {
    type: TOGGLE_CALL_LINK_PENDING_PARTICIPANT_MODAL,
    payload: contactId,
  };
}

function toggleAboutContactModal(
  payload: ContactModalStateType | null
): ToggleAboutContactModalActionType {
  return {
    type: TOGGLE_ABOUT_MODAL,
    payload,
  };
}

function toggleSignalConnectionsModal(): ToggleSignalConnectionsModalActionType {
  return {
    type: TOGGLE_SIGNAL_CONNECTIONS_MODAL,
  };
}

function toggleConfirmationModal(
  isOpen: boolean
): ToggleConfirmationModalActionType {
  return {
    type: TOGGLE_CONFIRMATION_MODAL,
    payload: isOpen,
  };
}

function hidePinChangeModal(): HidePinChangeModalActionType {
  return {
    type: HIDE_PIN_CHANGE_MODAL,
  };
}

function showPinChangeModal(): ShowPinChangeModalActionType {
  return {
    type: SHOW_PIN_CHANGE_MODAL,
  };
}

function submitPinChangeModal(
  pin: string
): AsyncStateThunk<HidePinChangeModalActionType | ToastActionType> {
  return async dispatch => {
    try {
      await itemStorage.put('svrPin', pin);
      await registrationJobQueue.add({
        type: 'StoreSVR',
        id: generateUuid(),
        reason: 'submitPinChangeModal',
      });
      drop(pinReminderService.resetPinReminderTimes());

      dispatch(showToast({ toastType: ToastType.PinChangeCompleted }));
    } catch (error) {
      log.error(`submitPinChangeModal: error changing PIN`, toLogFormat(error));
    }

    dispatch({
      type: HIDE_PIN_CHANGE_MODAL,
    });
  };
}

function maybeShowPinReminder(): AsyncStateThunk<TogglePinReminderActionType> {
  return async (dispatch, getState) => {
    // Ignore if pin reminder megaphone or dialog is visible
    const existingState = getState().globalModals.pinReminderState;
    if (existingState !== PinReminderState.None) {
      return;
    }

    dispatch({
      type: TOGGLE_PIN_REMINDER,
      payload: PinReminderState.Megaphone,
    });
  };
}

function togglePinReminder(
  payload: PinReminderState
): TogglePinReminderActionType {
  return {
    type: TOGGLE_PIN_REMINDER,
    payload,
  };
}

function toggleUsernameOnboarding(): ToggleUsernameOnboardingActionType {
  return { type: TOGGLE_USERNAME_ONBOARDING };
}

function showBlockingSafetyNumberChangeDialog(
  untrustedByConversation: RecipientsByConversation,
  explodedPromise: ExplodePromiseResultType<boolean>,
  source?: SafetyNumberChangeSource
): SyncStateThunk<ShowSendAnywayDialogActionType> {
  const promiseUuid = SingleServePromise.set<boolean>(explodedPromise);

  return dispatch => {
    dispatch({
      type: SHOW_SEND_ANYWAY_DIALOG,
      payload: {
        untrustedByConversation,
        promiseUuid,
        source,
      },
    });
  };
}

function hideBlockingSafetyNumberChangeDialog(): HideSendAnywayDialogActiontype {
  return {
    type: HIDE_SEND_ANYWAY_DIALOG,
  };
}

function closeStickerPackPreview(): AsyncStateThunk<CloseStickerPackPreviewActionType> {
  return async (dispatch, getState) => {
    const packId = getState().globalModals.stickerPackPreviewId;

    if (packId && Stickers.getStickerPack(packId) !== undefined) {
      await Stickers.removeEphemeralPack(packId);
    }

    dispatch({
      type: CLOSE_STICKER_PACK_PREVIEW,
    });
  };
}

export function showStickerPackPreview(
  packId: string,
  packKey: string
): ShowStickerPackPreviewActionType {
  // Intentionally not awaiting this so that we can show the modal right away.
  // The modal has a loading spinner on it.
  void Stickers.downloadEphemeralPack(packId, packKey);

  return {
    type: SHOW_STICKER_PACK_PREVIEW,
    payload: packId,
  };
}

function closeErrorModal(): CloseErrorModalActionType {
  return {
    type: CLOSE_ERROR_MODAL,
  };
}

function showErrorModal(
  payload: ErrorModalDataProps
): ShowErrorModalActionType {
  return {
    type: SHOW_ERROR_MODAL,
    payload,
  };
}

function closeDebugLogErrorModal(): CloseDebugLogErrorModalActionType {
  return {
    type: CLOSE_DEBUG_LOG_ERROR_MODAL,
  };
}

function showDebugLogErrorModal({
  description,
}: {
  description?: string;
}): ShowDebugLogErrorModalActionType {
  return {
    type: SHOW_DEBUG_LOG_ERROR_MODAL,
    payload: {
      description,
    },
  };
}

function closeMediaPermissionsModal(): CloseMediaPermissionsModalActionType {
  return {
    type: CLOSE_MEDIA_PERMISSIONS_MODAL,
  };
}

const MEDIA_PERMISSIONS_POLL_INTERVAL = SECOND;

function ensureSystemMediaPermissions(
  mediaType: 'camera' | 'microphone',
  requestor: 'call' | 'voiceNote'
): AsyncStateThunk<
  ShowMediaPermissionsModalActionType | CloseMediaPermissionsModalActionType
> {
  return async dispatch => {
    // getMediaAccessStatus is only implemented on macOS and Windows
    if (!OS.isMacOS() && !OS.isWindows()) {
      return;
    }

    const status = await window.IPC.getMediaAccessStatus(mediaType);
    if (status !== 'denied') {
      return;
    }

    const logId = `ensureSystemMediaPermissions(${mediaType}, ${requestor})`;
    log.warn(`${logId}: permission denied, showing UI`);

    const abortController = new AbortController();
    dispatch({
      type: SHOW_MEDIA_PERMISSIONS_MODAL,
      payload: {
        mediaType,
        requestor,
        osName: OS.isWindows() ? 'windows' : 'macos',
        abortController,
      },
    });

    const { signal } = abortController;
    while (!signal.aborted) {
      // oxlint-disable-next-line no-await-in-loop
      await sleep(MEDIA_PERMISSIONS_POLL_INTERVAL, signal);

      // oxlint-disable-next-line no-await-in-loop
      const updatedStatus = await window.IPC.getMediaAccessStatus(mediaType);
      if (signal.aborted) {
        throw new Error('ensureSystemMediaPermissions: modal dismissed');
      }

      if (updatedStatus !== 'denied') {
        break;
      }
    }

    dispatch({ type: CLOSE_MEDIA_PERMISSIONS_MODAL });
  };
}

function finishKeyTransparencyOnboarding(): AsyncStateThunk<HideKeyTransparencyOnboardingDialogActionType> {
  return async dispatch => {
    await itemStorage.put('hasSeenKeyTransparencyOnboarding', true);
    dispatch(hideKeyTransparencyOnboardingDialog());
  };
}

function showCriticalIdlePrimaryDeviceModal(): ShowCriticalIdlePrimaryDeviceModalActionType {
  return {
    type: SHOW_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL,
  };
}

function hideCriticalIdlePrimaryDeviceModal(): AsyncStateThunk<HideCriticalIdlePrimaryDeviceModalActionType> {
  return async dispatch => {
    await onCriticalIdlePrimaryDeviceModalDismissed();
    dispatch({
      type: HIDE_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL,
    });
  };
}

function showLowDiskSpaceBackupImportModal(
  bytesNeeded: number
): ShowLowDiskSpaceBackupImportModalActionType {
  return {
    type: SHOW_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL,
    payload: {
      bytesNeeded,
    },
  };
}

function hideLowDiskSpaceBackupImportModal(): HideLowDiskSpaceBackupImportModalActionType {
  return {
    type: HIDE_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL,
  };
}

function showTerminateGroupFailedModal(
  conversationId: string,
  options?: { deleteData: boolean }
): ShowTerminateGroupFailedModalActionType {
  return {
    type: SHOW_TERMINATE_GROUP_FAILED_MODAL,
    payload: {
      conversationId,
      options,
    },
  };
}

function hideTerminateGroupFailedModal(): HideTerminateGroupFailedModalActionType {
  return {
    type: HIDE_TERMINATE_GROUP_FAILED_MODAL,
  };
}

function toggleGroupV2JoinDialog(
  open: boolean
): ToggleGroupV2JoinDialogActionType {
  return {
    type: TOGGLE_GROUP_V2_JOIN_DIALOG,
    payload: open,
  };
}

function toggleEditNicknameAndNoteModal(
  payload: EditNicknameAndNoteModalPropsType | null
): ToggleEditNicknameAndNoteModalActionType {
  return {
    type: TOGGLE_EDIT_NICKNAME_AND_NOTE_MODAL,
    payload,
  };
}

export type ToggleGroupMemberLabelInfoModalType = ReadonlyDeep<
  ActionCreator<typeof toggleGroupMemberLabelInfoModal>
>;
function toggleGroupMemberLabelInfoModal(
  payload: GroupMemberLabelInfoPropsType | undefined
): ToggleGroupMemberLabelInfoModalActionType {
  return {
    type: TOGGLE_GROUP_MEMBER_LABEL_INFO_MODAL,
    payload,
  };
}

function toggleMessageRequestActionsConfirmation(
  payload: {
    conversationId: string;
    state: MessageRequestState;
  } | null
): ToggleMessageRequestActionsConfirmationActionType {
  return {
    type: TOGGLE_MESSAGE_REQUEST_ACTIONS_CONFIRMATION,
    payload,
  };
}

function closeShortcutGuideModal(): CloseShortcutGuideModalActionType {
  return {
    type: CLOSE_SHORTCUT_GUIDE_MODAL,
  };
}

function showShortcutGuideModal(): ShowShortcutGuideModalActionType {
  return {
    type: SHOW_SHORTCUT_GUIDE_MODAL,
  };
}

function copyOverMessageAttributesIntoEditHistory(
  messageAttributes: ReadonlyDeep<ReadonlyMessageAttributesType>
): EditHistoryMessagesType | undefined {
  if (!messageAttributes.editHistory) {
    return;
  }

  return messageAttributes.editHistory.map(editedMessageAttributes => ({
    ...messageAttributes,
    // Always take attachments from the edited message (they might be absent)
    attachments: undefined,
    editMessageTimestamp: undefined,
    quote: undefined,
    preview: [],
    ...editedMessageAttributes,
    // For timestamp uniqueness of messages
    sent_at: editedMessageAttributes.timestamp,
  }));
}

function showEditHistoryModal(
  messageId: string
): AsyncStateThunk<ShowEditHistoryModalActionType> {
  return async dispatch => {
    const message = await getMessageById(messageId);
    if (!message) {
      throw new Error('showEditHistoryModal: failed to find target message');
    }

    const nextEditHistoryMessages = copyOverMessageAttributesIntoEditHistory(
      message.attributes
    );

    if (!nextEditHistoryMessages) {
      log.warn('showEditHistoryModal: no edit history for message');
      return;
    }

    dispatch({
      type: SHOW_EDIT_HISTORY_MODAL,
      payload: {
        messages: nextEditHistoryMessages,
      },
    });
  };
}

function closeEditHistoryModal(): CloseEditHistoryModalActionType {
  return {
    type: CLOSE_EDIT_HISTORY_MODAL,
  };
}

function copyOverMessageAttributesIntoForwardMessages(
  messageDrafts: ReadonlyArray<MessageForwardDraft>,
  attributes: ReadonlyDeep<ReadonlyMessageAttributesType>
): ReadonlyArray<MessageForwardDraft> {
  const hasMediaBackups = backupsService.hasMediaBackups();
  return messageDrafts.map(messageDraft => {
    if (messageDraft.originalMessageId !== attributes.id) {
      return messageDraft;
    }

    const draftAttachments = messageDraft.attachments ?? [];
    const sourceAttachments = attributes.attachments ?? [];

    // Deduplicated attachments can share a path, each with its own token
    const unmatched = new Map<string, Array<AttachmentForUIType>>();
    for (const attachment of draftAttachments) {
      if (attachment.path != null && attachment.reuseToken != null) {
        const samePath = unmatched.get(attachment.path) ?? [];
        unmatched.set(attachment.path, [...samePath, attachment]);
      }
    }

    const attachments = sourceAttachments.map(attachment => {
      const props = getPropsForAttachment(
        attachment,
        'attachment',
        attributes,
        {
          hasMediaBackups,
        }
      );
      // The message's own reuseToken isn't ours to release
      const unprotected = { ...props, reuseToken: undefined };
      if (attachment.path == null) {
        return unprotected;
      }
      const samePath = unmatched.get(attachment.path);
      if (samePath == null) {
        return unprotected;
      }
      const match = samePath.shift();
      if (match == null) {
        return unprotected;
      }
      return { ...props, reuseToken: match.reuseToken };
    });

    // Keep attachments the message no longer has (e.g. deleted for everyone),
    // so closing the modal still releases their protection
    return {
      ...messageDraft,
      attachments: [...attachments, ...Array.from(unmatched.values()).flat()],
    };
  });
}

function showPinMessageDialog(
  messageId: string,
  isPinningDisappearingMessage: boolean
): AsyncStateThunk<TogglePinMessageDialogActionType> {
  return async (dispatch, getState) => {
    const hasMaxPinnedMessages = getHasMaxPinnedMessages(getState());
    dispatch({
      type: TOGGLE_PIN_MESSAGE_DIALOG,
      payload: {
        messageId,
        hasMaxPinnedMessages,
        isPinningDisappearingMessage,
      },
    });
  };
}

function hidePinMessageDialog(): TogglePinMessageDialogActionType {
  return {
    type: TOGGLE_PIN_MESSAGE_DIALOG,
    payload: null,
  };
}

// Reducer

export function getEmptyState(): GlobalModalsStateType {
  return {
    aboutContactModalState: null,
    backfillFailureModalKind: null,
    hasConfirmationModal: false,
    callLinkAddNameModalRoomId: null,
    callLinkEditModalRoomId: null,
    callLinkPendingParticipantContactId: undefined,
    callQualitySurveyProps: null,
    confirmLeaveCallModalState: null,
    criticalIdlePrimaryDeviceModal: false,
    discardDraftDialogProps: null,
    draftGifMessageSendModalProps: null,
    editNicknameAndNoteModalProps: null,
    errorModalProps: null,
    isPinChangeModalVisible: false,
    isProfileNameWarningModalVisible: false,
    profileNameWarningModalConversationType: undefined,
    isShortcutGuideModalVisible: false,
    isSignalConnectionsVisible: false,
    isStoriesSettingsVisible: false,
    isWhatsNewVisible: false,
    isKeyTransparencyErrorVisible: false,
    isKeyTransparencyOnboardingVisible: false,
    isScheduleMessageModalVisible: false,
    scheduleMessageModalConversationId: null,
    isScheduledMessagesEducationVisible: false,
    lowDiskSpaceBackupImportModal: null,
    pinReminderState: PinReminderState.None,
    usernameOnboardingState: UsernameOnboardingState.NeverShown,
    messageRequestActionsConfirmationProps: null,
    tapToViewNotAvailableModalData: null,
    notePreviewModalProps: null,
    pinMessageDialogData: null,
    terminateGroupFailedModal: null,
    groupV2JoinDialogOpen: false,
  };
}

export function reducer(
  state: Readonly<GlobalModalsStateType> = getEmptyState(),
  action: Readonly<GlobalModalsActionType>
): GlobalModalsStateType {
  if (action.type === TOGGLE_ABOUT_MODAL) {
    return {
      ...state,
      aboutContactModalState: action.payload,
    };
  }

  if (action.type === TOGGLE_CONFIRM_LEAVE_CALL_MODAL) {
    return {
      ...state,
      confirmLeaveCallModalState: action.payload,
    };
  }

  if (action.type === SHOW_CALL_QUALITY_SURVEY) {
    return {
      ...state,
      callQualitySurveyProps: action.payload,
    };
  }

  if (action.type === HIDE_CALL_QUALITY_SURVEY) {
    return {
      ...state,
      callQualitySurveyProps: null,
    };
  }

  if (action.type === TOGGLE_NOTE_PREVIEW_MODAL) {
    return {
      ...state,
      notePreviewModalProps: action.payload,
    };
  }

  if (action.type === TOGGLE_PROFILE_NAME_WARNING_MODAL) {
    return {
      ...state,
      isProfileNameWarningModalVisible: !state.isProfileNameWarningModalVisible,
      profileNameWarningModalConversationType:
        state.isProfileNameWarningModalVisible
          ? undefined
          : action.payload?.conversationType,
    };
  }

  if (action.type === SHOW_WHATS_NEW_MODAL) {
    return {
      ...state,
      isWhatsNewVisible: true,
    };
  }

  if (action.type === HIDE_WHATS_NEW_MODAL) {
    return {
      ...state,
      isWhatsNewVisible: false,
    };
  }

  if (action.type === SHOW_KEY_TRANSPARENCY_ERROR_DIALOG) {
    return {
      ...state,
      isKeyTransparencyErrorVisible: true,
    };
  }

  if (action.type === HIDE_KEY_TRANSPARENCY_ERROR_DIALOG) {
    return {
      ...state,
      isKeyTransparencyErrorVisible: false,
    };
  }

  if (action.type === SHOW_KEY_TRANSPARENCY_ONBOARDING_DIALOG) {
    return {
      ...state,
      isKeyTransparencyOnboardingVisible: true,
    };
  }

  if (action.type === HIDE_KEY_TRANSPARENCY_ONBOARDING_DIALOG) {
    return {
      ...state,
      isKeyTransparencyOnboardingVisible: false,
    };
  }

  if (action.type === HIDE_SERVICE_ID_NOT_FOUND_MODAL) {
    return {
      ...state,
      userNotFoundModalState: undefined,
    };
  }

  if (action.type === SHOW_SERVICE_ID_NOT_FOUND_MODAL) {
    return {
      ...state,
      userNotFoundModalState: {
        ...action.payload,
      },
    };
  }

  if (action.type === HIDE_TAP_TO_VIEW_NOT_AVAILABLE_MODAL) {
    return {
      ...state,
      tapToViewNotAvailableModalData: null,
    };
  }

  if (action.type === SHOW_TAP_TO_VIEW_NOT_AVAILABLE_MODAL) {
    return {
      ...state,
      tapToViewNotAvailableModalData: action.payload,
    };
  }

  if (action.type === SHOW_BACKFILL_FAILURE_MODAL) {
    return {
      ...state,
      backfillFailureModalKind: action.payload,
    };
  }

  if (action.type === HIDE_BACKFILL_FAILURE_MODAL) {
    return {
      ...state,
      backfillFailureModalKind: null,
    };
  }

  if (action.type === SHOW_CONTACT_MODAL) {
    const ourId = window.ConversationController.getOurConversationIdOrThrow();
    if (action.payload.contactId === ourId) {
      return {
        ...state,
        aboutContactModalState: action.payload,
      };
    }

    return {
      ...state,
      contactModalState: action.payload,
    };
  }

  if (action.type === HIDE_CONTACT_MODAL) {
    return {
      ...state,
      contactModalState: undefined,
    };
  }

  if (action.type === TOGGLE_SAFETY_NUMBER_MODAL) {
    return {
      ...state,
      safetyNumberModalContactId: action.payload,
    };
  }

  if (action.type === TOGGLE_ADD_USER_TO_ANOTHER_GROUP_MODAL) {
    return {
      ...state,
      addUserToAnotherGroupModalContactId: action.payload,
    };
  }

  if (action.type === TOGGLE_CALL_LINK_ADD_NAME_MODAL) {
    return {
      ...state,
      callLinkAddNameModalRoomId: action.payload,
    };
  }

  if (action.type === TOGGLE_CALL_LINK_EDIT_MODAL) {
    return {
      ...state,
      callLinkEditModalRoomId: action.payload,
    };
  }

  if (action.type === TOGGLE_CALL_LINK_PENDING_PARTICIPANT_MODAL) {
    return {
      ...state,
      callLinkPendingParticipantContactId: action.payload,
    };
  }

  if (action.type === TOGGLE_DELETE_MESSAGES_MODAL) {
    return {
      ...state,
      deleteMessagesProps: action.payload,
    };
  }

  if (action.type === TOGGLE_DISCARD_DRAFT_DIALOG) {
    return {
      ...state,
      discardDraftDialogProps: action.payload,
    };
  }

  if (action.type === TOGGLE_DRAFT_GIF_MESSAGE_SEND_MODAL) {
    return {
      ...state,
      draftGifMessageSendModalProps: action.payload,
    };
  }

  if (action.type === TOGGLE_FORWARD_MESSAGES_MODAL) {
    drop(releaseForwardMessagesAttachments(state.forwardMessagesProps));
    return {
      ...state,
      forwardMessagesProps: action.payload,
    };
  }

  if (action.type === HIDE_STORIES_SETTINGS) {
    return {
      ...state,
      isStoriesSettingsVisible: false,
    };
  }

  if (action.type === SHOW_SCHEDULE_MESSAGE_MODAL) {
    return {
      ...state,
      isScheduleMessageModalVisible: true,
      scheduleMessageModalConversationId: action.payload.conversationId,
    };
  }

  if (action.type === HIDE_SCHEDULE_MESSAGE_MODAL) {
    return {
      ...state,
      isScheduleMessageModalVisible: false,
      scheduleMessageModalConversationId: null,
    };
  }

  if (action.type === SHOW_SCHEDULED_MESSAGES_EDUCATION) {
    return {
      ...state,
      isScheduledMessagesEducationVisible: true,
    };
  }

  if (action.type === HIDE_SCHEDULED_MESSAGES_EDUCATION) {
    return {
      ...state,
      isScheduledMessagesEducationVisible: false,
    };
  }

  if (action.type === SHOW_STORIES_SETTINGS) {
    return {
      ...state,
      isStoriesSettingsVisible: true,
    };
  }

  if (action.type === HIDE_PIN_CHANGE_MODAL) {
    return {
      ...state,
      isPinChangeModalVisible: false,
    };
  }

  if (action.type === SHOW_PIN_CHANGE_MODAL) {
    return {
      ...state,
      isPinChangeModalVisible: true,
    };
  }

  if (action.type === TOGGLE_PIN_REMINDER) {
    return {
      ...state,
      pinReminderState: action.payload,
    };
  }

  if (action.type === TOGGLE_SIGNAL_CONNECTIONS_MODAL) {
    return {
      ...state,
      isSignalConnectionsVisible: !state.isSignalConnectionsVisible,
    };
  }

  if (action.type === TOGGLE_CONFIRMATION_MODAL) {
    return {
      ...state,
      hasConfirmationModal: action.payload,
    };
  }

  if (action.type === TOGGLE_USERNAME_ONBOARDING) {
    return {
      ...state,
      usernameOnboardingState:
        state.usernameOnboardingState === UsernameOnboardingState.Open
          ? UsernameOnboardingState.Closed
          : UsernameOnboardingState.Open,
    };
  }

  if (action.type === SHOW_SEND_ANYWAY_DIALOG) {
    const { promiseUuid, source } = action.payload;

    return {
      ...state,
      safetyNumberChangedBlockingData: {
        promiseUuid,
        source,
      },
    };
  }

  if (action.type === HIDE_SEND_ANYWAY_DIALOG) {
    return {
      ...state,
      safetyNumberChangedBlockingData: undefined,
    };
  }

  if (action.type === CLOSE_STICKER_PACK_PREVIEW) {
    return {
      ...state,
      stickerPackPreviewId: undefined,
    };
  }

  if (action.type === SHOW_STICKER_PACK_PREVIEW) {
    return {
      ...state,
      stickerPackPreviewId: action.payload,
    };
  }

  if (action.type === CLOSE_ERROR_MODAL) {
    return {
      ...state,
      errorModalProps: null,
    };
  }

  if (action.type === SHOW_ERROR_MODAL) {
    return {
      ...state,
      errorModalProps: action.payload,
    };
  }

  if (action.type === CLOSE_DEBUG_LOG_ERROR_MODAL) {
    return {
      ...state,
      debugLogErrorModalProps: undefined,
    };
  }

  if (action.type === SHOW_DEBUG_LOG_ERROR_MODAL) {
    return {
      ...state,
      debugLogErrorModalProps: action.payload,
    };
  }

  if (action.type === TOGGLE_EDIT_NICKNAME_AND_NOTE_MODAL) {
    return {
      ...state,
      editNicknameAndNoteModalProps: action.payload,
    };
  }

  if (action.type === TOGGLE_GROUP_MEMBER_LABEL_INFO_MODAL) {
    return {
      ...state,
      groupMemberLabelInfoModalState: action.payload,
    };
  }

  if (action.type === TOGGLE_MESSAGE_REQUEST_ACTIONS_CONFIRMATION) {
    return {
      ...state,
      messageRequestActionsConfirmationProps: action.payload,
    };
  }

  if (action.type === CLOSE_SHORTCUT_GUIDE_MODAL) {
    return {
      ...state,
      isShortcutGuideModalVisible: false,
    };
  }

  if (action.type === SHOW_SHORTCUT_GUIDE_MODAL) {
    return {
      ...state,
      isShortcutGuideModalVisible: true,
    };
  }

  if (action.type === SHOW_EDIT_HISTORY_MODAL) {
    return {
      ...state,
      editHistoryMessages: action.payload.messages,
    };
  }

  if (action.type === CLOSE_EDIT_HISTORY_MODAL) {
    return {
      ...state,
      editHistoryMessages: undefined,
    };
  }

  if (state.forwardMessagesProps != null) {
    if (action.type === MESSAGE_CHANGED) {
      if (
        !state.forwardMessagesProps.messageDrafts.some(message => {
          return message.originalMessageId === action.payload.id;
        })
      ) {
        return state;
      }

      return {
        ...state,
        forwardMessagesProps: {
          ...state.forwardMessagesProps,
          messageDrafts: copyOverMessageAttributesIntoForwardMessages(
            state.forwardMessagesProps.messageDrafts,
            action.payload.data
          ),
        },
      };
    }
  }

  if (state.editHistoryMessages != null) {
    if (action.type === MESSAGE_CHANGED || action.type === MESSAGE_DELETED) {
      if (action.type === MESSAGE_DELETED) {
        const hasMessageId = state.editHistoryMessages.some(
          edit => edit.id === action.payload.id
        );

        if (!hasMessageId) {
          return state;
        }

        return {
          ...state,
          editHistoryMessages: undefined,
        };
      }

      if (action.type === MESSAGE_CHANGED) {
        if (!action.payload.data.editHistory) {
          return state;
        }

        const hasMessageId = state.editHistoryMessages.some(
          edit => edit.id === action.payload.id
        );

        if (!hasMessageId) {
          return state;
        }

        const nextEditHistoryMessages =
          copyOverMessageAttributesIntoEditHistory(action.payload.data);

        if (!nextEditHistoryMessages) {
          return state;
        }

        return {
          ...state,
          editHistoryMessages: nextEditHistoryMessages,
        };
      }
    }
  }

  if (action.type === CLOSE_MEDIA_PERMISSIONS_MODAL) {
    state.mediaPermissionsModalProps?.abortController.abort();
    return {
      ...state,
      mediaPermissionsModalProps: undefined,
    };
  }

  if (action.type === SHOW_MEDIA_PERMISSIONS_MODAL) {
    return {
      ...state,
      mediaPermissionsModalProps: action.payload,
    };
  }

  if (action.type === SHOW_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL) {
    return {
      ...state,
      criticalIdlePrimaryDeviceModal: true,
    };
  }

  if (action.type === HIDE_CRITICAL_IDLE_PRIMARY_DEVICE_MODAL) {
    return {
      ...state,
      criticalIdlePrimaryDeviceModal: false,
    };
  }

  if (action.type === SHOW_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL) {
    return {
      ...state,
      lowDiskSpaceBackupImportModal: action.payload,
    };
  }

  if (action.type === HIDE_LOW_DISK_SPACE_BACKUP_IMPORT_MODAL) {
    return {
      ...state,
      lowDiskSpaceBackupImportModal: null,
    };
  }

  if (action.type === SHOW_TERMINATE_GROUP_FAILED_MODAL) {
    return {
      ...state,
      terminateGroupFailedModal: action.payload,
    };
  }

  if (action.type === HIDE_TERMINATE_GROUP_FAILED_MODAL) {
    return {
      ...state,
      terminateGroupFailedModal: null,
    };
  }

  if (action.type === TOGGLE_GROUP_V2_JOIN_DIALOG) {
    return {
      ...state,
      groupV2JoinDialogOpen: action.payload,
    };
  }

  if (action.type === TOGGLE_PIN_MESSAGE_DIALOG) {
    return {
      ...state,
      pinMessageDialogData: action.payload,
    };
  }

  return state;
}
