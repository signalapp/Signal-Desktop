// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { clearTimeoutIfNecessary } from './clearTimeoutIfNecessary.std.ts';

export type WaitForOnlineOptionsType = Readonly<{
  server: Readonly<{
    isOnline: () => boolean | undefined;
    onOnline: (listener: () => void) => () => void;
  }>;
  timeout?: number;
}>;

export function waitForOnline({
  server,
  timeout,
}: WaitForOnlineOptionsType): Promise<void> {
  return new Promise((resolve, reject) => {
    if (server.isOnline()) {
      resolve();
      return;
    }

    let timeoutId: undefined | ReturnType<typeof setTimeout>;

    const listener = () => {
      cleanup();
      resolve();
    };

    const cleanup = () => {
      unsubscribe();
      clearTimeoutIfNecessary(timeoutId);
    };

    const unsubscribe = server.onOnline(listener);

    if (timeout !== undefined) {
      timeoutId = setTimeout(() => {
        cleanup();
        reject(new Error('waitForOnline: did not come online in time'));
      }, timeout);
    }
  });
}
