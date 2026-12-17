// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from '../logging/log.std.ts';
import {
  APPLICATION_OCTET_STREAM,
  stringToMIMEType,
} from '../types/MIME.std.ts';
import type { MIMEType } from '../types/MIME.std.ts';

const log = createLogger('getContentTypeOrOctetStream');

// RFC 6838 restricted-name for both type and subtype. Parameters (e.g.
// `; charset=utf-8`) are intentionally not allowed: attachment content types are
// bare `type/subtype` and other clients compare them as exact strings.
const CONTENT_TYPE_REGEXP =
  /^[A-Za-z\d][A-Za-z\d!#$&^_.+-]{0,126}\/[A-Za-z\d][A-Za-z\d!#$&^_.+-]{0,126}$/;

/** Whether the value is `type/subtype` made of RFC 6838 name characters */
export function isValidContentType(value: string): boolean {
  return CONTENT_TYPE_REGEXP.test(value);
}

/** Returns `application/octet-stream` for missing or invalid content types */
export function getContentTypeOrOctetStream(
  contentType: string | null | undefined
): MIMEType {
  if (!contentType) {
    return APPLICATION_OCTET_STREAM;
  }

  if (!isValidContentType(contentType)) {
    log.warn(`Invalid content type, length=${contentType.length}`);
    return APPLICATION_OCTET_STREAM;
  }

  return stringToMIMEType(contentType);
}
