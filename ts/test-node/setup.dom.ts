// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { use as chaiUse } from 'chai';
import chaiAsPromised from 'chai-as-promised';
import { noop } from 'lodash';

import type { IPCType } from '../window.d.ts';
import type { SignalContextType } from '../windows/context.sandbox.ts';
import { setEnvironment, Environment } from '../environment.std.ts';
import { HourCyclePreference } from '../types/I18N.std.ts';
import packageJson from '../../package.json' with { type: 'json' };

chaiUse(chaiAsPromised);

setEnvironment(Environment.Test, true);

// To replicate logic we have on the client side
globalThis.window = {
  Date,
  performance,
  SignalContext: {
    i18n: (key: string) => `i18n(${key})`,
    getPath: () => '/tmp',
    getVersion: () => packageJson.version,
    config: {
      serverUrl: 'https://127.0.0.1:9',
      storageUrl: 'https://127.0.0.1:9',
      updatesUrl: 'https://127.0.0.1:9',
      resourcesUrl: 'https://127.0.0.1:9',
      version: packageJson.version,
    },
    getResolvedMessagesLocale: () => 'en',
    getResolvedMessagesLocaleDirection: () => 'ltr',
    getHourCyclePreference: () => HourCyclePreference.UnknownPreference,
    getPreferredSystemLocales: () => ['en'],
    getLocaleOverride: () => null,
  } as unknown as SignalContextType,
  IPC: {
    sqlChannels: {},
    donations: {
      onValidationComplete: noop,
      onPaypalApproved: noop,
      onPaypalCanceled: noop,
    },
  } as unknown as IPCType,
} as unknown as typeof window;
