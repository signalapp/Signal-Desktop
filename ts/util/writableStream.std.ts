// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { Writable } from 'node:stream';

// TODO: remove this after sandboxing
export function toWritableStream(
  writable: Writable
): WritableStream<Uint8Array<ArrayBuffer>> {
  return new WritableStream({
    start: controller => {
      writable.on('error', error => {
        controller.error(error);
      });
    },
    write: async chunk => {
      if (writable.write(chunk)) {
        return;
      }
      const { promise, resolve } = Promise.withResolvers();
      writable.once('drain', resolve);
      await promise;
    },
    close: async () => {
      const { promise, resolve } = Promise.withResolvers();
      writable.end(resolve);
      await promise;
    },
    abort: error => {
      writable.destroy(error || new Error('Aborted'));
    },
  });
}
