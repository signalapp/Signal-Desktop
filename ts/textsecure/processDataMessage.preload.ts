// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { ReceiptCredentialPresentation } from '@signalapp/libsignal-client/zkgroup.js';
import lodash from 'lodash';

import { assertDev, strictAssert } from '../util/assert.std.ts';
import { dropNull } from '../util/dropNull.std.ts';
import {
  fromAciUuidBytes,
  fromAciUuidBytesOrString,
} from '../util/ServiceId.node.ts';
import { getTimestampFromLong } from '../util/timestampLongUtils.std.ts';
import { isKnownProtoEnumMember } from '../util/isKnownProtoEnumMember.std.ts';
import { isValidDuration } from '../util/isValidDuration.std.ts';
import { SignalService as Proto } from '../protobuf/index.std.ts';
import { deriveGroupFields } from '../groups.preload.ts';
import * as Bytes from '../Bytes.std.ts';

import type {
  ProcessedAttachment,
  ProcessedDataMessage,
  ProcessedGroupV2Context,
  ProcessedQuote,
  ProcessedContact,
  ProcessedPreview,
  ProcessedSticker,
  ProcessedReaction,
  ProcessedPollCreate,
  ProcessedPollVote,
  ProcessedPollTerminate,
  ProcessedDelete,
  ProcessedAdminDelete,
  ProcessedGiftBadge,
  ProcessedStoryContext,
  ProcessedPinMessage,
  ProcessedUnpinMessage,
} from './Types.d.ts';
import { GiftBadgeStates } from '../types/GiftBadgeStates.std.ts';
import {
  AddressType,
  ContactFormType,
  limitContactFieldEntries,
} from '../types/EmbeddedContact.std.ts';
import type { RawBodyRange } from '../types/BodyRange.std.ts';
import {
  APPLICATION_OCTET_STREAM,
  stringToMIMEType,
} from '../types/MIME.std.ts';
import {
  SECOND,
  DurationInSeconds,
  HOUR,
} from '../util/durations/index.std.ts';
import type { AnyPaymentEvent } from '../types/Payment.std.ts';
import { PaymentEventKind } from '../types/Payment.std.ts';
import { filterAndClean } from '../util/BodyRange.node.ts';
import { bytesToUuid } from '../util/uuidToBytes.std.ts';
import { createName } from '../util/attachmentPath.node.ts';
import {
  getMessageAttachmentClass,
  getValidBlurHash,
  getValidMessageAttachments,
  partitionBodyAndNormalAttachments,
} from '../util/Attachment.std.ts';
import { isNotNil } from '../util/isNotNil.std.ts';
import { createLogger } from '../logging/log.std.ts';

import { toNumber } from '../util/toNumber.std.ts';
import { Emoji } from '@signalapp/emoji';
import { isValidStickerPackIdAndKey } from '../types/Stickers.preload.ts';
import { DurationSecs, GroupId, SentTimestampMs } from '@signalapp/types';

const { isNumber } = lodash;

const log = createLogger('processDataMessage');

const FLAGS = Proto.DataMessage.Flags;
export const ATTACHMENT_MAX = 32;

const MAX_WAVEFORM_LENGTH = 100;

export function processAttachment(
  attachment: Proto.AttachmentPointer
): ProcessedAttachment;
export function processAttachment(
  attachment?: Proto.AttachmentPointer | null
): ProcessedAttachment | undefined;

export function processAttachment(
  attachment?: Proto.AttachmentPointer | null
): ProcessedAttachment | undefined {
  if (attachment == null) {
    return undefined;
  }

  const {
    cdnNumber,
    attachmentIdentifier,
    clientUuid,
    key,
    size,
    contentType,
    digest,
    incrementalMac,
    chunkSize,
    fileName,
    flags,
    width,
    height,
    caption,
    blurHash,
    audioWaveform,
    audioDurationSeconds,
  } = attachment;

  if (!isNumber(size)) {
    throw new Error('Missing size on incoming attachment!');
  }

  let uploadTimestamp: number | undefined =
    toNumber(attachment.uploadTimestamp) ?? 0;

  // Make sure uploadTimestamp is not set to an obviously wrong future value (we use
  // uploadTimestamp to determine whether to re-use CDN pointers)
  if (uploadTimestamp && uploadTimestamp > Date.now() + 12 * HOUR) {
    log.warn('uploadTimestamp is in the future, dropping');
    uploadTimestamp = undefined;
  }

  return {
    cdnKey: attachmentIdentifier?.cdnKey,
    cdnNumber: cdnNumber ?? 0,
    chunkSize: chunkSize ?? undefined,
    fileName: fileName ?? undefined,
    flags: flags ?? undefined,
    width: width ?? undefined,
    height: height ?? undefined,
    caption: caption ?? undefined,
    blurHash: getValidBlurHash(blurHash),
    uploadTimestamp,
    cdnId:
      attachmentIdentifier?.cdnId === 0n
        ? undefined
        : attachmentIdentifier?.cdnId?.toString(),
    clientUuid: Bytes.isNotEmpty(clientUuid)
      ? bytesToUuid(clientUuid)
      : undefined,
    contentType: contentType
      ? stringToMIMEType(contentType)
      : APPLICATION_OCTET_STREAM,
    digest: Bytes.isNotEmpty(digest) ? Bytes.toBase64(digest) : undefined,
    incrementalMac: Bytes.isNotEmpty(incrementalMac)
      ? Bytes.toBase64(incrementalMac)
      : undefined,
    key: Bytes.isNotEmpty(key) ? Bytes.toBase64(key) : undefined,
    size,
    audioWaveform: Bytes.isNotEmpty(audioWaveform)
      ? Array.from(audioWaveform.subarray(0, MAX_WAVEFORM_LENGTH))
      : undefined,
    duration: isValidDuration(audioDurationSeconds)
      ? audioDurationSeconds
      : undefined,
  };
}

export function processGroupV2Context(
  groupV2?: Proto.GroupContextV2 | null
): ProcessedGroupV2Context | undefined {
  if (!groupV2) {
    return undefined;
  }

  strictAssert(groupV2.masterKey, 'groupV2 context without masterKey');
  const data = deriveGroupFields(groupV2.masterKey);

  return {
    masterKey: Bytes.toBase64(groupV2.masterKey),
    revision: groupV2.revision ?? 0,
    groupChange: groupV2.groupChange
      ? Bytes.toBase64(groupV2.groupChange)
      : undefined,
    deleteData: groupV2.deleteData
      ? {
          memberAcis: (groupV2.deleteData.memberAcis ?? []).map(aci =>
            fromAciUuidBytes(aci)
          ),
          terminate: groupV2.deleteData.terminate ?? undefined,
        }
      : undefined,
    id: Bytes.toBase64(data.id),
    secretParams: Bytes.toBase64(data.secretParams),
    publicParams: Bytes.toBase64(data.publicParams),
  };
}

function processPayment(
  payment?: Proto.DataMessage.Payment | null
): AnyPaymentEvent | undefined {
  if (!payment) {
    return undefined;
  }

  if (payment.Item?.notification != null) {
    return {
      kind: PaymentEventKind.Notification,
      note: payment.Item.notification.note ?? null,
    };
  }

  if (payment.Item?.activation != null) {
    if (
      payment.Item.activation.type ===
      Proto.DataMessage.Payment.Activation.Type.REQUEST
    ) {
      return { kind: PaymentEventKind.ActivationRequest };
    }
    if (
      payment.Item.activation.type ===
      Proto.DataMessage.Payment.Activation.Type.ACTIVATED
    ) {
      return { kind: PaymentEventKind.Activation };
    }
  }

  return undefined;
}

function processQuote(
  quote?: Proto.DataMessage.Quote | null
): ProcessedQuote | undefined {
  if (!quote) {
    return undefined;
  }

  const { authorAci: rawAuthorAci, authorAciBinary } = quote;
  const authorAci = fromAciUuidBytesOrString(
    authorAciBinary,
    rawAuthorAci,
    'Quote.authorAci'
  );

  return {
    id: toNumber(quote.id) ?? 0,
    authorAci,
    groupId: Bytes.isNotEmpty(quote.groupId)
      ? GroupId.decode(quote.groupId as GroupId.Encoded)
      : null,
    text: quote.text ?? '',
    attachments: (quote.attachments ?? []).slice(0, 1).map(attachment => {
      return {
        contentType: attachment.contentType
          ? stringToMIMEType(attachment.contentType)
          : APPLICATION_OCTET_STREAM,
        fileName: attachment.fileName ?? '',
        thumbnail: processAttachment(attachment.thumbnail),
      };
    }),
    bodyRanges: filterAndClean(
      quote.bodyRanges.map(processBodyRange).filter(isNotNil)
    ),
    type: isKnownProtoEnumMember(Proto.DataMessage.Quote.Type, quote.type)
      ? quote.type
      : Proto.DataMessage.Quote.Type.NORMAL,
  };
}

function processStoryContext(
  storyContext?: Proto.DataMessage.StoryContext | null
): ProcessedStoryContext | undefined {
  if (!storyContext) {
    return undefined;
  }

  const {
    authorAci: rawAuthorAci,
    authorAciBinary,
    sentTimestamp,
  } = storyContext;
  const authorAci = fromAciUuidBytesOrString(
    authorAciBinary,
    rawAuthorAci,
    'StoryContext.authorAci'
  );

  return {
    authorAci,
    sentTimestamp: getTimestampFromLong(sentTimestamp),
  };
}

function processContact(
  contact?: ReadonlyArray<Proto.DataMessage.Contact> | null
): ReadonlyArray<ProcessedContact> | undefined {
  if (!contact) {
    return undefined;
  }

  return contact.slice(0, 1).map(item => {
    const {
      aciBinary,
      name,
      number,
      email,
      address,
      avatar,
      organization,
      nickname,
      note,
    } = item;
    return {
      aci: aciBinary ? fromAciUuidBytes(aciBinary) : undefined,
      name: name
        ? {
            givenName: dropNull(name.givenName),
            familyName: dropNull(name.familyName),
            prefix: dropNull(name.prefix),
            suffix: dropNull(name.suffix),
            middleName: dropNull(name.middleName),
            nickname: dropNull(name.nickname),
          }
        : undefined,
      number: limitContactFieldEntries(number, 'number')
        .map(({ value, type, label }) =>
          value
            ? {
                value,
                type: processContactPhoneType(type),
                label: dropNull(label),
              }
            : undefined
        )
        .filter(isNotNil),
      email: limitContactFieldEntries(email, 'email')
        .map(({ value, type, label }) =>
          value
            ? {
                value,
                type: processContactEmailType(type),
                label: dropNull(label),
              }
            : undefined
        )
        .filter(isNotNil),
      address: limitContactFieldEntries(address, 'address').map(addr => ({
        type: processContactAddressType(addr.type),
        label: dropNull(addr.label),
        street: dropNull(addr.street),
        pobox: dropNull(addr.pobox),
        neighborhood: dropNull(addr.neighborhood),
        city: dropNull(addr.city),
        region: dropNull(addr.region),
        postcode: dropNull(addr.postcode),
        country: dropNull(addr.country),
      })),
      organization: dropNull(organization),
      avatar: avatar
        ? {
            avatar: processAttachment(avatar.avatar),
            isProfile: Boolean(avatar.isProfile),
          }
        : undefined,
      nickname: nickname
        ? {
            givenName: nickname.given ?? undefined,
            familyName: nickname.family ?? undefined,
          }
        : undefined,
      note: note ?? undefined,
    };
  });
}

function processContactPhoneType(
  type: Proto.DataMessage.Contact.Phone.$NullableType | null
): ContactFormType {
  const { Type } = Proto.DataMessage.Contact.Phone;
  switch (type) {
    case Type.MOBILE:
      return ContactFormType.MOBILE;
    case Type.WORK:
      return ContactFormType.WORK;
    case Type.CUSTOM:
      return ContactFormType.CUSTOM;
    default:
      return ContactFormType.HOME;
  }
}

function processContactEmailType(
  type: Proto.DataMessage.Contact.Email.$NullableType | null
): ContactFormType {
  const { Type } = Proto.DataMessage.Contact.Email;
  switch (type) {
    case Type.MOBILE:
      return ContactFormType.MOBILE;
    case Type.WORK:
      return ContactFormType.WORK;
    case Type.CUSTOM:
      return ContactFormType.CUSTOM;
    default:
      return ContactFormType.HOME;
  }
}

function processContactAddressType(
  type: Proto.DataMessage.Contact.PostalAddress.$NullableType | null
): AddressType {
  const { Type } = Proto.DataMessage.Contact.PostalAddress;
  switch (type) {
    case Type.WORK:
      return AddressType.WORK;
    case Type.CUSTOM:
      return AddressType.CUSTOM;
    default:
      return AddressType.HOME;
  }
}

function isLinkPreviewDateValid(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    !Number.isNaN(value) &&
    Number.isFinite(value) &&
    value > 0
  );
}

function cleanLinkPreviewDate(value?: bigint | null): number | undefined {
  const result = toNumber(value);
  return isLinkPreviewDateValid(result) ? result : undefined;
}

export function processPreview(
  preview?: ReadonlyArray<Proto.Preview> | null
): ReadonlyArray<ProcessedPreview> | undefined {
  if (!preview) {
    return undefined;
  }

  return preview.slice(0, 1).map(item => {
    return {
      url: item.url ?? '',
      title: item.title ?? '',
      image: item.image ? processAttachment(item.image) : undefined,
      description: item.description ?? '',
      date: cleanLinkPreviewDate(item.date),
    };
  });
}

function processSticker(
  sticker?: Proto.DataMessage.Sticker | null
): ProcessedSticker | undefined {
  if (!sticker?.packId || !sticker.packKey) {
    if (sticker) {
      log.warn('Dropping sticker without packId and packKey');
    }
    return undefined;
  }

  if (!isValidStickerPackIdAndKey(sticker.packId, sticker.packKey)) {
    log.warn('Dropping sticker with invalid packId or packKey');
    return undefined;
  }

  return {
    packId: Bytes.toHex(sticker.packId),
    packKey: Bytes.toBase64(sticker.packKey),
    stickerId: sticker.stickerId ?? 0,
    emoji:
      sticker.emoji != null
        ? Emoji.unsafeCastMaybeInvalidStringToVariant(sticker.emoji)
        : undefined,
    data: processAttachment(sticker.data),
  };
}

function processReaction(
  reaction?: Proto.DataMessage.Reaction | null
): ProcessedReaction | undefined {
  if (!reaction) {
    return undefined;
  }

  const { targetAuthorAci: rawTargetAuthorAci, targetAuthorAciBinary } =
    reaction;
  const targetAuthorAci = fromAciUuidBytesOrString(
    targetAuthorAciBinary,
    rawTargetAuthorAci,
    'Reaction.targetAuthorAci'
  );

  return {
    emoji:
      reaction.emoji != null
        ? Emoji.unsafeCastMaybeInvalidStringToVariant(reaction.emoji)
        : undefined,
    remove: Boolean(reaction.remove),
    targetAuthorAci,
    targetTimestamp: toNumber(reaction.targetSentTimestamp) ?? 0,
  };
}

function processPinMessage(
  pinMessage?: Proto.DataMessage.PinMessage | null
): ProcessedPinMessage | undefined {
  if (pinMessage == null) {
    return undefined;
  }

  strictAssert(pinMessage.targetSentTimestamp, 'Missing targetSentTimestamp');
  const targetSentTimestamp = SentTimestampMs.fromBigInt(
    pinMessage.targetSentTimestamp
  );

  const targetAuthorAci = fromAciUuidBytes(pinMessage.targetAuthorAciBinary);
  strictAssert(targetAuthorAci, 'Missing targetAuthorAciBinary');

  let pinDuration: DurationSecs | null;
  if (pinMessage.pinDuration?.pinDurationForever) {
    pinDuration = null;
  } else {
    strictAssert(
      pinMessage.pinDuration?.pinDurationSeconds,
      'Missing pinDurationSeconds'
    );
    pinDuration = DurationSecs.fromSeconds(
      pinMessage.pinDuration.pinDurationSeconds
    );
  }

  return {
    targetSentTimestamp,
    targetAuthorAci,
    pinDuration,
  };
}

function processPollCreate(
  pollCreate?: Proto.DataMessage.PollCreate | null
): ProcessedPollCreate | undefined {
  if (!pollCreate) {
    return undefined;
  }

  return {
    question: pollCreate.question ?? '',
    options: pollCreate.options?.filter(isNotNil) || [],
    allowMultiple: Boolean(pollCreate.allowMultiple),
  };
}

function processPollVote(
  pollVote?: Proto.DataMessage.PollVote | null
): ProcessedPollVote | undefined {
  if (!pollVote) {
    return undefined;
  }

  const targetAuthorAci = fromAciUuidBytesOrString(
    pollVote.targetAuthorAciBinary,
    undefined,
    'PollVote.targetAuthorAci'
  );
  const uniqueOptionIndexes = [
    ...new Set((pollVote.optionIndexes ?? []).filter(isNotNil)),
  ];

  return {
    targetAuthorAci,
    targetTimestamp: toNumber(pollVote.targetSentTimestamp) ?? 0,
    optionIndexes: uniqueOptionIndexes,
    voteCount: pollVote.voteCount || 0,
  };
}

function processPollTerminate(
  pollTerminate?: Proto.DataMessage.PollTerminate | null
): ProcessedPollTerminate | undefined {
  if (!pollTerminate) {
    return undefined;
  }

  return {
    targetTimestamp: toNumber(pollTerminate.targetSentTimestamp) ?? 0,
  };
}

function processDelete(
  del?: Proto.DataMessage.Delete | null
): ProcessedDelete | undefined {
  if (!del) {
    return undefined;
  }

  return {
    targetSentTimestamp: toNumber(del.targetSentTimestamp) ?? 0,
  };
}

function processAdminDelete(
  adminDelete?: Proto.DataMessage.AdminDelete | null
): ProcessedAdminDelete | undefined {
  if (!adminDelete) {
    return undefined;
  }

  const targetSentTimestamp = toNumber(adminDelete.targetSentTimestamp);
  strictAssert(targetSentTimestamp, 'AdminDelete missing targetSentTimestamp');

  const targetAuthorAci = fromAciUuidBytes(adminDelete.targetAuthorAciBinary);
  strictAssert(targetAuthorAci, 'AdminDelete missing targetAuthorAciBinary');

  return {
    targetSentTimestamp,
    targetAuthorAci,
  };
}

function processGiftBadge(
  giftBadge: Proto.DataMessage.GiftBadge | null | undefined
): ProcessedGiftBadge | undefined {
  if (
    !giftBadge ||
    !giftBadge.receiptCredentialPresentation ||
    giftBadge.receiptCredentialPresentation.length === 0
  ) {
    return undefined;
  }

  const receipt = new ReceiptCredentialPresentation(
    giftBadge.receiptCredentialPresentation
  );

  return {
    expiration: receipt.getReceiptExpirationTime() * SECOND,
    id: undefined,
    level: Number(receipt.getReceiptLevel()),
    receiptCredentialPresentation: Bytes.toBase64(
      giftBadge.receiptCredentialPresentation
    ),
    state: GiftBadgeStates.Unopened,
  };
}

function processUnpinMessage(
  unpinMessage?: Proto.DataMessage.UnpinMessage | null
): ProcessedUnpinMessage | undefined {
  if (unpinMessage == null) {
    return undefined;
  }

  const targetSentTimestamp = toNumber(unpinMessage.targetSentTimestamp);
  strictAssert(targetSentTimestamp, 'Missing targetSentTimestamp');

  const targetAuthorAci = fromAciUuidBytes(unpinMessage.targetAuthorAciBinary);
  strictAssert(targetAuthorAci, 'Missing targetAuthorAciBinary');

  return {
    targetSentTimestamp,
    targetAuthorAci,
  };
}

export function processDataMessage(
  message: Proto.DataMessage,
  envelopeTimestamp: number,

  // Only for testing
  { _createName: doCreateName = createName } = {}
): ProcessedDataMessage {
  // Now that its decrypted, validate the message and clean it up for consumer
  //   processing
  // Note that messages may (generally) only perform one action and we ignore remaining
  //   fields after the first action.

  if (!message.timestamp) {
    throw new Error('Missing timestamp on dataMessage');
  }

  const timestamp = toNumber(message.timestamp);

  if (envelopeTimestamp !== timestamp) {
    throw new Error(
      `Timestamp ${timestamp} in DataMessage did not ` +
        `match envelope timestamp ${envelopeTimestamp}`
    );
  }

  const processedAttachments = message.attachments
    ?.map((attachment: Proto.AttachmentPointer) => ({
      ...processAttachment(attachment),
      downloadPath: doCreateName(),
    }))
    .filter(isNotNil);

  const logId = `processDataMessage(${timestamp})`;

  const { bodyAttachment, attachments } = partitionBodyAndNormalAttachments(
    { attachments: processedAttachments ?? [] },
    { logId }
  );

  const renderableAttachments = getValidMessageAttachments(attachments);
  if (attachments[0] && renderableAttachments.length < attachments.length) {
    log.warn(
      `${logId}: message leads with ${getMessageAttachmentClass(attachments)} but ` +
        `has ${attachments.length} attachments; dropping ` +
        `${attachments.length - renderableAttachments.length}`
    );
  }
  const result: ProcessedDataMessage = {
    body: message.body ?? '',
    bodyAttachment,
    attachments: renderableAttachments,
    groupV2: processGroupV2Context(message.groupV2),
    flags: message.flags ?? 0,
    expireTimer: DurationInSeconds.fromSeconds(message.expireTimer ?? 0),
    expireTimerVersion: message.expireTimerVersion ?? 0,
    profileKey:
      message.profileKey && message.profileKey.length > 0
        ? Bytes.toBase64(message.profileKey)
        : undefined,
    timestamp,
    payment: processPayment(message.payment),
    quote: processQuote(message.quote),
    contact: processContact(message.contact),
    preview: processPreview(message.preview),
    sticker: processSticker(message.sticker),
    requiredProtocolVersion: message.requiredProtocolVersion ?? 0,
    isViewOnce: Boolean(message.isViewOnce),
    reaction: processReaction(message.reaction),
    pinMessage: processPinMessage(message.pinMessage),
    pollCreate: processPollCreate(message.pollCreate),
    pollVote: processPollVote(message.pollVote),
    pollTerminate: processPollTerminate(message.pollTerminate),
    delete: processDelete(message.delete),
    adminDelete: processAdminDelete(message.adminDelete),
    bodyRanges: filterAndClean(
      message.bodyRanges.map(processBodyRange).filter(isNotNil)
    ),
    groupCallUpdate: dropNull(message.groupCallUpdate),
    storyContext: processStoryContext(message.storyContext),
    giftBadge: processGiftBadge(message.giftBadge),
    unpinMessage: processUnpinMessage(message.unpinMessage),
  };

  // oxlint-disable-next-line no-bitwise
  const isEndSession = Boolean(result.flags & FLAGS.END_SESSION);
  const isExpirationTimerUpdate = Boolean(
    // oxlint-disable-next-line no-bitwise
    result.flags & FLAGS.EXPIRATION_TIMER_UPDATE
  );
  // oxlint-disable-next-line no-bitwise
  const isProfileKeyUpdate = Boolean(result.flags & FLAGS.PROFILE_KEY_UPDATE);
  // The following assertion codifies an assumption: 0 or 1 flags are set, but never
  //   more. This assumption is fine as of this writing, but may not always be.
  const flagCount = [
    isEndSession,
    isExpirationTimerUpdate,
    isProfileKeyUpdate,
  ].filter(Boolean).length;
  assertDev(
    flagCount <= 1,
    `Expected exactly <=1 flags to be set, but got ${flagCount}`
  );

  if (isEndSession) {
    result.body = undefined;
    result.attachments = [];
    return result;
  }

  if (isExpirationTimerUpdate) {
    result.body = undefined;
    result.attachments = [];
  } else if (isProfileKeyUpdate) {
    result.body = undefined;
    result.attachments = [];
  } else if (result.flags !== 0) {
    throw new Error(`Unknown flags in message: ${result.flags}`);
  }

  const attachmentCount = result.attachments.length;
  if (attachmentCount > ATTACHMENT_MAX) {
    log.warn(
      `Too many attachments: ${attachmentCount} included in one message, ` +
        `max is ${ATTACHMENT_MAX}`
    );

    result.attachments = result.attachments.slice(0, ATTACHMENT_MAX);
  }

  return result;
}

export function processBodyRange(
  proto: Proto.BodyRange
): RawBodyRange | undefined {
  if (proto.associatedValue == null) {
    return undefined;
  }
  if (proto.associatedValue.style) {
    return {
      start: proto.start ?? 0,
      length: proto.length ?? 0,
      style: isKnownProtoEnumMember(
        Proto.BodyRange.Style,
        proto.associatedValue.style
      )
        ? proto.associatedValue.style
        : 0,
    };
  }

  const mentionAci = fromAciUuidBytesOrString(
    proto.associatedValue.mentionAciBinary,
    proto.associatedValue.mentionAci,
    'BodyRange.mentionAci'
  );
  strictAssert(mentionAci != null, 'Expected mentionAci');

  return {
    start: proto.start ?? 0,
    length: proto.length ?? 0,
    mentionAci,
  };
}
