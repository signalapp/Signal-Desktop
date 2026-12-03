// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import z from 'zod';

import * as Bytes from '../Bytes.std.ts';

const base64 = z.string().transform(x => Bytes.fromBase64(x));

export const AttachmentPutResponseSchema = z.object({
  keys: base64,
  path: z.string(),
  chunkSize: z
    .number()
    .optional()
    .transform(x => x),
  digest: base64,
  incrementalMac: base64.optional().transform(x => x),
  iv: base64,
  plaintextHash: z.string(),
  ciphertextSize: z.number(),
});

export type AttachmentPutResponseType = z.infer<
  typeof AttachmentPutResponseSchema
>;
