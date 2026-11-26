// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { reallyJsonStringify } from './reallyJsonStringify.std.ts';

/** Joins `args` with spaces: strings as-is, errors as their stack, the rest as JSON. */
export function formatPrintArgs(args: ReadonlyArray<unknown>): string {
  const parts: Array<string> = [];
  for (const arg of args) {
    if (typeof arg === 'string') {
      parts.push(arg);
    } else if (arg instanceof Error) {
      parts.push(arg.stack ?? `${arg.name}: ${arg.message}`);
    } else if (typeof arg === 'bigint') {
      parts.push(`${arg}n`);
    } else {
      parts.push(reallyJsonStringify(arg));
    }
  }
  return parts.join(' ');
}
