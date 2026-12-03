// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export function toReadableStream(
  iterable: AsyncIterable<Uint8Array<ArrayBuffer>>
): ReadableStream<Uint8Array<ArrayBuffer>> {
  const iterator = iterable[Symbol.asyncIterator]();
  let isRunning = false;
  let isCanceled = false;

  return new ReadableStream({
    pull: async controller => {
      try {
        isRunning = true;
        const { value, done } = await iterator.next();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        if (!isCanceled) {
          controller.error(error);
        }
      }
    },
    cancel: async reason => {
      try {
        // Kick off the iterator to let it handle the exceptions
        if (!isRunning) {
          await iterator.next();
        }
      } catch {
        // Ignore
      }
      isCanceled = true;
      try {
        await iterator.throw?.(new Error(reason ?? 'Canceled'));
      } catch {
        // Ignore errors
      }
    },
  });
}
