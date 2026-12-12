// Copyright 2022 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Meta, StoryFn } from '@storybook/react';

import { action } from '@storybook/addon-actions';
import { ToastManager } from './ToastManager.dom.tsx';
import type { AnyToast } from '../types/Toast.std.ts';
import { ToastType } from '../types/Toast.std.ts';
import type {
  AnyActionableMegaphone,
  MegaphoneCtaId,
  RemoteMegaphoneId,
} from '../types/Megaphone.std.ts';
import { MegaphoneType } from '../types/Megaphone.std.ts';
import { missingCaseError } from '../util/missingCaseError.std.ts';
import type { PropsType } from './ToastManager.dom.tsx';
import { HOUR } from '../util/durations/constants.std.ts';

const { i18n } = window.SignalContext;

function getToast(toastType: ToastType): AnyToast {
  switch (toastType) {
    case ToastType.AddingUserToGroup:
      return { toastType, parameters: { contact: 'Sam Mirete' } };
    case ToastType.AddedUsersToCall:
      return { toastType, parameters: { count: 6 } };
    case ToastType.AlreadyGroupMember:
      return { toastType: ToastType.AlreadyGroupMember };
    case ToastType.AlreadyRequestedToJoin:
      return { toastType: ToastType.AlreadyRequestedToJoin };
    case ToastType.AttachmentDownloadFailed:
      return {
        toastType: ToastType.AttachmentDownloadFailed,
        parameters: {
          messageId: 'fake-message-id',
        },
      };
    case ToastType.AttachmentDownloadStillInProgress:
      return {
        toastType: ToastType.AttachmentDownloadStillInProgress,
        parameters: {
          count: 1,
        },
      };
    case ToastType.Blocked:
      return { toastType: ToastType.Blocked };
    case ToastType.BlockedGroup:
      return { toastType: ToastType.BlockedGroup };
    case ToastType.CallHistoryCleared:
      return { toastType: ToastType.CallHistoryCleared };
    case ToastType.CallQualitySurveyFailed:
      return {
        toastType: ToastType.CallQualitySurveyFailed,
        parameters: { canRetry: true },
      };
    case ToastType.CallQualitySurveySuccess:
      return { toastType: ToastType.CallQualitySurveySuccess };
    case ToastType.CannotEditMessage:
      return { toastType: ToastType.CannotEditMessage };
    case ToastType.CannotForwardEmptyMessage:
      return { toastType: ToastType.CannotForwardEmptyMessage };
    case ToastType.CannotMixMultiAndNonMultiAttachments:
      return { toastType: ToastType.CannotMixMultiAndNonMultiAttachments };
    case ToastType.CannotOpenGiftBadgeIncoming:
      return { toastType: ToastType.CannotOpenGiftBadgeIncoming };
    case ToastType.CannotOpenGiftBadgeOutgoing:
      return { toastType: ToastType.CannotOpenGiftBadgeOutgoing };
    case ToastType.CannotStartGroupCall:
      return { toastType: ToastType.CannotStartGroupCall };
    case ToastType.CaptchaFailed:
      return { toastType: ToastType.CaptchaFailed };
    case ToastType.CaptchaSolved:
      return { toastType: ToastType.CaptchaSolved };
    case ToastType.ChatFolderAddedChat:
      return {
        toastType: ToastType.ChatFolderCreated,
        parameters: { chatFolderName: 'Friends' },
      };
    case ToastType.ChatFolderRemovedChat:
      return {
        toastType: ToastType.ChatFolderCreated,
        parameters: { chatFolderName: 'Friends' },
      };
    case ToastType.ChatFolderCreated:
      return {
        toastType: ToastType.ChatFolderCreated,
        parameters: { chatFolderName: 'Unread' },
      };
    case ToastType.ConversationArchived:
      return {
        toastType: ToastType.ConversationArchived,
        parameters: {
          conversationId: 'some-conversation-id',
          wasPinned: false,
        },
      };
    case ToastType.ConversationMarkedUnread:
      return { toastType: ToastType.ConversationMarkedUnread };
    case ToastType.ConversationRemoved:
      return {
        toastType: ToastType.ConversationRemoved,
        parameters: { title: 'Alice' },
      };
    case ToastType.ConversationUnarchived:
      return { toastType: ToastType.ConversationUnarchived };
    case ToastType.CopiedBackupKey:
      return { toastType: ToastType.CopiedBackupKey };
    case ToastType.CopiedCallLink:
      return { toastType: ToastType.CopiedCallLink };
    case ToastType.CopiedStickerPackLink:
      return { toastType: ToastType.CopiedStickerPackLink };
    case ToastType.CopiedUsername:
      return { toastType: ToastType.CopiedUsername };
    case ToastType.CopiedUsernameLink:
      return { toastType: ToastType.CopiedUsernameLink };
    case ToastType.DangerousFileType:
      return { toastType: ToastType.DangerousFileType };
    case ToastType.DebugLogError:
      return { toastType: ToastType.DebugLogError };
    case ToastType.DecryptionError:
      return {
        toastType: ToastType.DecryptionError,
        parameters: {
          deviceId: 2,
          name: 'Alice',
        },
      };
    case ToastType.DeleteForEveryoneFailed:
      return { toastType: ToastType.DeleteForEveryoneFailed };
    case ToastType.DonationCanceled:
      return { toastType: ToastType.DonationCanceled };
    case ToastType.DonationCanceledWithView:
      return { toastType: ToastType.DonationCanceledWithView };
    case ToastType.DonationCompleted:
      return { toastType: ToastType.DonationCompleted };
    case ToastType.DonationConfirmationNeeded:
      return { toastType: ToastType.DonationConfirmationNeeded };
    case ToastType.DonationPaypalConfirmationNeeded:
      return { toastType: ToastType.DonationPaypalConfirmationNeeded };
    case ToastType.DonationError:
      return { toastType: ToastType.DonationError };
    case ToastType.DonationPaypalCanceled:
      return { toastType: ToastType.DonationPaypalCanceled };
    case ToastType.DonationPaypalError:
      return { toastType: ToastType.DonationPaypalError };
    case ToastType.DonationProcessing:
      return { toastType: ToastType.DonationProcessing };
    case ToastType.DonationVerificationFailed:
      return { toastType: ToastType.DonationVerificationFailed };
    case ToastType.DonationVerificationNeeded:
      return { toastType: ToastType.DonationVerificationNeeded };
    case ToastType.Error:
      return { toastType: ToastType.Error };
    case ToastType.Expired:
      return { toastType: ToastType.Expired };
    case ToastType.FailedToDeleteUsername:
      return { toastType: ToastType.FailedToDeleteUsername };
    case ToastType.FailedToFetchPhoneNumber:
      return { toastType: ToastType.FailedToFetchPhoneNumber };
    case ToastType.FailedToFetchUsername:
      return { toastType: ToastType.FailedToFetchUsername };
    case ToastType.FailedToImportBackup:
      return { toastType: ToastType.FailedToImportBackup };
    case ToastType.FileSaved:
      return {
        toastType: ToastType.FileSaved,
        parameters: { fullPath: '/image.png' },
      };
    case ToastType.FileSize:
      return {
        toastType: ToastType.FileSize,
        parameters: { limit: 100, units: 'MB' },
      };
    case ToastType.GroupLinkCopied:
      return { toastType: ToastType.GroupLinkCopied };
    case ToastType.InvalidConversation:
      return { toastType: ToastType.InvalidConversation };
    case ToastType.InvalidStorageServiceHeaders:
      return { toastType: ToastType.InvalidStorageServiceHeaders };
    case ToastType.LeftGroup:
      return { toastType: ToastType.LeftGroup };
    case ToastType.LinkCopied:
      return { toastType: ToastType.LinkCopied };
    case ToastType.LinkedDeviceAdded:
      return {
        toastType: ToastType.LinkedDeviceAdded,
        parameters: { name: 'Laptop at home' },
      };
    case ToastType.LinkedDeviceRemoved:
      return {
        toastType: ToastType.LinkedDeviceRemoved,
        parameters: { name: 'Laptop at home' },
      };
    case ToastType.LinkedDeviceNameUpdated:
      return { toastType: ToastType.LinkedDeviceNameUpdated };
    case ToastType.LinkedDeviceSyncComplete:
      return { toastType: ToastType.LinkedDeviceSyncComplete };
    case ToastType.LoadingFullLogs:
      return { toastType: ToastType.LoadingFullLogs };
    case ToastType._InternalMainProcessLoggingError:
      return {
        toastType: ToastType._InternalMainProcessLoggingError,
        parameters: { logLines: ['error1', 'error2'], count: 2 },
      };
    case ToastType._InternalHeapSizeWarning:
      return {
        toastType: ToastType._InternalHeapSizeWarning,
      };
    case ToastType.MaxAttachments:
      return { toastType: ToastType.MaxAttachments };
    case ToastType.MediaNoLongerAvailable:
      return { toastType: ToastType.MediaNoLongerAvailable };
    case ToastType.MessageBodyTooLong:
      return { toastType: ToastType.MessageBodyTooLong };
    case ToastType.MessageLoop:
      return { toastType: ToastType.MessageLoop };
    case ToastType.NotificationProfileUpdate:
      return {
        toastType: ToastType.NotificationProfileUpdate,
        parameters: { name: 'Focus', enabled: true },
      };
    case ToastType.OriginalMessageAndGroupNotFound:
      return { toastType: ToastType.OriginalMessageAndGroupNotFound };
    case ToastType.OriginalMessageNotFound:
      return { toastType: ToastType.OriginalMessageNotFound };
    case ToastType.PinnedConversationsFull:
      return {
        toastType: ToastType.PinnedConversationsFull,
        maxPinnedConversations: 4,
      };
    case ToastType.PinnedMessageNotFound:
      return { toastType: ToastType.PinnedMessageNotFound };
    case ToastType.PinChangeCompleted:
      return { toastType: ToastType.PinChangeCompleted };
    case ToastType.PinReminderCompleted:
      return { toastType: ToastType.PinReminderCompleted };
    case ToastType.PollNotFound:
      return { toastType: ToastType.PollNotFound };
    case ToastType.PrivateReplyNotSupported:
      return { toastType: ToastType.PrivateReplyNotSupported };
    case ToastType.ReactionFailed:
      return { toastType: ToastType.ReactionFailed };
    case ToastType.ReceiptSaved:
      return {
        toastType: ToastType.ReceiptSaved,
        parameters: { fullPath: '/image.png' },
      };
    case ToastType.ReceiptSaveFailed:
      return { toastType: ToastType.ReceiptSaveFailed };
    case ToastType.RemoteConfigChanged:
      return {
        toastType: ToastType.RemoteConfigChanged,
        changes: [
          { name: 'desktop.example.value', from: '1.0.0', to: '2.0.0' },
        ],
      };
    case ToastType.ReportedSpam:
      return { toastType: ToastType.ReportedSpam };
    case ToastType.ReportedSpamAndBlocked:
      return { toastType: ToastType.ReportedSpamAndBlocked };
    case ToastType.SQLError:
      return { toastType: ToastType.SQLError };
    case ToastType.StickerFavoriteAdded:
      return { toastType: ToastType.StickerFavoriteAdded };
    case ToastType.StickerFavoriteRemoved:
      return { toastType: ToastType.StickerFavoriteRemoved };
    case ToastType.StickerFavoritesHint:
      return { toastType: ToastType.StickerFavoritesHint };
    case ToastType.StickerFavoritesTooMany:
      return { toastType: ToastType.StickerFavoritesTooMany };
    case ToastType.StickerPackHidden:
      return {
        toastType: ToastType.StickerPackHidden,
        parameters: { packId: 'abc' },
      };
    case ToastType.StickerPackInstallFailed:
      return { toastType: ToastType.StickerPackInstallFailed };
    case ToastType.StoryMuted:
      return { toastType: ToastType.StoryMuted };
    case ToastType.StoryReact:
      return { toastType: ToastType.StoryReact };
    case ToastType.StoryReply:
      return { toastType: ToastType.StoryReply };
    case ToastType.StoryVideoError:
      return { toastType: ToastType.StoryVideoError };
    case ToastType.StoryVideoUnsupported:
      return { toastType: ToastType.StoryVideoUnsupported };
    case ToastType.TapToViewExpiredIncoming:
      return { toastType: ToastType.TapToViewExpiredIncoming };
    case ToastType.TapToViewExpiredOutgoing:
      return { toastType: ToastType.TapToViewExpiredOutgoing };
    case ToastType.TransportError:
      return { toastType: ToastType.TransportError };
    case ToastType.TooManyMessagesToDeleteForEveryone:
      return {
        toastType: ToastType.TooManyMessagesToDeleteForEveryone,
        parameters: { count: 30 },
      };
    case ToastType.TooManyMessagesToForward:
      return { toastType: ToastType.TooManyMessagesToForward };
    case ToastType.UnableToLoadAttachment:
      return { toastType: ToastType.UnableToLoadAttachment };
    case ToastType.UnableToDownloadFromBackupTier:
      return { toastType: ToastType.UnableToDownloadFromBackupTier };
    case ToastType.UnsupportedMultiAttachment:
      return { toastType: ToastType.UnsupportedMultiAttachment };
    case ToastType.UnsupportedOS:
      return { toastType: ToastType.UnsupportedOS };
    case ToastType.UsernameRecovered:
      return {
        toastType: ToastType.UsernameRecovered,
        parameters: {
          username: 'maya.45',
        },
      };
    case ToastType.UserAddedToGroup:
      return {
        toastType: ToastType.UserAddedToGroup,
        parameters: {
          contact: 'Sam Mirete',
          group: 'Hike Group 🏔',
        },
      };
    case ToastType.VideoFileSize:
      return {
        toastType: ToastType.VideoFileSize,
        parameters: { limit: 100, units: 'MB' },
      };
    case ToastType.VideoFileDuration:
      return {
        toastType: ToastType.VideoFileDuration,
        parameters: { maxDuration: 300 },
      };
    case ToastType.ViewOnceDisabled:
      return { toastType: ToastType.ViewOnceDisabled };
    case ToastType.ViewOnceEnabled:
      return { toastType: ToastType.ViewOnceEnabled };
    case ToastType.VoiceNoteLimit:
      return { toastType: ToastType.VoiceNoteLimit };
    case ToastType.VoiceNoteMustBeTheOnlyAttachment:
      return { toastType: ToastType.VoiceNoteMustBeTheOnlyAttachment };
    case ToastType.WhoCanFindMeReadOnly:
      return { toastType: ToastType.WhoCanFindMeReadOnly };
    case ToastType.MessageScheduled:
      return {
        toastType: ToastType.MessageScheduled,
        parameters: { scheduledAt: Date.now(), messageId: 'message-id' },
      };
    case ToastType.ScheduledMessagesSent:
      return {
        toastType: ToastType.ScheduledMessagesSent,
        parameters: { count: 1 },
      };
    case ToastType.ScheduledMessagesCanceled:
      return {
        toastType: ToastType.ScheduledMessagesCanceled,
        parameters: { count: 1 },
      };
    case ToastType.ScheduledMessageUndoFailed:
      return { toastType: ToastType.ScheduledMessageUndoFailed };
    default:
      throw missingCaseError(toastType);
  }
}

function getMegaphone(megaphoneType: MegaphoneType): AnyActionableMegaphone {
  switch (megaphoneType) {
    case MegaphoneType.UsernameOnboarding:
      return {
        type: megaphoneType,
        onLearnMore: action('onLearnMore'),
        onDismiss: action('onDismiss'),
      };
    case MegaphoneType.PinReminder:
      return {
        type: megaphoneType,
        onShowModal: action('onShowModal'),
        onDismiss: action('onDismiss'),
      };
    case MegaphoneType.Remote:
      return {
        type: megaphoneType,
        remoteMegaphoneId: 'a' as RemoteMegaphoneId,
        primaryCtaId: 'donate' as MegaphoneCtaId,
        secondaryCtaId: 'snooze' as MegaphoneCtaId,
        primaryCtaText: 'Donate',
        secondaryCtaText: 'Not now',
        title: 'Donate Today',
        body: 'As a nonprofit, Signal needs your support',
        imagePath: '/fixtures/orange-heart.svg',
        onInteractWithMegaphone: action('onInteractWithMegaphone'),
      };
    case MegaphoneType.YouLinkedDevice:
      return {
        type: megaphoneType,
        deviceId: 2,
        createdAt: Date.now() - 3 * HOUR,
        onViewDevice: action('onViewDevice'),
        onDismiss: action('onDismiss'),
      };
    default:
      throw missingCaseError(megaphoneType);
  }
}

type Args = Omit<PropsType, 'toast' | 'megaphone'> & {
  toastType: ToastType;
  megaphoneType: MegaphoneType;
};

export default {
  title: 'Components/ToastManager',
  component: ToastManager,
  argTypes: {
    toastType: {
      options: [...Object.values(ToastType)],
      control: { type: 'select' },
    },
    megaphoneType: {
      options: [...Object.values(MegaphoneType)],
      control: { type: 'select' },
    },
  },
  args: {
    changeLocation: action('changeLocation'),
    hideToast: action('hideToast'),
    openFileInFolder: action('openFileInFolder'),
    saveHeapSnapshot: action('saveHeapSnapshot'),
    onShowDebugLog: action('onShowDebugLog'),
    onUndoArchive: action('onUndoArchive'),
    onUndoHideStickerPack: action('onUndoHideStickerPack'),
    retryCallQualitySurvey: action('retryCallQualitySurvey'),
    i18n,
    toastType: ToastType.AddingUserToGroup,
    megaphoneType: MegaphoneType.UsernameOnboarding,
    OS: 'macOS',
    isInFullScreenCall: false,
    systemPreferredLanguages: [],
  },
} satisfies Meta<Args>;

const Template: StoryFn<Args> = args => {
  const { toastType, megaphoneType, ...rest } = args;
  return (
    <>
      <p>Select a toast type in controls</p>
      <ToastManager
        toast={getToast(toastType)}
        megaphone={getMegaphone(megaphoneType)}
        {...rest}
      />
    </>
  );
};

export const BasicUsage = Template.bind({});
