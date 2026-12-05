// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export function lazy<T>(fn: () => T): () => T {
  let cached: T;
  return () => {
    cached ??= fn();
    return cached;
  };
}
