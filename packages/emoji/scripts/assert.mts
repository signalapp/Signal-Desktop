// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new TypeError(message);
  }
}
