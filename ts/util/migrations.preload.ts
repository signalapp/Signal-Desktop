// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Readable } from 'node:stream';
import z from 'zod';
import {
  createAbsolutePathGetter,
  getUnusedFilename,
  saveAttachmentToDisk,
  copyIntoAttachmentsDirectory,
} from '../windows/main/attachments.preload.ts';
import {
  getImageDimensions,
  makeImageThumbnail,
  makeVideoScreenshot,
} from '../types/VisualAttachment.dom.ts';
import {
  processNewAttachment as doProcessNewAttachment,
  processNewSticker as doProcessNewSticker,
  upgradeSchema,
} from '../types/Message2.dom.ts';
import type {
  AttachmentType,
  AddressableAttachmentType,
  LocalAttachmentV2Type,
} from '../types/Attachment.std.ts';
import type { MessageAttachmentType } from '../types/AttachmentDownload.std.ts';
import type { MessageAttributesType } from '../model-types.std.ts';
import * as Bytes from '../Bytes.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';
import {
  ATTACHMENTS_PATH,
  DRAFT_PATH,
  TEMP_PATH,
  DOWNLOADS_PATH,
} from './basePaths.preload.ts';
import { CURRENT_ATTACHMENT_VERSION } from './Attachment.std.ts';
import { DataReader } from '../sql/Client.dom.ts';
import { getExistingAttachmentDataForReuse } from './attachments/deduplicateAttachment.preload.ts';
import { getPlaintextHashForInMemoryAttachment } from '../AttachmentCrypto.node.ts';
import {
  AttachmentDisposition,
  getLocalAttachmentUrl,
} from './getLocalAttachmentUrl.std.ts';
import { writeAttachment } from './writeAttachment.dom.ts';
import { parseUnknown } from './schemas.std.ts';

const logger = createLogger('migrations');

type EncryptedReader = (
  attachment: Partial<AddressableAttachmentType>
) => Promise<Uint8Array<ArrayBuffer>>;

type EncryptedWriter = (
  data: Uint8Array<ArrayBuffer>
) => Promise<LocalAttachmentV2Type>;

function createEncryptedReader(
  disposition: AttachmentDisposition
): EncryptedReader {
  return async (
    attachment: Partial<AddressableAttachmentType>
  ): Promise<Uint8Array<ArrayBuffer>> => {
    // In-memory
    if (attachment.data != null) {
      return attachment.data;
    }

    if (attachment.path == null) {
      throw new Error('Attachment was not downloaded yet');
    }

    let url: URL;
    if (attachment.version !== 2) {
      url = new URL('attachment://v1/');
    } else {
      if (attachment.localKey == null || attachment.size == null) {
        throw new Error('Failed to decrypt v2 attachment');
      }

      url = new URL('attachment://v2/');
      url.searchParams.set('key', attachment.localKey);
      url.searchParams.set('size', String(attachment.size));
    }

    url.pathname = attachment.path;
    url.searchParams.set('disposition', disposition);

    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(await res.text());
    }

    return new Uint8Array(await res.arrayBuffer());
  };
}

function createEncryptedWriterForNew(
  disposition: AttachmentDisposition
): EncryptedWriter {
  return async data => {
    const { keys, path, plaintextHash } = await writeAttachment({
      disposition,
      body: (async function* () {
        yield data;
      })(),
    });

    return {
      version: 2,
      path,
      localKey: Bytes.toBase64(keys),
      plaintextHash,
      size: data.byteLength,
    };
  };
}

const PlaintextResponseSchema = z.object({
  path: z.string(),
});

function createPlaintextWriterForNew(
  disposition:
    | AttachmentDisposition.PlaintextBadges
    | AttachmentDisposition.PlaintextMegaphones
    | AttachmentDisposition.PlaintextTemporary
): (bytes: Uint8Array<ArrayBuffer>) => Promise<string> {
  return async bytes => {
    const url = new URL('attachment://v2/');
    url.searchParams.set('disposition', disposition);
    const res = await fetch(url, {
      method: 'PUT',
      body: bytes,
    });

    if (!res.ok) {
      throw new Error(await res.text());
    }

    const { path } = parseUnknown(
      PlaintextResponseSchema,
      (await res.json()) as unknown
    );
    return path;
  };
}

export const readAttachmentData = createEncryptedReader(
  AttachmentDisposition.Attachment
);
export const getAbsoluteAttachmentPath =
  createAbsolutePathGetter(ATTACHMENTS_PATH);

const createDeleter = (
  disposition: AttachmentDisposition
): ((relativePath: string) => Promise<void>) => {
  return async (relativePath: string): Promise<void> => {
    const url = new URL('attachment://v2/');
    url.pathname = relativePath;
    url.searchParams.set('disposition', disposition);
    const res = await fetch(url, {
      method: 'DELETE',
    });
    if (!res.ok) {
      throw new Error(await res.text());
    }
  };
};

const __DANGEROUS__deleteAttachmentFile = createDeleter(
  AttachmentDisposition.Attachment
);
export const maybeDeleteAttachmentFile = async (
  relativePath: string
): Promise<{ wasDeleted: boolean }> => {
  const isSafeToDelete =
    await DataReader.isAttachmentSafeToDelete(relativePath);

  if (!isSafeToDelete) {
    return { wasDeleted: false };
  }

  await __DANGEROUS__deleteAttachmentFile(relativePath);
  return { wasDeleted: true };
};

export const writeNewAttachmentData = createEncryptedWriterForNew(
  AttachmentDisposition.Attachment
);
export async function doesAttachmentExist(
  relativePath: string
): Promise<boolean> {
  const url = getLocalAttachmentUrl({ path: relativePath });
  const response = await fetch(url, { method: 'HEAD' });
  return response.ok;
}

export const writeNewStickerData = createEncryptedWriterForNew(
  AttachmentDisposition.Sticker
);
export const deleteSticker = createDeleter(AttachmentDisposition.Sticker);
export const readStickerData = createEncryptedReader(
  AttachmentDisposition.Sticker
);

export const writeNewBadgeImageFileData = createPlaintextWriterForNew(
  AttachmentDisposition.PlaintextBadges
);

export const writeNewMegaphoneImageFileData = createPlaintextWriterForNew(
  AttachmentDisposition.PlaintextMegaphones
);

export const getAbsoluteTempPath = createAbsolutePathGetter(TEMP_PATH);
const writeNewTempData = createEncryptedWriterForNew(
  AttachmentDisposition.Temporary
);
export const writeNewPlaintextTempData = createPlaintextWriterForNew(
  AttachmentDisposition.PlaintextTemporary
);
export const deleteTempFile = createDeleter(AttachmentDisposition.Temporary);
export const readTempData = createEncryptedReader(
  AttachmentDisposition.Temporary
);
export const copyAttachmentIntoTempDirectory = copyIntoAttachmentsDirectory({
  sourceDir: ATTACHMENTS_PATH,
  targetDir: TEMP_PATH,
});

export const getAbsoluteDraftPath = createAbsolutePathGetter(DRAFT_PATH);
export const writeNewDraftData = createEncryptedWriterForNew(
  AttachmentDisposition.Draft
);
export const deleteDraftFile = createDeleter(AttachmentDisposition.Draft);
export const readDraftData = createEncryptedReader(AttachmentDisposition.Draft);
export const copyDraftIntoAttachmentDirectory = copyIntoAttachmentsDirectory({
  sourceDir: DRAFT_PATH,
  targetDir: ATTACHMENTS_PATH,
});

export async function writeNewDraftStream(
  stream: Readable,
  size: number
): Promise<LocalAttachmentV2Type> {
  const encrypted = await writeAttachment({
    disposition: AttachmentDisposition.Draft,
    body: stream,
  });

  return {
    version: CURRENT_ATTACHMENT_VERSION,
    plaintextHash: encrypted.plaintextHash,
    path: encrypted.path,
    size,
    localKey: Bytes.toBase64(encrypted.keys),
  };
}

export const getAbsoluteDownloadsPath =
  createAbsolutePathGetter(DOWNLOADS_PATH);
export const deleteDownloadFile = createDeleter(AttachmentDisposition.Download);

export const readAvatarData = createEncryptedReader(
  AttachmentDisposition.AvatarData
);
export const writeNewAvatarData = createEncryptedWriterForNew(
  AttachmentDisposition.AvatarData
);
export const deleteAvatar = createDeleter(AttachmentDisposition.AvatarData);

export const processNewAttachment = (
  attachment: AttachmentType,
  attachmentType: MessageAttachmentType
): ReturnType<typeof doProcessNewAttachment> =>
  doProcessNewAttachment(attachment, attachmentType, {
    writeNewAttachmentData,
    getImageDimensions,
    makeImageThumbnail,
    makeVideoScreenshot,
    logger,
  });
export const processNewSticker = (
  stickerData: Uint8Array<ArrayBuffer>
): ReturnType<typeof doProcessNewSticker> =>
  doProcessNewSticker(stickerData, false, {
    writeNewStickerData,
    getImageDimensions,
    logger,
  });
export const processNewEphemeralSticker = (
  stickerData: Uint8Array<ArrayBuffer>
): ReturnType<typeof doProcessNewSticker> =>
  doProcessNewSticker(stickerData, true, {
    writeNewStickerData: writeNewTempData,
    getImageDimensions,
    logger,
  });

export const upgradeMessageSchema = (
  message: MessageAttributesType,
  options: { maxVersion?: number } = {}
): Promise<MessageAttributesType> => {
  const { maxVersion } = options;

  return upgradeSchema(message, {
    maybeDeleteAttachmentFile,
    doesAttachmentExist,
    getExistingAttachmentDataForReuse,
    getImageDimensions,
    getPlaintextHashForInMemoryAttachment,
    getRegionCode: () => itemStorage.get('regionCode'),
    makeImageThumbnail,
    makeVideoScreenshot,
    readAttachmentData,
    writeNewAttachmentData,
    writeNewStickerData,
    logger,
    maxVersion,
  });
};

export { getUnusedFilename, saveAttachmentToDisk };
