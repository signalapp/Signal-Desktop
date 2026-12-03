// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  AttachmentPutResponseSchema,
  type AttachmentPutResponseType,
} from '../types/attachment_channel.std.ts';
import { toBase64 } from '../Bytes.std.ts';
import { toReadableStream } from './readableStream.std.ts';
import { parseUnknown } from './schemas.std.ts';
import type { AttachmentDisposition } from './getLocalAttachmentUrl.std.ts';

type OptionsType = Readonly<{
  disposition?: AttachmentDisposition;
  body: AsyncIterable<Uint8Array<ArrayBuffer>> | Uint8Array<ArrayBuffer>;
  size?: number;
  needIncrementalMac?: boolean;
  keys?: Uint8Array<ArrayBuffer>;
}>;

export async function writeAttachment({
  disposition,
  body,
  size,
  needIncrementalMac,
  keys,
}: OptionsType): Promise<AttachmentPutResponseType> {
  const url = new URL('attachment://v2/');

  if (size != null) {
    url.searchParams.set('size', String(size));
  }
  if (needIncrementalMac) {
    url.searchParams.set('needIncrementalMac', '1');
  }
  if (keys != null) {
    url.searchParams.set('keys', toBase64(keys));
  }
  if (disposition != null) {
    url.searchParams.set('disposition', disposition);
  }

  const response = await window.fetch(url, {
    method: 'PUT',
    body: body instanceof Uint8Array ? body : toReadableStream(body),
    duplex: 'half',
    // See: https://github.com/microsoft/TypeScript-DOM-lib-generator/issues/1483
  } as RequestInit);

  if (!response.ok) {
    throw new Error(await response.text());
  }

  return parseUnknown(
    AttachmentPutResponseSchema,
    (await response.json()) as unknown
  );
}
