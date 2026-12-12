// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export enum ToastType {
  AddingUserToGroup = 'AddingUserToGroup',
  AddedUsersToCall = 'AddedUsersToCall',
  AlreadyGroupMember = 'AlreadyGroupMember',
  AlreadyRequestedToJoin = 'AlreadyRequestedToJoin',
  AttachmentDownloadFailed = 'AttachmentDownloadFailed',
  AttachmentDownloadStillInProgress = 'AttachmentDownloadStillInProgress',
  Blocked = 'Blocked',
  BlockedGroup = 'BlockedGroup',
  CallHistoryCleared = 'CallHistoryCleared',
  CallQualitySurveyFailed = 'CallQualitySurveyFailed',
  CallQualitySurveySuccess = 'CallQualitySurveySuccess',
  CaptchaFailed = 'CaptchaFailed',
  CaptchaSolved = 'CaptchaSolved',
  CannotEditMessage = 'CannotEditMessage',
  CannotForwardEmptyMessage = 'CannotForwardEmptyMessage',
  CannotMixMultiAndNonMultiAttachments = 'CannotMixMultiAndNonMultiAttachments',
  CannotOpenGiftBadgeIncoming = 'CannotOpenGiftBadgeIncoming',
  CannotOpenGiftBadgeOutgoing = 'CannotOpenGiftBadgeOutgoing',
  CannotStartGroupCall = 'CannotStartGroupCall',
  ChatFolderCreated = 'ChatFolderCreated',
  ChatFolderAddedChat = 'ChatFolderAddedChat',
  ChatFolderRemovedChat = 'ChatFolderRemovedChat',
  ConversationArchived = 'ConversationArchived',
  ConversationMarkedUnread = 'ConversationMarkedUnread',
  ConversationRemoved = 'ConversationRemoved',
  ConversationUnarchived = 'ConversationUnarchived',
  CopiedBackupKey = 'CopiedBackupKey',
  CopiedCallLink = 'CopiedCallLink',
  CopiedStickerPackLink = 'CopiedStickerPackLink',
  CopiedUsername = 'CopiedUsername',
  CopiedUsernameLink = 'CopiedUsernameLink',
  DangerousFileType = 'DangerousFileType',
  DecryptionError = 'DecryptionError',
  DebugLogError = 'DebugLogError',
  DeleteForEveryoneFailed = 'DeleteForEveryoneFailed',
  DonationCanceled = 'DonationCanceled',
  DonationCanceledWithView = 'DonationCanceledWithView',
  DonationCompleted = 'DonationCompleted',
  DonationConfirmationNeeded = 'DonationConfirmationNeeded',
  DonationError = 'DonationError',
  DonationPaypalCanceled = 'DonationPaypalCanceled',
  DonationPaypalConfirmationNeeded = 'DonationPaypalConfirmationNeeded',
  DonationPaypalError = 'DonationPaypalError',
  DonationProcessing = 'DonationProcessing',
  DonationVerificationNeeded = 'DonationVerificationNeeded',
  DonationVerificationFailed = 'DonationVerificationFailed',
  Error = 'Error',
  Expired = 'Expired',
  FailedToDeleteUsername = 'FailedToDeleteUsername',
  FailedToFetchPhoneNumber = 'FailedToFetchPhoneNumber',
  FailedToFetchUsername = 'FailedToFetchUsername',
  FailedToImportBackup = 'FailedToImportBackup',
  FileSaved = 'FileSaved',
  FileSize = 'FileSize',
  GroupLinkCopied = 'GroupLinkCopied',
  _InternalMainProcessLoggingError = '_InternalMainProcessLoggingError',
  _InternalHeapSizeWarning = '_InternalHeapSizeWarning',
  InvalidConversation = 'InvalidConversation',
  InvalidStorageServiceHeaders = 'InvalidStorageServiceHeaders',
  LeftGroup = 'LeftGroup',
  LinkCopied = 'LinkCopied',
  LinkedDeviceAdded = 'LinkedDeviceAdded',
  LinkedDeviceRemoved = 'LinkedDeviceRemoved',
  LinkedDeviceNameUpdated = 'LinkedDeviceNameUpdated',
  LinkedDeviceSyncComplete = 'LinkedDeviceSyncComplete',
  LoadingFullLogs = 'LoadingFullLogs',
  MaxAttachments = 'MaxAttachments',
  MediaNoLongerAvailable = 'MediaNoLongerAvailable',
  MessageBodyTooLong = 'MessageBodyTooLong',
  MessageLoop = 'MessageLoop',
  NotificationProfileUpdate = 'NotificationProfileUpdate',
  OriginalMessageAndGroupNotFound = 'OriginalMessageAndGroupNotFound',
  OriginalMessageNotFound = 'OriginalMessageNotFound',
  PinnedConversationsFull = 'PinnedConversationsFull',
  PinnedMessageNotFound = 'PinnedMessageNotFound',
  PinChangeCompleted = 'PinChangeCompleted',
  PinReminderCompleted = 'PinReminderCompleted',
  PollNotFound = 'PollNotFound',
  PrivateReplyNotSupported = 'PrivateReplyNotSupported',
  ReactionFailed = 'ReactionFailed',
  ReceiptSaved = 'ReceiptSaved',
  ReceiptSaveFailed = 'ReceiptSaveFailed',
  ReportedSpam = 'ReportedSpam',
  RemoteConfigChanged = 'RemoteConfigChanged',
  ReportedSpamAndBlocked = 'ReportedSpamAndBlocked',
  SQLError = 'SQLError',
  StickerFavoriteAdded = 'StickerFavoriteAdded',
  StickerFavoriteRemoved = 'StickerFavoriteRemoved',
  StickerFavoritesHint = 'StickerFavoritesHint',
  StickerFavoritesTooMany = 'StickerFavoritesTooMany',
  StickerPackHidden = 'StickerPackHidden',
  StickerPackInstallFailed = 'StickerPackInstallFailed',
  StoryMuted = 'StoryMuted',
  StoryReact = 'StoryReact',
  StoryReply = 'StoryReply',
  StoryVideoError = 'StoryVideoError',
  StoryVideoUnsupported = 'StoryVideoUnsupported',
  ScheduledMessagesSent = 'ScheduledMessagesSent',
  ScheduledMessagesCanceled = 'ScheduledMessagesCanceled',
  MessageScheduled = 'MessageScheduled',
  ScheduledMessageUndoFailed = 'ScheduledMessageUndoFailed',
  TapToViewExpiredIncoming = 'TapToViewExpiredIncoming',
  TapToViewExpiredOutgoing = 'TapToViewExpiredOutgoing',
  TooManyMessagesToDeleteForEveryone = 'TooManyMessagesToDeleteForEveryone',
  TooManyMessagesToForward = 'TooManyMessagesToForward',
  TransportError = 'TransportError',
  UnableToLoadAttachment = 'UnableToLoadAttachment',
  UnableToDownloadFromBackupTier = 'UnableToDownloadFromBackupTier',
  UnsupportedMultiAttachment = 'UnsupportedMultiAttachment',
  UnsupportedOS = 'UnsupportedOS',
  UserAddedToGroup = 'UserAddedToGroup',
  UsernameRecovered = 'UsernameRecovered',
  ViewOnceDisabled = 'ViewOnceDisabled',
  ViewOnceEnabled = 'ViewOnceEnabled',
  VideoFileSize = 'VideoFileSize',
  VideoFileDuration = 'VideoFileDuration',
  VoiceNoteLimit = 'VoiceNoteLimit',
  VoiceNoteMustBeTheOnlyAttachment = 'VoiceNoteMustBeTheOnlyAttachment',
  WhoCanFindMeReadOnly = 'WhoCanFindMeReadOnly',
}

export type AnyToast =
  | { toastType: ToastType.AddingUserToGroup; parameters: { contact: string } }
  | {
      toastType: ToastType.AddedUsersToCall;
      parameters: { count: number };
    }
  | { toastType: ToastType.AlreadyGroupMember }
  | { toastType: ToastType.AlreadyRequestedToJoin }
  | {
      toastType: ToastType.AttachmentDownloadFailed;
      parameters: { messageId: string };
    }
  | {
      toastType: ToastType.AttachmentDownloadStillInProgress;
      parameters: { count: number };
    }
  | { toastType: ToastType.Blocked }
  | { toastType: ToastType.BlockedGroup }
  | { toastType: ToastType.CallHistoryCleared }
  | {
      toastType: ToastType.CallQualitySurveyFailed;
      parameters: { canRetry: boolean };
    }
  | { toastType: ToastType.CallQualitySurveySuccess }
  | { toastType: ToastType.CannotEditMessage }
  | { toastType: ToastType.CannotForwardEmptyMessage }
  | { toastType: ToastType.CannotMixMultiAndNonMultiAttachments }
  | { toastType: ToastType.CannotOpenGiftBadgeIncoming }
  | { toastType: ToastType.CannotOpenGiftBadgeOutgoing }
  | { toastType: ToastType.CannotStartGroupCall }
  | { toastType: ToastType.CaptchaFailed }
  | { toastType: ToastType.CaptchaSolved }
  | {
      toastType: ToastType.ChatFolderAddedChat;
      parameters: { chatFolderName: string };
    }
  | {
      toastType: ToastType.ChatFolderRemovedChat;
      parameters: { chatFolderName: string };
    }
  | {
      toastType: ToastType.ChatFolderCreated;
      parameters: { chatFolderName: string };
    }
  | {
      toastType: ToastType.ConversationArchived;
      parameters: { conversationId: string; wasPinned: boolean };
    }
  | { toastType: ToastType.ConversationMarkedUnread }
  | { toastType: ToastType.ConversationRemoved; parameters: { title: string } }
  | { toastType: ToastType.ConversationUnarchived }
  | { toastType: ToastType.CopiedBackupKey }
  | { toastType: ToastType.CopiedCallLink }
  | { toastType: ToastType.CopiedStickerPackLink }
  | { toastType: ToastType.CopiedUsername }
  | { toastType: ToastType.CopiedUsernameLink }
  | { toastType: ToastType.DangerousFileType }
  | { toastType: ToastType.DebugLogError }
  | { toastType: ToastType.DeleteForEveryoneFailed }
  | { toastType: ToastType.DonationCanceled }
  | { toastType: ToastType.DonationCanceledWithView }
  | { toastType: ToastType.DonationCompleted }
  | { toastType: ToastType.DonationConfirmationNeeded }
  | { toastType: ToastType.DonationError }
  | { toastType: ToastType.DonationPaypalCanceled }
  | { toastType: ToastType.DonationPaypalConfirmationNeeded }
  | { toastType: ToastType.DonationPaypalError }
  | { toastType: ToastType.DonationProcessing }
  | { toastType: ToastType.DonationVerificationFailed }
  | { toastType: ToastType.DonationVerificationNeeded }
  | { toastType: ToastType.Error }
  | { toastType: ToastType.Expired }
  | { toastType: ToastType.FailedToDeleteUsername }
  | { toastType: ToastType.FailedToFetchPhoneNumber }
  | { toastType: ToastType.FailedToFetchUsername }
  | { toastType: ToastType.FailedToImportBackup }
  | {
      toastType: ToastType.FileSaved;
      parameters: { fullPath: string; countOfFiles?: number };
    }
  | {
      toastType: ToastType.FileSize | ToastType.VideoFileSize;
      parameters: { limit: number; units: string };
    }
  | {
      toastType: ToastType.VideoFileDuration;
      parameters: { maxDuration: number };
    }
  | { toastType: ToastType.GroupLinkCopied }
  | {
      toastType: ToastType.DecryptionError;
      parameters: {
        name: string;
        deviceId: number;
      };
    }
  | {
      toastType: ToastType._InternalMainProcessLoggingError;
      parameters: { count: number; logLines: Array<string> };
    }
  | { toastType: ToastType._InternalHeapSizeWarning }
  | { toastType: ToastType.InvalidConversation }
  | { toastType: ToastType.InvalidStorageServiceHeaders }
  | { toastType: ToastType.LeftGroup }
  | { toastType: ToastType.LinkCopied }
  | { toastType: ToastType.LinkedDeviceAdded; parameters: { name: string } }
  | { toastType: ToastType.LinkedDeviceRemoved; parameters: { name: string } }
  | { toastType: ToastType.LinkedDeviceNameUpdated }
  | { toastType: ToastType.LinkedDeviceSyncComplete }
  | { toastType: ToastType.LoadingFullLogs }
  | { toastType: ToastType.MaxAttachments }
  | { toastType: ToastType.MediaNoLongerAvailable }
  | { toastType: ToastType.MessageBodyTooLong }
  | { toastType: ToastType.MessageLoop }
  | {
      toastType: ToastType.NotificationProfileUpdate;
      parameters: { enabled: boolean; name: string };
    }
  | { toastType: ToastType.OriginalMessageAndGroupNotFound }
  | { toastType: ToastType.OriginalMessageNotFound }
  | {
      toastType: ToastType.PinnedConversationsFull;
      maxPinnedConversations: number;
    }
  | { toastType: ToastType.PinnedMessageNotFound }
  | { toastType: ToastType.PinChangeCompleted }
  | { toastType: ToastType.PinReminderCompleted }
  | { toastType: ToastType.PollNotFound }
  | { toastType: ToastType.PrivateReplyNotSupported }
  | { toastType: ToastType.ReactionFailed }
  | {
      toastType: ToastType.RemoteConfigChanged;
      changes: ReadonlyArray<{
        name: string;
        from: string;
        to: string;
      }>;
    }
  | {
      toastType: ToastType.ReceiptSaved;
      parameters: { fullPath: string };
    }
  | { toastType: ToastType.ReceiptSaveFailed }
  | { toastType: ToastType.ReportedSpam }
  | { toastType: ToastType.ReportedSpamAndBlocked }
  | { toastType: ToastType.StickerFavoriteAdded }
  | { toastType: ToastType.StickerFavoriteRemoved }
  | { toastType: ToastType.StickerFavoritesHint }
  | { toastType: ToastType.StickerFavoritesTooMany }
  | {
      toastType: ToastType.StickerPackHidden;
      parameters: { packId: string };
    }
  | { toastType: ToastType.StickerPackInstallFailed }
  | { toastType: ToastType.SQLError }
  | { toastType: ToastType.StoryMuted }
  | { toastType: ToastType.StoryReact }
  | { toastType: ToastType.StoryReply }
  | { toastType: ToastType.StoryVideoError }
  | { toastType: ToastType.StoryVideoUnsupported }
  | {
      toastType: ToastType.MessageScheduled;
      parameters: { scheduledAt: number; messageId: string };
    }
  | {
      toastType: ToastType.ScheduledMessagesSent;
      parameters: { count: number };
    }
  | {
      toastType: ToastType.ScheduledMessagesCanceled;
      parameters: { count: number };
    }
  | { toastType: ToastType.ScheduledMessageUndoFailed }
  | { toastType: ToastType.TapToViewExpiredIncoming }
  | { toastType: ToastType.TapToViewExpiredOutgoing }
  | {
      toastType: ToastType.TooManyMessagesToDeleteForEveryone;
      parameters: { count: number };
    }
  | { toastType: ToastType.TooManyMessagesToForward }
  | { toastType: ToastType.TransportError }
  | { toastType: ToastType.UnableToDownloadFromBackupTier }
  | { toastType: ToastType.UnableToLoadAttachment }
  | { toastType: ToastType.UnsupportedMultiAttachment }
  | { toastType: ToastType.UnsupportedOS }
  | {
      toastType: ToastType.UserAddedToGroup;
      parameters: { contact: string; group: string };
    }
  | {
      toastType: ToastType.UsernameRecovered;
      parameters: { username: string };
    }
  | { toastType: ToastType.ViewOnceDisabled }
  | { toastType: ToastType.ViewOnceEnabled }
  | { toastType: ToastType.VoiceNoteLimit }
  | { toastType: ToastType.VoiceNoteMustBeTheOnlyAttachment }
  | { toastType: ToastType.WhoCanFindMeReadOnly };
