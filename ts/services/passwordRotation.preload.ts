// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createLogger } from '../logging/log.std.ts';
import * as Errors from '../types/errors.std.ts';
import { WEEK, DAY, HOUR } from '../util/durations/index.std.ts';
import * as Registration from '../util/registration.dom.ts';
import { isFeaturedEnabledNoRedux } from '../util/isFeatureEnabled.dom.ts';
import { isInternalFeaturesEnabled } from '../util/isInternalFeaturesEnabled.std.ts';
import { CheckScheduler } from '../util/CheckScheduler.dom.ts';
import { isProduction, isBeta } from '../util/version.std.ts';
import { isTestOrMockEnvironment } from '../environment.std.ts';
import { accountManager } from '../textsecure/AccountManager.preload.ts';

const log = createLogger('passwordRotation');

let CHECK_INTERVAL: number;
if (isProduction(window.getVersion())) {
  CHECK_INTERVAL = WEEK;
} else if (isBeta(window.getVersion())) {
  CHECK_INTERVAL = DAY;
} else {
  CHECK_INTERVAL = HOUR;
}

class PasswordRotation {
  readonly #scheduler = new CheckScheduler({
    name: 'PasswordRotationService',
    interval: CHECK_INTERVAL,
    storageKey: 'passwordChangedAt',
    callback: async () => {
      if (!Registration.isDone()) {
        return;
      }

      if (
        !isInternalFeaturesEnabled() &&
        !isFeaturedEnabledNoRedux({
          betaKey: 'desktop.rotateDevicePassword.beta',
          prodKey: 'desktop.rotateDevicePassword.prod',
        })
      ) {
        return;
      }

      await this.#run();
    },
  });

  public start(): void {
    if (isTestOrMockEnvironment()) {
      return;
    }
    this.#scheduler.start();
  }

  public async onRegistrationDone(): Promise<void> {
    if (isTestOrMockEnvironment()) {
      return;
    }
    await this.#scheduler.runAt(Date.now() + CHECK_INTERVAL);
  }

  /** @internal Exported for testing */
  public async _force(): Promise<void> {
    await this.#run();
  }

  async #run(): Promise<void> {
    try {
      await accountManager.rotatePassword();
    } catch (error) {
      log.error('Error rotating password', Errors.toLogFormat(error));
      throw error;
    }
  }
}

export const passwordRotationService = new PasswordRotation();
