// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type JSX,
} from 'react';
import classNames from 'classnames';
import type { ReadonlyDeep } from 'type-fest';
import { tinykeys } from 'tinykeys';
import type {
  DraftBodyRanges,
  HydratedBodyRangesType,
} from '../types/BodyRange.std.ts';
import type { LocalizerType, ThemeType } from '../types/Util.std.ts';
import type { ErrorDialogAudioRecorderType } from '../types/AudioRecorder.std.ts';
import { RecordingState } from '../types/AudioRecorder.std.ts';
import type { imageToBlurHash } from '../util/imageToBlurHash.dom.ts';
import { dropNull } from '../util/dropNull.std.ts';
import { Spinner } from './Spinner.dom.tsx';
import type {
  InputApi,
  Props as CompositionInputProps,
} from './CompositionInput.dom.tsx';
import { CompositionInput } from './CompositionInput.dom.tsx';
import type { Props as MessageRequestActionsProps } from './conversation/MessageRequestActions.dom.tsx';
import { MessageRequestActions } from './conversation/MessageRequestActions.dom.tsx';
import type { PropsType as GroupV1DisabledActionsPropsType } from './conversation/GroupV1DisabledActions.dom.tsx';
import { GroupV1DisabledActions } from './conversation/GroupV1DisabledActions.dom.tsx';
import type { PropsType as GroupV2PendingApprovalActionsPropsType } from './conversation/GroupV2PendingApprovalActions.dom.tsx';
import { GroupV2PendingApprovalActions } from './conversation/GroupV2PendingApprovalActions.dom.tsx';
import { AnnouncementsOnlyGroupBanner } from './AnnouncementsOnlyGroupBanner.dom.tsx';
import { AttachmentList } from './conversation/AttachmentList.dom.tsx';
import type {
  AttachmentDraftType,
  InMemoryAttachmentDraftType,
} from '../types/Attachment.std.ts';
import { isVoiceMessage } from '../util/Attachment.std.ts';
import { isViewOnceEligible } from '../util/viewOnceEligibility.std.ts';
import type { AciString } from '../types/ServiceId.std.ts';
import type { GroupId } from '@signalapp/types';
import { AudioCapture } from './conversation/AudioCapture.dom.tsx';
import { CompositionUpload } from './CompositionUpload.dom.tsx';
import type {
  ConversationRemovalStage,
  ConversationType,
  PushPanelForConversationActionType,
  ShowConversationType,
} from '../state/ducks/conversations.preload.ts';
import type { GetConversationByIdType } from '../state/selectors/conversations.dom.ts';
import type { GetSharedGroupNamesType } from '../util/sharedGroupNames.dom.ts';
import type { LinkPreviewForUIType } from '../types/message/LinkPreviews.std.ts';
import { isSameLinkPreview } from '../types/message/LinkPreviews.std.ts';

import { MandatoryProfileSharingActions } from './conversation/MandatoryProfileSharingActions.dom.tsx';
import { MediaQualitySelector } from './MediaQualitySelector.dom.tsx';
import type { Props as QuoteProps } from './conversation/Quote.dom.tsx';
import { Quote } from './conversation/Quote.dom.tsx';
import { useHasAnyOverlay } from '../hooks/useKeyboardShortcuts.dom.tsx';
import { MediaEditor } from './MediaEditor.dom.tsx';
import { isImageTypeSupported } from '../util/GoogleChrome.std.ts';
import { PanelType } from '../types/Panels.std.ts';
import type { SmartCompositionRecordingDraftProps } from '../state/smart/CompositionRecordingDraft.preload.tsx';
import { useEscapeHandling } from '../hooks/useEscapeHandling.dom.ts';
import SelectModeActions from './conversation/SelectModeActions.dom.tsx';
import type { ShowToastAction } from '../state/ducks/toast.dom.ts';
import type { DraftEditMessageType } from '../model-types.std.ts';
import type { ForwardMessagesPayload } from '../state/ducks/globalModals.preload.ts';
import { ForwardMessagesModalType } from './ForwardMessagesModal.dom.tsx';
import { FunPicker } from './fun/FunPicker.dom.tsx';
import type { FunEmojiSelection } from './fun/panels/FunPanelEmojis.dom.tsx';
import type { FunStickerSelection } from './fun/panels/FunPanelStickers.dom.tsx';
import type { FunGifSelection } from './fun/panels/FunPanelGifs.dom.tsx';
import type { SmartDraftGifMessageSendModalProps } from '../state/smart/DraftGifMessageSendModal.preload.tsx';
import { strictAssert } from '../util/assert.std.ts';
import { FunPickerButton } from './fun/FunButton.dom.tsx';
import { AxoContextMenu } from '@signalapp/axo/AxoContextMenu';
import { AxoDropdownMenu } from '@signalapp/axo/AxoDropdownMenu';
import { AxoIconButton } from '@signalapp/axo/AxoIconButton';
import { tw } from '@signalapp/axo/tw';
import type { PollCreateType } from '../types/Polls.dom.ts';
import { PollCreateModal } from './PollCreateModal.dom.tsx';
import { hasDraft } from '../util/hasDraft.std.ts';
import type { ContactNameColorType } from '../types/ContactNameColor.std.ts';
import type { Emoji } from '@signalapp/emoji';
import { AxoConfirmDialog } from '@signalapp/axo/AxoConfirmDialog';
import type { StickerReferenceType } from '../types/Stickers.preload.ts';

export type OwnProps = Readonly<{
  acceptedMessageRequest: boolean | null;
  removalStage: ConversationRemovalStage | null;
  addAttachment: (
    conversationId: string,
    attachment: InMemoryAttachmentDraftType
  ) => unknown;
  announcementsOnly: boolean | null;
  areWeAdmin: boolean | null;
  areWePending: boolean | null;
  areWePendingApproval: boolean | null;
  getSharedGroupNames: GetSharedGroupNamesType;
  cancelRecording: () => unknown;
  completeRecording: (
    conversationId: string,
    onRecordingComplete: (rec: InMemoryAttachmentDraftType) => unknown
  ) => unknown;
  convertDraftBodyRangesIntoHydrated: (
    bodyRanges: DraftBodyRanges | undefined
  ) => HydratedBodyRangesType | undefined;
  conversationId: string;
  conversationSelector: GetConversationByIdType;
  discardEditMessage: (id: string) => unknown;
  draftEditMessage: DraftEditMessageType | null;
  draftAttachments: ReadonlyArray<AttachmentDraftType>;
  errorDialogAudioRecorderType: ErrorDialogAudioRecorderType | null;
  errorRecording: (e: ErrorDialogAudioRecorderType) => unknown;
  focusCounter: number;
  groupAdmins: Array<{
    member: ConversationType;
    labelEmoji: Emoji.Variant | undefined;
    labelString: string | undefined;
  }>;
  groupVersion: 1 | 2 | null;
  i18n: LocalizerType;
  imageToBlurHash: typeof imageToBlurHash;
  isDisabled: boolean;
  isFetchingUUID: boolean | null;
  isFormattingEnabled: boolean;
  isGroupV1AndDisabled: boolean | null;
  isMissingMandatoryProfileSharing: boolean | null;
  isPollSend1to1Enabled: boolean;
  isShareContactEnabled: boolean;
  isReservedConversation: boolean;
  isSignalConversation: boolean;
  isActive: boolean;
  lastEditableMessageId: string | null;
  recordingState: RecordingState;
  memberColors: Map<string, ContactNameColorType>;
  shouldHidePopovers: boolean | null;
  isSmsOnlyOrUnregistered: boolean | null;
  left: boolean | null;
  linkPreviewLoading: boolean;
  linkPreviewResult: LinkPreviewForUIType | null;
  onClearAttachments: (conversationId: string) => unknown;
  onCloseLinkPreview: (conversationId: string) => unknown;
  openScheduleMessageModal: () => unknown;
  draftRestoreCounter?: number;
  restoredDraftText?: string | null;
  restoredDraftBodyRanges?: HydratedBodyRangesType | null;
  platform: string;
  textIncludesRecoveryKey: (text: string) => boolean;
  showToast: ShowToastAction;
  processAttachments: (options: {
    conversationId: string;
    files: ReadonlyArray<File>;
    flags: number | null;
  }) => unknown;
  setMediaQualitySetting: (conversationId: string, isHQ: boolean) => unknown;
  sendStickerMessage: (
    id: string,
    opts: { packId: string; stickerId: number }
  ) => unknown;
  sendEditedMessage: (
    conversationId: string,
    options: {
      bodyRanges?: DraftBodyRanges;
      message?: string;
      quoteAuthorAci?: AciString;
      quoteGroupId?: GroupId;
      quoteSentAt?: number;
      targetMessageId: string;
    }
  ) => unknown;
  sendMultiMediaMessage: (
    conversationId: string,
    options: {
      draftAttachments?: ReadonlyArray<AttachmentDraftType>;
      bodyRanges?: DraftBodyRanges;
      isViewOnce?: boolean;
      message?: string;
      timestamp?: number;
      voiceNoteAttachment?: InMemoryAttachmentDraftType;
    }
  ) => unknown;
  sendPoll: (conversationId: string, poll: PollCreateType) => unknown;
  quotedMessageId: string | null;
  quotedMessageProps: null | ReadonlyDeep<
    Omit<
      QuoteProps,
      'i18n' | 'onClick' | 'onClose' | 'withContentAbove' | 'isCompose'
    > & { quotedConversationId?: string }
  >;
  quotedMessageAuthorAci: AciString | null;
  quotedMessageGroupId: GroupId | null;
  quotedMessageSentAt: number | null;
  showMediaQualitySelector: boolean;

  removeAttachment: (
    conversationId: string,
    attachment: AttachmentDraftType
  ) => unknown;
  scrollToMessage: (conversationId: string, messageId: string) => unknown;
  setComposerFocus: (conversationId: string) => unknown;
  setMessageToEdit: (conversationId: string, messageId: string) => unknown;
  setQuoteByMessageId: (
    conversationId: string,
    messageId: string | undefined
  ) => unknown;
  isViewOnce: boolean;
  setViewOnce: (options: {
    conversationId: string;
    value: boolean;
    toastNotify: boolean;
  }) => unknown;
  shouldSendHighQualityAttachments: boolean;
  showConversation: ShowConversationType;
  warmupRecording: () => void;
  startRecording: (id: string) => unknown;
  terminated: boolean | null;
  theme: ThemeType;
  renderSmartCompositionRecording: () => JSX.Element;
  renderSmartCompositionRecordingDraft: (
    props: SmartCompositionRecordingDraftProps
  ) => JSX.Element | null;
  renderShareContactDialog: (props: {
    conversationId: string;
    onClose: () => void;
  }) => JSX.Element;
  selectedMessageIds: ReadonlyArray<string> | undefined;
  areSelectedMessagesForwardable: boolean | undefined;
  toggleSelectMode: (on: boolean) => void;
  toggleForwardMessagesModal: (
    payload: ForwardMessagesPayload,
    onForward: () => void
  ) => void;
  toggleDraftGifMessageSendModal: (
    props: SmartDraftGifMessageSendModalProps | null
  ) => void;

  onMarkStickerAsFavorite: (
    stickerRef: StickerReferenceType,
    markAsFavorite: boolean
  ) => void;
  onSelectEmoji: (emojiSelection: FunEmojiSelection) => void;
  emojiSkinToneDefault: Emoji.SkinTone | null;
}>;

export type Props = Pick<
  CompositionInputProps,
  | 'draftText'
  | 'draftBodyRanges'
  | 'getPreferredBadge'
  | 'onEditorStateChange'
  | 'onTextTooLong'
  | 'ourConversationId'
  | 'quotedMessageId'
  | 'sendCounter'
  | 'sortedGroupMembers'
> &
  MessageRequestActionsProps &
  Pick<GroupV1DisabledActionsPropsType, 'showGV2MigrationDialog'> &
  Pick<GroupV2PendingApprovalActionsPropsType, 'cancelJoinRequest'> & {
    pushPanelForConversation: PushPanelForConversationActionType;
  } & OwnProps;

export const CompositionArea = memo(function CompositionArea({
  // Base props
  addAttachment,
  conversationId,
  convertDraftBodyRangesIntoHydrated,
  discardEditMessage,
  draftEditMessage,
  focusCounter,
  i18n,
  imageToBlurHash,
  isDisabled,
  isPollSend1to1Enabled,
  isReservedConversation,
  isShareContactEnabled,
  isSignalConversation,
  isActive,
  lastEditableMessageId,
  pushPanelForConversation,
  platform,
  textIncludesRecoveryKey,
  processAttachments,
  removeAttachment,
  sendEditedMessage,
  sendMultiMediaMessage,
  sendPoll,
  setComposerFocus,
  setMessageToEdit,
  setQuoteByMessageId,
  shouldHidePopovers,
  showToast,
  theme,

  // AttachmentList
  draftAttachments,
  onClearAttachments,
  // AudioCapture
  recordingState,
  startRecording,
  warmupRecording,
  // StagedLinkPreview
  linkPreviewLoading,
  linkPreviewResult,
  onCloseLinkPreview,
  openScheduleMessageModal,
  // Quote
  quotedMessageId,
  quotedMessageProps,
  quotedMessageAuthorAci,
  quotedMessageGroupId,
  quotedMessageSentAt,
  scrollToMessage,
  // View Once
  isViewOnce,
  setViewOnce,
  // MediaQualitySelector
  setMediaQualitySetting,
  shouldSendHighQualityAttachments,
  showMediaQualitySelector,
  // CompositionInput
  draftBodyRanges,
  draftText,
  draftRestoreCounter = 0,
  restoredDraftText,
  restoredDraftBodyRanges,
  getPreferredBadge,
  isFormattingEnabled,
  onEditorStateChange,
  onTextTooLong,
  ourConversationId,
  sendCounter,
  sortedGroupMembers,
  // FunPicker
  onMarkStickerAsFavorite,
  onSelectEmoji,
  emojiSkinToneDefault,
  sendStickerMessage,
  // Message Requests
  acceptedMessageRequest,
  areWePending,
  areWePendingApproval,
  conversationType,
  getSharedGroupNames,
  groupVersion,
  isBlocked,
  isHidden,
  isReported,
  isMissingMandatoryProfileSharing,
  left,
  removalStage,
  acceptConversation,
  blockConversation,
  reportSpam,
  blockAndReportSpam,
  deleteConversation,
  conversationName,
  addedByName,
  // GroupV1 Disabled Actions
  isGroupV1AndDisabled,
  showGV2MigrationDialog,
  // GroupV2
  announcementsOnly,
  areWeAdmin,
  groupAdmins,
  memberColors,
  terminated,
  cancelJoinRequest,
  showConversation,
  // SMS-only contacts
  isSmsOnlyOrUnregistered,
  isFetchingUUID,
  renderSmartCompositionRecording,
  renderSmartCompositionRecordingDraft,
  renderShareContactDialog,
  // Selected messages
  selectedMessageIds,
  areSelectedMessagesForwardable,
  toggleSelectMode,
  toggleForwardMessagesModal,
  // DraftGifMessageSendModal
  toggleDraftGifMessageSendModal,
}: Props): JSX.Element | null {
  const [dirty, setDirty] = useState(false);
  const [large, setLarge] = useState(false);
  const [attachmentToEdit, setAttachmentToEdit] = useState<
    AttachmentDraftType | undefined
  >();
  const [isPollModalOpen, setIsPollModalOpen] = useState(false);
  const [isShareContactDialogOpen, setIsShareContactDialogOpen] =
    useState(false);
  const inputApiRef = useRef<InputApi | null>(null);
  const fileInputRef = useRef<null | HTMLInputElement>(null);
  const photoVideoInputRef = useRef<null | HTMLInputElement>(null);

  const handleForceSend = useCallback(() => {
    setLarge(false);
    if (inputApiRef.current) {
      inputApiRef.current.submit();
    }
  }, [inputApiRef, setLarge]);

  const draftEditMessageBody = draftEditMessage?.body;
  const editedMessageId = draftEditMessage?.targetMessageId;

  let canSend =
    // Text or link preview edited
    dirty ||
    // Quote of edited message changed
    (draftEditMessage != null &&
      dropNull(draftEditMessage.quote?.messageId) !==
        dropNull(quotedMessageId)) ||
    // Link preview of edited message changed
    (draftEditMessage != null &&
      !isSameLinkPreview(linkPreviewResult, draftEditMessage?.preview)) ||
    // Not edit message, but has attachments
    (draftEditMessage == null && draftAttachments.length !== 0);

  // Draft attachments should finish loading
  if (draftAttachments.some(attachment => attachment.pending)) {
    canSend = false;
  }

  const handleSubmit = useCallback(
    (
      message: string,
      bodyRanges: DraftBodyRanges,
      timestamp: number
    ): boolean => {
      if (!canSend) {
        return false;
      }

      if (editedMessageId) {
        sendEditedMessage(conversationId, {
          bodyRanges,
          message,
          // sent timestamp for the quote
          quoteSentAt: quotedMessageSentAt ?? undefined,
          quoteAuthorAci: quotedMessageAuthorAci ?? undefined,
          quoteGroupId: quotedMessageGroupId ?? undefined,
          targetMessageId: editedMessageId,
        });
      } else {
        sendMultiMediaMessage(conversationId, {
          draftAttachments,
          bodyRanges,
          message,
          timestamp,
          isViewOnce,
        });
      }
      setLarge(false);

      return true;
    },
    [
      conversationId,
      canSend,
      draftAttachments,
      editedMessageId,
      isViewOnce,
      quotedMessageSentAt,
      quotedMessageAuthorAci,
      quotedMessageGroupId,
      sendEditedMessage,
      sendMultiMediaMessage,
      setLarge,
    ]
  );

  const launchAttachmentPicker = useCallback((type?: 'media' | 'file') => {
    const inputRef = type === 'media' ? photoVideoInputRef : fileInputRef;
    const fileInput = inputRef.current;
    if (fileInput) {
      // Setting the value to empty so that onChange always fires in case
      // you add multiple photos.
      fileInput.value = '';
      fileInput.click();
    }
  }, []);

  const launchMediaPicker = useCallback(
    () => launchAttachmentPicker('media'),
    [launchAttachmentPicker]
  );

  const launchFilePicker = useCallback(
    () => launchAttachmentPicker('file'),
    [launchAttachmentPicker]
  );

  const handleOpenPollModal = useCallback(() => {
    setIsPollModalOpen(true);
  }, []);

  const handleClosePollModal = useCallback(() => {
    setIsPollModalOpen(false);
  }, []);

  const handleSendPoll = useCallback(
    (poll: PollCreateType) => {
      sendPoll(conversationId, poll);
      handleClosePollModal();
    },
    [conversationId, sendPoll, handleClosePollModal]
  );

  // Wait for the menu to finish closing before opening the dialog, so the
  // menu's focus handling doesn't steal focus from the dialog
  const isShareContactDialogPending = useRef(false);

  const handleAddMenuCloseAutoFocus = useCallback((event: Event) => {
    if (isShareContactDialogPending.current) {
      isShareContactDialogPending.current = false;
      event.preventDefault();
      setIsShareContactDialogOpen(true);
    }
  }, []);

  const handleOpenShareContactDialog = useCallback(() => {
    isShareContactDialogPending.current = true;
  }, []);

  const handleCloseShareContactDialog = useCallback(() => {
    setIsShareContactDialogOpen(false);
  }, []);

  function maybeEditAttachment(attachment: AttachmentDraftType) {
    if (!isImageTypeSupported(attachment.contentType)) {
      return;
    }

    setAttachmentToEdit(attachment);
  }

  const maybeEditMessage = useCallback(() => {
    if (lastEditableMessageId == null) {
      return false;
    }

    const hasDraftMessage = hasDraft({
      draft: draftText,
      draftAttachments,
      quotedMessageId,
    });

    if (hasDraftMessage) {
      return false;
    }

    setMessageToEdit(conversationId, lastEditableMessageId);
    return true;
  }, [
    conversationId,
    draftText,
    draftAttachments,
    quotedMessageId,
    lastEditableMessageId,
    setMessageToEdit,
  ]);

  // Focus input on first mount
  useEffect(() => {
    if (inputApiRef.current) {
      inputApiRef.current.focus();
    }
  }, []);

  // Focus input whenever explicitly requested
  const inputFocusedRef = useRef({ focusCounter });
  useEffect(() => {
    if (
      inputApiRef.current &&
      inputFocusedRef.current.focusCounter !== focusCounter
    ) {
      inputApiRef.current.focus();
      inputFocusedRef.current = { focusCounter };
    }
  }, [inputApiRef, focusCounter]);

  const inputResetRef = useRef({ sendCounter, conversationId });
  useEffect(() => {
    if (!inputApiRef.current) {
      return;
    }

    if (
      inputResetRef.current.sendCounter !== sendCounter ||
      inputResetRef.current.conversationId !== conversationId
    ) {
      inputApiRef.current.reset();
      inputResetRef.current = {
        sendCounter,
        conversationId,
      };
    }
  }, [conversationId, sendCounter]);

  // We want to reset the state of Quill only if:
  //
  // - Our other device edits the message (edit history length would change)
  // - User begins editing another message.
  const editDraftContentsSetRef = useRef<{
    targetMessageId: string;
    editHistoryLength: number;
  }>(null);

  useEffect(() => {
    if (!inputApiRef.current) {
      return;
    }

    if (
      editDraftContentsSetRef.current?.targetMessageId !==
        draftEditMessage?.targetMessageId ||
      editDraftContentsSetRef.current?.editHistoryLength !==
        draftEditMessage?.editHistoryLength
    ) {
      inputApiRef.current.setContents(
        draftEditMessageBody ?? '',
        draftBodyRanges ?? undefined,
        true
      );
      editDraftContentsSetRef.current = draftEditMessage
        ? {
            targetMessageId: draftEditMessage.targetMessageId,
            editHistoryLength: draftEditMessage.editHistoryLength,
          }
        : null;
    }
  }, [draftBodyRanges, draftEditMessageBody, draftEditMessage]);

  const setDraftTextRef = useRef<{ conversationId: string }>(null);
  useEffect(() => {
    if (setDraftTextRef.current?.conversationId === conversationId) {
      return;
    }
    // oxlint-disable-next-line react/todo
    try {
      if (!draftText) {
        inputApiRef.current?.setContents('');
        return;
      }

      inputApiRef.current?.setContents(
        draftText,
        draftBodyRanges ?? undefined,
        true
      );
    } finally {
      setDraftTextRef.current = { conversationId };
    }
  }, [
    conversationId,
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
    draftBodyRanges,
    draftText,
  ]);

  // Restoring a draft from outside the composer (e.g. "Undo" after scheduling)
  // bumps this counter so we push the restored text into the editor.
  const lastDraftRestoreCounterRef = useRef(draftRestoreCounter);
  useEffect(() => {
    if (draftRestoreCounter === lastDraftRestoreCounterRef.current) {
      return;
    }
    lastDraftRestoreCounterRef.current = draftRestoreCounter;

    // Use the payload from the restore action rather than the conversation's
    // draft props, which are updated through a batcher and may not have made it
    // into this render yet.
    inputApiRef.current?.setContents(
      restoredDraftText ?? '',
      restoredDraftBodyRanges ?? undefined,
      true
    );
    inputApiRef.current?.focus();
  }, [draftRestoreCounter, restoredDraftText, restoredDraftBodyRanges]);

  const handleToggleLarge = useCallback(() => {
    setLarge(l => !l);
  }, [setLarge]);

  const shouldShowMicrophone =
    !large &&
    draftEditMessage == null &&
    !hasDraft({
      draft: draftText,
      draftAttachments,
      // ignore quotes, can be sent with voice message
      quotedMessageId: null,
    });

  const showViewOnceToggle = isViewOnceEligible(
    draftAttachments,
    Boolean(quotedMessageId)
  );

  const isViewOnceActive = isViewOnce && showViewOnceToggle;

  let draftEditMessageForInput = draftEditMessage;
  let largeForInput = large;
  let linkPreviewLoadingForInput = linkPreviewLoading;
  let linkPreviewResultForInput = linkPreviewResult;
  let quotedMessageIdForInput = quotedMessageId;

  if (isViewOnceActive) {
    draftEditMessageForInput = null;
    largeForInput = false;
    linkPreviewLoadingForInput = false;
    linkPreviewResultForInput = null;
    quotedMessageIdForInput = null;
  }

  const [funPickerOpen, setFunPickerOpen] = useState(false);

  const handleToggleViewOnce = useCallback(() => {
    setFunPickerOpen(false);
    setViewOnce({
      conversationId,
      value: !isViewOnce,
      toastNotify: true,
    });
  }, [conversationId, isViewOnce, setViewOnce]);

  const handleFunPickerOpenChange = useCallback(
    (open: boolean) => {
      setFunPickerOpen(open);
      if (!open) {
        setComposerFocus(conversationId);
      }
    },
    [conversationId, setComposerFocus]
  );

  const handleFunPickerSelectEmoji = useCallback(
    (emojiSelection: FunEmojiSelection) => {
      if (inputApiRef.current) {
        inputApiRef.current.insertEmoji(emojiSelection);
      }
    },
    []
  );
  const handleFunPickerSelectSticker = useCallback(
    (stickerSelection: FunStickerSelection) => {
      sendStickerMessage(conversationId, {
        packId: stickerSelection.stickerPackId,
        stickerId: stickerSelection.stickerId,
      });
    },
    [sendStickerMessage, conversationId]
  );
  const handleFunPickerMarkStickerAsFavorite = useCallback(
    (stickerSelection: FunStickerSelection, markAsFavorite: boolean) => {
      onMarkStickerAsFavorite(
        {
          packId: stickerSelection.stickerPackId,
          stickerId: stickerSelection.stickerId,
        },
        markAsFavorite
      );
    },
    [onMarkStickerAsFavorite]
  );

  const [confirmGifSelection, setConfirmGifSelection] =
    useState<FunGifSelection | null>(null);

  const handleFunPickerSelectGif = useCallback(
    async (gifSelection: FunGifSelection) => {
      if (draftAttachments.length > 0) {
        setConfirmGifSelection(gifSelection);
      } else {
        toggleDraftGifMessageSendModal({
          conversationId,
          previousComposerDraftText: draftText ?? '',
          previousComposerDraftBodyRanges: draftBodyRanges ?? [],
          gifSelection,
        });
      }
    },
    [
      conversationId,
      toggleDraftGifMessageSendModal,
      draftText,
      draftBodyRanges,
      draftAttachments,
    ]
  );

  const handleConfirmGifSelection = useCallback(() => {
    strictAssert(confirmGifSelection != null, 'Need selected gif to confirm');
    onClearAttachments(conversationId);
    toggleDraftGifMessageSendModal({
      conversationId,
      previousComposerDraftText: draftText ?? '',
      previousComposerDraftBodyRanges: draftBodyRanges ?? [],
      gifSelection: confirmGifSelection,
    });
  }, [
    confirmGifSelection,
    conversationId,
    toggleDraftGifMessageSendModal,
    draftText,
    draftBodyRanges,
    onClearAttachments,
  ]);

  const handleCancelGifSelection = useCallback(() => {
    setConfirmGifSelection(null);
  }, []);

  const handleFunPickerAddStickerPack = useCallback(() => {
    pushPanelForConversation({
      type: PanelType.StickerManager,
    });
  }, [pushPanelForConversation]);

  const mediaQualitySelectorFragment = useMemo(
    () =>
      showMediaQualitySelector ? (
        <div className="CompositionArea__button-cell">
          <MediaQualitySelector
            conversationId={conversationId}
            i18n={i18n}
            isHighQuality={shouldSendHighQualityAttachments}
            onSelectQuality={setMediaQualitySetting}
          />
        </div>
      ) : null,
    [
      conversationId,
      i18n,
      setMediaQualitySetting,
      shouldSendHighQualityAttachments,
      showMediaQualitySelector,
    ]
  );

  const leftHandSideButtonsFragment = (
    <>
      <AxoConfirmDialog.Root
        open={confirmGifSelection != null}
        onOpenChange={handleCancelGifSelection}
        title={i18n('icu:CompositionArea__ConfirmGifSelection__Title')}
        description={i18n('icu:CompositionArea__ConfirmGifSelection__Body')}
      >
        <AxoConfirmDialog.Cancel />
        <AxoConfirmDialog.Action
          variant="strong-primary"
          onClick={handleConfirmGifSelection}
        >
          {i18n('icu:CompositionArea__ConfirmGifSelection__ReplaceButton')}
        </AxoConfirmDialog.Action>
      </AxoConfirmDialog.Root>
      <div
        aria-hidden={isViewOnceActive || undefined}
        className={classNames(
          'CompositionArea__button-cell',
          isViewOnceActive ? tw('invisible') : null
        )}
      >
        <FunPicker
          placement="top start"
          open={funPickerOpen}
          onOpenChange={handleFunPickerOpenChange}
          onSelectEmoji={handleFunPickerSelectEmoji}
          onSelectSticker={handleFunPickerSelectSticker}
          onSelectGif={handleFunPickerSelectGif}
          onAddStickerPack={handleFunPickerAddStickerPack}
          onMarkStickerAsFavorite={handleFunPickerMarkStickerAsFavorite}
        >
          <FunPickerButton i18n={i18n} />
        </FunPicker>
      </div>
      {mediaQualitySelectorFragment}
    </>
  );

  const micButtonFragment = shouldShowMicrophone ? (
    <div className="CompositionArea__button-cell">
      <AudioCapture
        conversationId={conversationId}
        draftAttachments={draftAttachments}
        i18n={i18n}
        showToast={showToast}
        warmupRecording={warmupRecording}
        startRecording={startRecording}
      />
    </div>
  ) : null;

  const editMessageFragment = draftEditMessage ? (
    <>
      {large && <div className="CompositionArea__placeholder" />}
      <div className="CompositionArea__button-cell CompositionArea__button-edit">
        <button
          aria-label={i18n('icu:CompositionArea__edit-action--discard')}
          className="CompositionArea__edit-button CompositionArea__edit-button--discard"
          onClick={() => discardEditMessage(conversationId)}
          type="button"
        />
        <button
          aria-label={i18n('icu:CompositionArea__edit-action--send')}
          className="CompositionArea__edit-button CompositionArea__edit-button--accept"
          disabled={!canSend}
          onClick={() => inputApiRef.current?.submit()}
          type="button"
        />
      </div>
    </>
  ) : null;

  const isRecording = recordingState === RecordingState.Recording;
  const actionSlotClassName = tw(
    'flex size-8 shrink-0 items-center justify-center'
  );

  const composerAddMenuButton =
    draftEditMessage || linkPreviewResult || isRecording ? null : (
      <div className="CompositionArea__button-cell">
        <AxoDropdownMenu.Root>
          <div className={actionSlotClassName}>
            <AxoDropdownMenu.Trigger>
              <AxoIconButton.Root
                variant="implied-secondary"
                size="md"
                label={i18n('icu:CompositionArea--attach-plus')}
                tooltip={false}
                symbol="plus"
              />
            </AxoDropdownMenu.Trigger>
          </div>
          <AxoDropdownMenu.Content
            onCloseAutoFocus={handleAddMenuCloseAutoFocus}
          >
            <AxoDropdownMenu.Item symbol="photo" onSelect={launchMediaPicker}>
              {i18n('icu:CompositionArea__AttachMenu__PhotosAndVideos')}
            </AxoDropdownMenu.Item>
            <AxoDropdownMenu.Item symbol="file" onSelect={launchFilePicker}>
              {i18n('icu:CompositionArea__AttachMenu__File')}
            </AxoDropdownMenu.Item>
            {(conversationType === 'group' || isPollSend1to1Enabled) && (
              <AxoDropdownMenu.Item
                symbol="poll"
                onSelect={handleOpenPollModal}
              >
                {i18n('icu:CompositionArea__AttachMenu__Poll')}
              </AxoDropdownMenu.Item>
            )}
            {isShareContactEnabled && (
              <AxoDropdownMenu.Item
                symbol="person-circle"
                onSelect={handleOpenShareContactDialog}
              >
                {i18n('icu:CompositionArea__AttachMenu__Contact')}
              </AxoDropdownMenu.Item>
            )}
          </AxoDropdownMenu.Content>
        </AxoDropdownMenu.Root>
      </div>
    );

  const handleScheduleClick = useCallback(() => {
    openScheduleMessageModal();
  }, [openScheduleMessageModal]);

  const sendButtonFragment = !draftEditMessage ? (
    <>
      <div className="CompositionArea__placeholder" />
      <div className="CompositionArea__button-cell">
        <AxoContextMenu.Root>
          <AxoContextMenu.Trigger>
            <div className={actionSlotClassName}>
              <AxoIconButton.Root
                symbol="send-fill"
                variant="strong-primary"
                size="md"
                label={i18n('icu:sendMessageToContact')}
                onClick={handleForceSend}
              />
            </div>
          </AxoContextMenu.Trigger>
          <AxoContextMenu.Content>
            <AxoContextMenu.Item
              symbol="clock"
              disabled={!canSend || !window.Flags?.SCHEDULED_MESSAGES}
              onSelect={handleScheduleClick}
            >
              {i18n('icu:CompositionArea__schedule-message')}
            </AxoContextMenu.Item>
          </AxoContextMenu.Content>
        </AxoContextMenu.Root>
      </div>
    </>
  ) : null;

  const hasOverlay = useHasAnyOverlay();

  function isComposerFocused() {
    return inputApiRef.current?.hasFocus() ?? false;
  }

  const onToggleLargeShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (hasOverlay) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    setLarge(x => !x);
  });

  const onEditLastMessageShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (hasOverlay) {
      return;
    }
    // Ignore keys that are part of an active IME composition (e.g. when
    // navigating the Japanese transliteration candidate menu with ArrowUp).
    if (event.isComposing) {
      return;
    }

    if (!isComposerFocused()) {
      return;
    }

    const didStartEditing = maybeEditMessage();
    if (didStartEditing) {
      event.preventDefault();
      event.stopPropagation();
    }
  });

  const onAttachFileShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (hasOverlay) {
      return;
    }
    if (!isComposerFocused()) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    launchFilePicker();
  });

  const onScheduleMessageShortcut = useEffectEvent((event: KeyboardEvent) => {
    // Scheduling isn't available while editing an already-sent message.
    if (
      hasOverlay ||
      !canSend ||
      draftEditMessage ||
      !window.Flags?.SCHEDULED_MESSAGES
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    openScheduleMessageModal();
  });

  useEffect(() => {
    return tinykeys(
      window,
      {
        ArrowUp: onEditLastMessageShortcut,
        '$mod+U': onAttachFileShortcut,
        '$mod+Shift+K': onToggleLargeShortcut,
        '$mod+Shift+Enter': onScheduleMessageShortcut,
      },
      {
        // Override default ignore so shortcuts work while textboxes are focused
        ignore: () => false,
      }
    );
  }, []);

  const handleEscape = useCallback(() => {
    if (linkPreviewResult) {
      onCloseLinkPreview(conversationId);
    } else if (quotedMessageId) {
      setQuoteByMessageId(conversationId, undefined);
    } else if (draftEditMessage) {
      discardEditMessage(conversationId);
    }
  }, [
    conversationId,
    discardEditMessage,
    draftEditMessage,
    linkPreviewResult,
    onCloseLinkPreview,
    quotedMessageId,
    setQuoteByMessageId,
  ]);

  useEscapeHandling(handleEscape);

  if (selectedMessageIds != null) {
    return (
      <SelectModeActions
        i18n={i18n}
        selectedMessageIds={selectedMessageIds}
        areSelectedMessagesForwardable={areSelectedMessagesForwardable === true}
        onExitSelectMode={() => {
          toggleSelectMode(false);
        }}
        onDeleteMessages={() => {
          window.reduxActions.globalModals.toggleDeleteMessagesModal({
            conversationId,
            messageIds: selectedMessageIds,
            onDelete() {
              toggleSelectMode(false);
            },
          });
        }}
        onForwardMessages={() => {
          if (selectedMessageIds.length > 0) {
            toggleForwardMessagesModal(
              {
                type: ForwardMessagesModalType.Forward,
                messageIds: selectedMessageIds,
              },
              () => {
                toggleSelectMode(false);
              }
            );
          }
        }}
        showToast={showToast}
      />
    );
  }

  if (isReservedConversation) {
    return null;
  }

  if (terminated) {
    return (
      <div
        className={tw(
          'border-t border-primary py-4',
          'text-center type-body-small text-secondary'
        )}
        data-testid="CompositionArea--group-terminated"
      >
        {i18n('icu:CompositionArea--group-terminated')}
      </div>
    );
  }

  if (
    isBlocked ||
    areWePending ||
    (!acceptedMessageRequest && removalStage !== 'justNotification')
  ) {
    return (
      <MessageRequestActions
        addedByName={addedByName}
        conversationType={conversationType}
        conversationId={conversationId}
        conversationName={conversationName}
        getSharedGroupNames={getSharedGroupNames}
        i18n={i18n}
        isBlocked={isBlocked}
        isHidden={isHidden}
        isReported={isReported}
        isSignalConversation={isSignalConversation}
        acceptConversation={acceptConversation}
        reportSpam={reportSpam}
        blockAndReportSpam={blockAndReportSpam}
        blockConversation={blockConversation}
        deleteConversation={deleteConversation}
      />
    );
  }

  if (conversationType === 'direct' && isSmsOnlyOrUnregistered) {
    return (
      <div
        className={classNames(['CompositionArea', 'CompositionArea--sms-only'])}
      >
        {isFetchingUUID ? (
          <Spinner
            ariaLabel={i18n('icu:CompositionArea--sms-only__spinner-label')}
            role="presentation"
            svgSize="small"
          />
        ) : (
          <>
            <h2 className="CompositionArea--sms-only__title">
              {i18n('icu:CompositionArea--sms-only__title')}
            </h2>
            <p className="CompositionArea--sms-only__body">
              {i18n('icu:CompositionArea--sms-only__body')}
            </p>
          </>
        )}
      </div>
    );
  }

  if (left) {
    return (
      <div
        className={tw(
          'border-t border-primary py-4',
          'text-center type-body-small text-secondary'
        )}
        data-testid="CompositionArea--group-no-longer-member"
      >
        {i18n('icu:CompositionArea--group-no-longer-member')}
      </div>
    );
  }

  // If no message request, but we haven't shared profile yet, we show profile-sharing UI
  if (
    !left &&
    (conversationType === 'direct' ||
      (conversationType === 'group' && groupVersion === 1)) &&
    isMissingMandatoryProfileSharing
  ) {
    return (
      <MandatoryProfileSharingActions
        addedByName={addedByName}
        conversationId={conversationId}
        conversationType={conversationType}
        conversationName={conversationName}
        i18n={i18n}
        isBlocked={isBlocked}
        isReported={isReported}
        isSignalConversation={isSignalConversation}
        acceptConversation={acceptConversation}
        reportSpam={reportSpam}
        blockAndReportSpam={blockAndReportSpam}
        blockConversation={blockConversation}
        deleteConversation={deleteConversation}
      />
    );
  }

  // If this is a V1 group, now disabled entirely, we show UI to help them upgrade
  if (!left && isGroupV1AndDisabled) {
    return (
      <GroupV1DisabledActions
        conversationId={conversationId}
        i18n={i18n}
        showGV2MigrationDialog={showGV2MigrationDialog}
      />
    );
  }

  if (areWePendingApproval) {
    return (
      <GroupV2PendingApprovalActions
        cancelJoinRequest={cancelJoinRequest}
        conversationId={conversationId}
        i18n={i18n}
      />
    );
  }

  if (announcementsOnly && !areWeAdmin) {
    return (
      <AnnouncementsOnlyGroupBanner
        getPreferredBadge={getPreferredBadge}
        groupAdmins={groupAdmins}
        i18n={i18n}
        memberColors={memberColors}
        showConversation={showConversation}
        theme={theme}
      />
    );
  }

  if (isRecording) {
    return renderSmartCompositionRecording();
  }

  if (
    draftAttachments.length === 1 &&
    draftAttachments[0] != null &&
    isVoiceMessage(draftAttachments[0])
  ) {
    const voiceNoteAttachment = draftAttachments[0];

    if (!voiceNoteAttachment.pending && voiceNoteAttachment.url) {
      return renderSmartCompositionRecordingDraft({ voiceNoteAttachment });
    }
  }

  return (
    <div className="CompositionArea">
      {attachmentToEdit &&
        'url' in attachmentToEdit &&
        attachmentToEdit.url && (
          <MediaEditor
            draftBodyRanges={draftBodyRanges}
            draftText={draftText}
            getPreferredBadge={getPreferredBadge}
            i18n={i18n}
            imageSrc={attachmentToEdit.url}
            imageToBlurHash={imageToBlurHash}
            isCreatingStory={false}
            isFormattingEnabled={isFormattingEnabled}
            isSending={false}
            isHighQuality={shouldSendHighQualityAttachments}
            isViewOnce={isViewOnce}
            showViewOnceToggle={showViewOnceToggle}
            convertDraftBodyRangesIntoHydrated={
              convertDraftBodyRangesIntoHydrated
            }
            onClose={() => {
              setAttachmentToEdit(undefined);
              inputApiRef.current?.focus();
            }}
            onDone={({
              caption,
              captionBodyRanges,
              data,
              contentType,
              blurHash,
              isViewOnce: editorIsViewOnce,
              isHighQuality: editorIsHighQuality,
            }) => {
              const newAttachment = {
                ...attachmentToEdit,
                contentType,
                blurHash,
                data,
                size: data.byteLength,
              };

              addAttachment(conversationId, newAttachment);
              setAttachmentToEdit(undefined);

              if (
                editorIsViewOnce !== undefined &&
                editorIsViewOnce !== isViewOnce
              ) {
                setViewOnce({
                  conversationId,
                  value: editorIsViewOnce,
                  toastNotify: false,
                });
              }

              if (
                editorIsHighQuality !== undefined &&
                editorIsHighQuality !== shouldSendHighQualityAttachments
              ) {
                setMediaQualitySetting(conversationId, editorIsHighQuality);
              }

              onEditorStateChange?.({
                bodyRanges: captionBodyRanges ?? [],
                conversationId,
                messageText: caption ?? '',
                sendCounter,
              });

              inputApiRef.current?.setContents(
                caption ?? '',
                convertDraftBodyRangesIntoHydrated(captionBodyRanges),
                true
              );
            }}
            onSelectEmoji={onSelectEmoji}
            onMarkStickerAsFavorite={onMarkStickerAsFavorite}
            onTextTooLong={onTextTooLong}
            ourConversationId={ourConversationId}
            platform={platform}
            emojiSkinToneDefault={emojiSkinToneDefault}
            sortedGroupMembers={sortedGroupMembers}
          />
        )}
      {isViewOnceActive ? null : (
        <div className="CompositionArea__toggle-large">
          <button
            type="button"
            className={classNames(
              'CompositionArea__toggle-large__button',
              large
                ? 'CompositionArea__toggle-large__button--large-active'
                : null
            )}
            onClick={handleToggleLarge}
            aria-label={i18n('icu:CompositionArea--expand')}
          />
        </div>
      )}
      <div
        className={classNames(
          'CompositionArea__row',
          'CompositionArea__row--column'
        )}
      >
        {isViewOnceActive
          ? null
          : quotedMessageProps && (
              <div className="quote-wrapper">
                <Quote
                  isCompose
                  {...quotedMessageProps}
                  i18n={i18n}
                  onClick={
                    quotedMessageId
                      ? () => {
                          const { quotedConversationId } = quotedMessageProps;
                          if (quotedConversationId) {
                            showConversation({
                              conversationId: quotedConversationId,
                              messageId: quotedMessageId,
                            });
                          } else {
                            scrollToMessage(conversationId, quotedMessageId);
                          }
                        }
                      : undefined
                  }
                  onClose={() => {
                    setQuoteByMessageId(conversationId, undefined);
                  }}
                />
              </div>
            )}
        {draftAttachments.length ? (
          <div className="CompositionArea__attachment-list">
            <AttachmentList
              attachments={draftAttachments}
              canEditImages
              i18n={i18n}
              onAddAttachment={launchFilePicker}
              onClickAttachment={maybeEditAttachment}
              onClose={() => onClearAttachments(conversationId)}
              onCloseAttachment={attachment => {
                removeAttachment(conversationId, attachment);
              }}
            />
          </div>
        ) : null}
      </div>
      <div
        className={classNames('CompositionArea__row', {
          'CompositionArea__row--padded': !isViewOnceActive && large,
        })}
      >
        {!large ? leftHandSideButtonsFragment : null}
        <div className="CompositionArea__input">
          <CompositionInput
            conversationId={conversationId}
            disabled={isDisabled}
            draftBodyRanges={draftBodyRanges}
            draftText={draftText}
            getPreferredBadge={getPreferredBadge}
            i18n={i18n}
            inputApi={inputApiRef}
            isFormattingEnabled={isFormattingEnabled}
            isActive={isActive}
            draftEditMessage={draftEditMessageForInput}
            large={largeForInput}
            linkPreviewLoading={linkPreviewLoadingForInput}
            linkPreviewResult={linkPreviewResultForInput}
            quotedMessageId={quotedMessageIdForInput}
            showRecoveryKeyPasteWarning={textIncludesRecoveryKey}
            onCloseLinkPreview={onCloseLinkPreview}
            onDirtyChange={setDirty}
            onEditorStateChange={onEditorStateChange}
            onSelectEmoji={onSelectEmoji}
            onSubmit={handleSubmit}
            onTextTooLong={onTextTooLong}
            ourConversationId={ourConversationId}
            platform={platform}
            sendCounter={sendCounter}
            shouldHidePopovers={shouldHidePopovers}
            emojiSkinToneDefault={emojiSkinToneDefault ?? null}
            sortedGroupMembers={sortedGroupMembers}
            theme={theme}
            showViewOnceButton={showViewOnceToggle}
            isViewOnceActive={isViewOnceActive}
            onToggleViewOnce={handleToggleViewOnce}
          />
        </div>
        {isViewOnceActive && (
          <div className="CompositionArea__button-cell">
            <div className={actionSlotClassName}>
              <AxoIconButton.Root
                size="md"
                variant="strong-primary"
                symbol="send-fill"
                label={i18n('icu:sendMessageToContact')}
                onClick={handleForceSend}
              />
            </div>
          </div>
        )}
        {!isViewOnceActive && !large && (
          <>
            {!dirty ? micButtonFragment : null}
            {editMessageFragment}
            {composerAddMenuButton}
          </>
        )}
      </div>
      {!isViewOnceActive && large ? (
        <div
          className={classNames(
            'CompositionArea__row',
            'CompositionArea__row--control-row'
          )}
        >
          {leftHandSideButtonsFragment}
          {composerAddMenuButton}
          {!dirty ? micButtonFragment : null}
          {editMessageFragment}
          {dirty || !shouldShowMicrophone ? sendButtonFragment : null}
        </div>
      ) : null}
      <CompositionUpload
        conversationId={conversationId}
        draftAttachments={draftAttachments}
        i18n={i18n}
        processAttachments={processAttachments}
        ref={fileInputRef}
      />
      <CompositionUpload
        conversationId={conversationId}
        draftAttachments={draftAttachments}
        i18n={i18n}
        processAttachments={processAttachments}
        ref={photoVideoInputRef}
        acceptMediaOnly
        testId="attachfile-input-media"
      />
      {isPollModalOpen && (
        <PollCreateModal
          i18n={i18n}
          onClose={handleClosePollModal}
          onSendPoll={handleSendPoll}
        />
      )}
      {isShareContactDialogOpen &&
        renderShareContactDialog({
          conversationId,
          onClose: handleCloseShareContactDialog,
        })}
    </div>
  );
});
