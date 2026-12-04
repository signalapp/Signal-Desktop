// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export function assert(condition: unknown, message: string): asserts condition {
  if (condition == null || condition === false) {
    throw new TypeError(message);
  }
}
