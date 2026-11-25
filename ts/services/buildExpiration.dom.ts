// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  hasBuildExpired,
  getBuildExpirationTimestamp,
} from '../util/buildExpiration.std.ts';
import { LongTimeout } from '../util/timeout.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { itemStorage } from '../textsecure/Storage.dom.ts';

const log = createLogger('buildExpiration');

export type ExpiredListener = () => void;
export type Unsubscribe = () => void;

export class BuildExpirationService {
  readonly #expiredListeners = new Set<ExpiredListener>();

  constructor() {
    // Let API users subscribe to `expired` event before firing it.
    queueMicrotask(() => this.#startTimer());
  }

  hasBuildExpired(): boolean {
    const autoDownloadUpdate = itemStorage.get('auto-download-update', true);

    return hasBuildExpired({
      buildExpirationTimestamp: this.#getBuildExpirationTimestamp(),
      autoDownloadUpdate,
      now: Date.now(),
      logger: log,
    });
  }

  onExpired(listener: ExpiredListener): Unsubscribe {
    this.#expiredListeners.add(listener);
    return () => {
      this.#expiredListeners.delete(listener);
    };
  }

  // Private

  #emitExpired(): void {
    for (const listener of this.#expiredListeners) {
      listener();
    }
  }

  #getBuildExpirationTimestamp(): number {
    const autoDownloadUpdate = itemStorage.get('auto-download-update', true);

    return getBuildExpirationTimestamp({
      version: window.getVersion(),
      packagedBuildExpiration: window.getBuildExpiration(),
      remoteBuildExpiration: itemStorage.get('remoteBuildExpiration'),
      autoDownloadUpdate,
      logger: log,
    });
  }

  #startTimer(): void {
    const timestamp = this.#getBuildExpirationTimestamp();
    const now = Date.now();
    if (timestamp <= now) {
      if (this.hasBuildExpired()) {
        log.warn('expired');
        this.#emitExpired();
      }
      return;
    }

    const delayMs = timestamp - now;
    log.info(`expires in ${delayMs}ms`);

    new LongTimeout(() => {
      if (this.hasBuildExpired()) {
        log.warn('expired');
        this.#emitExpired();
      } else {
        this.#startTimer();
      }
    }, delayMs);
  }
}
