// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { createReadStream } from 'node:fs';
import { PassThrough } from 'node:stream';
import { LibSignalErrorBase, ErrorCode } from '@signalapp/libsignal-client';
import type {
  AttachmentType,
  UploadedAttachmentType,
} from '../types/Attachment.std.ts';
import * as Bytes from '../Bytes.std.ts';
import { createLogger } from '../logging/log.std.ts';
import {
  MIMETypeToString,
  supportsIncrementalMac,
  isAudio,
} from '../types/MIME.std.ts';
import { getRandomBytes } from '../Crypto.node.ts';
import { backupsService } from '../services/backups/index.preload.ts';
import { tusUpload } from './uploads/tusProtocol.node.ts';
import { defaultFileReader } from './uploads/uploads.node.ts';
import {
  type AttachmentUploadFormType,
  getAttachmentUploadForm,
  createFetchForAttachmentUpload,
  putEncryptedAttachment,
  getConfig,
} from '../textsecure/WebAPI.preload.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import {
  type EncryptedAttachmentV2,
  decryptAttachmentV2ToSink,
  encryptAttachmentV2ToDisk,
  safeUnlink,
  type PlaintextSourceType,
} from '../AttachmentCrypto.node.ts';
import { missingCaseError } from './missingCaseError.std.ts';
import { uuidToBytes } from './uuidToBytes.std.ts';
import { DAY, HOUR } from './durations/index.std.ts';
import { isImageAttachment, isVideoAttachment } from './Attachment.std.ts';
import { getAbsoluteAttachmentPath } from './migrations.preload.ts';
import { isMoreRecentThan } from './timestamp.std.ts';
import { DataReader } from '../sql/Client.dom.ts';
import {
  isValidAttachmentKey,
  isValidDigest,
  isValidPlaintextHash,
} from '../types/Crypto.std.ts';
import type { ExistingAttachmentUploadData } from '../sql/Interface.std.ts';
import { maybeRefreshRemoteConfig } from '../RemoteConfig.std.ts';
import { strictAssert, assertDev } from './assert.std.ts';

const CDNS_SUPPORTING_TUS = new Set([3]);
const MAX_DURATION_TO_REUSE_ATTACHMENT_CDN_POINTER = 3 * DAY;

const log = createLogger('uploadAttachment');

export async function uploadAttachment(
  attachment: AttachmentType,
  { allowFileName = false }: { allowFileName?: boolean } = {}
): Promise<UploadedAttachmentType> {
  strictAssert(
    attachment.transcodingTargetQuality == null,
    'Attachment needs transcoding'
  );

  const existingPointer = await getReusableAttachmentPointer(attachment, {
    allowFileName,
  });
  if (existingPointer) {
    return existingPointer;
  }

  strictAssert(attachment.path != null, 'Attachment must be present on disk');
  strictAssert(
    attachment.localKey != null,
    'Attachment must be encrypted on disk'
  );

  const keys = getRandomBytes(64);
  const uploadTimestamp = Date.now();

  const passthrough = new PassThrough();
  const [
    {
      cdnKey,
      cdnNumber,
      encrypted: { digest, plaintextHash, incrementalMac, chunkSize },
    },
  ] = await Promise.all([
    encryptAndUploadAttachment({
      keys,
      needIncrementalMac: supportsIncrementalMac(attachment.contentType),
      plaintext: { stream: passthrough, size: attachment.size },
      uploadType: 'standard',
    }),
    decryptAttachmentV2ToSink(
      {
        idForLogging: `uploadAttachment(${attachment.clientUuid})`,
        size: attachment.size,
        ciphertextPath: getAbsoluteAttachmentPath(attachment.path),
        type: 'local',
        keysBase64: attachment.localKey,
      },
      passthrough
    ),
  ]);

  return getAttachmentPointer(
    attachment,
    {
      keys,
      cdnKey,
      cdnNumber,
      digest,
      plaintextHash,
      incrementalMac,
      chunkSize,
      uploadTimestamp,
    },
    { allowFileName }
  );
}

export async function getReusableAttachmentPointer(
  attachment: AttachmentType,
  { allowFileName = false }: { allowFileName?: boolean } = {}
): Promise<UploadedAttachmentType | undefined> {
  const dataForReuse = await getAttachmentUploadDataForReuse(attachment);
  if (!dataForReuse || !isValidPlaintextHash(attachment.plaintextHash)) {
    return undefined;
  }

  log.info('reusing attachment uploaded at', dataForReuse.uploadTimestamp);

  const needIncrementalMac = supportsIncrementalMac(attachment.contentType);
  return getAttachmentPointer(
    attachment,
    {
      keys: Bytes.fromBase64(dataForReuse.key),
      cdnKey: dataForReuse.cdnKey,
      cdnNumber: dataForReuse.cdnNumber,
      digest: Bytes.fromBase64(dataForReuse.digest),
      plaintextHash: attachment.plaintextHash,
      incrementalMac:
        needIncrementalMac && dataForReuse.incrementalMac
          ? Bytes.fromBase64(dataForReuse.incrementalMac)
          : undefined,
      chunkSize:
        needIncrementalMac && dataForReuse.chunkSize
          ? dataForReuse.chunkSize
          : undefined,
      uploadTimestamp: dataForReuse.uploadTimestamp,
    },
    { allowFileName }
  );
}

function getAttachmentPointer(
  attachment: AttachmentType,
  {
    keys,
    cdnKey,
    cdnNumber,
    digest,
    plaintextHash,
    incrementalMac,
    chunkSize,
    uploadTimestamp,
  }: {
    keys: Uint8Array<ArrayBuffer>;
    cdnKey: string;
    cdnNumber: number;
    digest: Uint8Array<ArrayBuffer>;
    plaintextHash: string;
    incrementalMac: Uint8Array<ArrayBuffer> | undefined;
    chunkSize: number | undefined;
    uploadTimestamp: number;
  },
  { allowFileName }: { allowFileName: boolean }
): UploadedAttachmentType {
  const {
    blurHash,
    caption,
    clientUuid,
    flags,
    height,
    width,
    audioWaveform,
    duration,
  } = attachment;

  let { fileName } = attachment;
  if (
    !allowFileName &&
    (isImageAttachment(attachment) || isVideoAttachment(attachment))
  ) {
    assertDev(
      fileName == null || fileName === '',
      'Filename should be stripped from visual attachments'
    );

    if (fileName != null) {
      // We continue to strip the filename here just in case there are old draft
      // attachments without filenames stripped
      fileName = undefined;
    }
  }

  return {
    attachmentIdentifier: {
      cdnKey,
    },
    cdnNumber,
    clientUuid: clientUuid ? uuidToBytes(clientUuid) : null,
    key: keys,
    size: attachment.size,
    digest,
    plaintextHash,
    incrementalMac: incrementalMac ?? null,
    chunkSize: chunkSize ?? null,
    uploadTimestamp: BigInt(uploadTimestamp),

    contentType: MIMETypeToString(attachment.contentType),
    fileName: fileName || null,
    flags: flags ?? null,
    width: width ?? null,
    height: height ?? null,
    caption: caption || null,
    blurHash: blurHash || null,
    audioWaveform: audioWaveform?.length ? new Uint8Array(audioWaveform) : null,
    audioDurationSeconds: isAudio(attachment.contentType)
      ? duration || null
      : null,

    thumbnail: null,
  };
}

export async function encryptAndUploadAttachment({
  keys,
  needIncrementalMac,
  plaintext,
  uploadType,
}: {
  keys: Uint8Array<ArrayBuffer>;
  needIncrementalMac: boolean;
  plaintext: PlaintextSourceType;
  uploadType: 'standard' | 'backup';
}): Promise<{
  cdnKey: string;
  cdnNumber: number;
  encrypted: EncryptedAttachmentV2;
}> {
  let uploadForm: AttachmentUploadFormType;
  let absoluteCiphertextPath: string | undefined;

  try {
    const encrypted = await encryptAttachmentV2ToDisk({
      getAbsoluteAttachmentPath,
      keys,
      needIncrementalMac,
      plaintext,
    });

    absoluteCiphertextPath = getAbsoluteAttachmentPath(encrypted.path);

    switch (uploadType) {
      case 'standard':
        uploadForm = await getAttachmentUploadForm({
          uploadSize: encrypted.ciphertextSize,
        });
        break;
      case 'backup':
        uploadForm = await backupsService.api.getMediaUploadForm(
          encrypted.ciphertextSize
        );
        break;
      default:
        throw missingCaseError(uploadType);
    }

    await uploadFile({
      absoluteCiphertextPath,
      ciphertextFileSize: encrypted.ciphertextSize,
      uploadForm,
    });

    return { cdnKey: uploadForm.key, cdnNumber: uploadForm.cdn, encrypted };
  } catch (error) {
    if (
      error instanceof LibSignalErrorBase &&
      error.code === ErrorCode.UploadTooLarge
    ) {
      await maybeRefreshRemoteConfig({
        getConfig,
        storage: itemStorage,
        ourVersion: window.getVersion(),
        showToast: window.reduxActions.toast.showToast,
      });
    }
    throw error;
  } finally {
    if (absoluteCiphertextPath) {
      await safeUnlink(absoluteCiphertextPath);
    }
  }
}

export async function uploadFile({
  absoluteCiphertextPath,
  ciphertextFileSize,
  uploadForm,
  abortSignal,
}: {
  absoluteCiphertextPath: string;
  ciphertextFileSize: number;
  uploadForm: AttachmentUploadFormType;
  abortSignal?: AbortSignal;
}): Promise<void> {
  if (CDNS_SUPPORTING_TUS.has(uploadForm.cdn)) {
    const fetchFn = createFetchForAttachmentUpload(uploadForm);
    await tusUpload({
      endpoint: uploadForm.signedUploadLocation,
      // the upload form headers are already included in the created fetch function
      headers: {},
      fileName: uploadForm.key,
      filePath: absoluteCiphertextPath,
      fileSize: ciphertextFileSize,
      reader: defaultFileReader,
      fetchFn,
      signal: abortSignal,
    });
  } else {
    await putEncryptedAttachment(
      (start, end) => createReadStream(absoluteCiphertextPath, { start, end }),
      ciphertextFileSize,
      uploadForm,
      abortSignal
    );
  }
}

async function getAttachmentUploadDataForReuse(
  attachment: AttachmentType
): Promise<ExistingAttachmentUploadData | null> {
  if (!isValidPlaintextHash(attachment.plaintextHash)) {
    return null;
  }

  if (isValidCdnDataForReuse(attachment)) {
    return {
      cdnKey: attachment.cdnKey,
      cdnNumber: attachment.cdnNumber,
      key: attachment.key,
      digest: attachment.digest,
      uploadTimestamp: attachment.uploadTimestamp,
      incrementalMac: attachment.incrementalMac ?? null,
      chunkSize: attachment.chunkSize ?? null,
    };
  }

  const recentAttachmentUploadData =
    await DataReader.getMostRecentAttachmentUploadData(
      attachment.plaintextHash
    );

  if (
    recentAttachmentUploadData &&
    isValidCdnDataForReuse(recentAttachmentUploadData)
  ) {
    return recentAttachmentUploadData;
  }

  return null;
}

function isValidCdnDataForReuse(attachment: {
  cdnKey?: string;
  cdnNumber?: number;
  digest?: string;
  key?: string;
  uploadTimestamp?: number;
}): attachment is {
  cdnKey: string;
  cdnNumber: number;
  digest: string;
  key: string;
  uploadTimestamp: number;
} {
  return Boolean(
    isValidDigest(attachment.digest) &&
    isValidAttachmentKey(attachment.key) &&
    attachment.cdnKey != null &&
    attachment.cdnNumber != null &&
    attachment.uploadTimestamp &&
    isMoreRecentThan(
      attachment.uploadTimestamp,
      MAX_DURATION_TO_REUSE_ATTACHMENT_CDN_POINTER
    ) &&
    // for extra safety, check to make sure we don't have an uploadTimestamp that's
    // incorrectly in the future
    attachment.uploadTimestamp < Date.now() + 12 * HOUR
  );
}
