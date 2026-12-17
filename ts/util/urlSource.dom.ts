// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { UrlSource } from 'mediabunny';

import { createLogger } from '../logging/log.std.ts';
import { toLogFormat } from '../types/errors.std.ts';

const log = createLogger('urlSource');

export function createUrlSource(url: string): UrlSource {
  return new UrlSource(url, {
    getRetryDelay: () => null,
    handleUnhandledError: error => {
      log.warn('Unhandled UrlSource error:', toLogFormat(error));
    },
    fetchFn: (...args) => {
      const req = new Request(...args);
      if (req.url !== url) {
        throw new Error(`Unexpected media fetch of ${req.url}`);
      }
      return fetch(req);
    },
  });
}
