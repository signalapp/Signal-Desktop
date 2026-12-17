// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { count, truncateAndSize } from './grapheme.std.ts';
import { isBodyTooLong, trimBody } from './longAttachment.std.ts';

export function truncateString(
  target: string,
  {
    byteLimit,
    graphemeLimit,
  }: { byteLimit?: number; graphemeLimit?: number } = {}
): string {
  if (
    (byteLimit !== undefined && byteLimit <= 0) ||
    (graphemeLimit !== undefined && graphemeLimit <= 0)
  ) {
    return '';
  }

  let result = target;

  if (byteLimit !== undefined && isBodyTooLong(result, byteLimit)) {
    result = trimBody(result, byteLimit);
  }

  if (graphemeLimit !== undefined && count(result) > graphemeLimit) {
    [result] = truncateAndSize(result, graphemeLimit);
  }

  return result;
}
