// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { format } from '@vitest/pretty-format';
import { globSync } from 'tinyglobby';

import { assert, use as chaiUse, config as chaiConfig } from 'chai';
import chaiAsPromised from 'chai-as-promised';
import { reporters, type MochaOptions } from 'mocha';

import { initializeMessageCounter } from '../../util/incrementMessageCounter.dom.ts';
import { initializeRedux } from '../../state/initializeRedux.preload.ts';
import * as Stickers from '../../types/Stickers.preload.ts';
import { ThemeType } from '../../types/Util.std.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { MessageCache } from '../../services/MessageCache.preload.ts';
import { updateRemoteConfig } from '../../test-helpers/RemoteConfigStub.std.ts';

chaiUse(chaiAsPromised);

// Show actual objects instead of abbreviated errors
chaiConfig.truncateThreshold = 0;

function patchDeepEqual(method: 'deepEqual' | 'deepStrictEqual'): void {
  const originalFn = assert[method];
  assert[method] = (...args) => {
    try {
      return originalFn(...args);
    } catch (error) {
      reporters.base.useColors = false;
      (reporters.base as unknown as { maxDiffSize: number }).maxDiffSize = 0;
      error.message = reporters.base.generateDiff(
        format(error.actual),
        format(error.expected)
      );
      throw error;
    }
  };
}

patchDeepEqual('deepEqual');
patchDeepEqual('deepStrictEqual');

window.assert = assert;

// This is a hack to let us run TypeScript tests in the renderer process. See the
//   code in `test/test.js`.

const setup: MochaOptions = {};
const testArgs = window.IPC.CI?.getArgs();
const worker = testArgs?.worker ?? 0;
const workerCount = testArgs?.workerCount ?? 1;
if (testArgs?.grep != null) {
  setup.grep = testArgs.grep;
}

window.testUtilities = {
  setup,
  timeout: process.env.TEST_ELECTRON_TIMEOUT
    ? parseInt(process.env.TEST_ELECTRON_TIMEOUT, 10)
    : undefined,

  onTestEvent(event: unknown) {
    return window.IPC.CI?.testEvent(event);
  },

  debug(info) {
    return window.IPC.CI?.debug(info);
  },

  async initialize() {
    // Since background.preload.ts is not loaded in tests, we need to do some minimal
    // setup
    MessageCache.install();
    await updateRemoteConfig([]);
    await initializeMessageCounter();
    await Stickers.load();

    initializeRedux({
      badgesState: { byId: {} },
      callLinks: [],
      callHistory: [],
      callHistoryUnreadCountsByConversationId: {},
      account: {
        defaultBubbleColor: null,
      },
      customChatColors: [],
      chatFolders: [],
      emojis: {
        recentEmojis: [],
      },
      gifs: {
        recentGifs: [],
      },
      linkedDevices: {
        devices: undefined,
        newLinkedDeviceMegaphone: undefined,
        workflow: undefined,
      },
      mainWindowStats: {
        isFullScreen: false,
        isMaximized: false,
      },
      megaphones: {
        visibleMegaphones: [],
      },
      menuOptions: {
        development: false,
        devTools: false,
        includeSetup: false,
        isNightly: false,
        isProduction: false,
        platform: 'test',
      },
      notificationProfiles: [],
      stories: [],
      storyDistributionLists: [],
      donations: {
        currentWorkflow: undefined,
        didResumeWorkflowAtStartup: false,
        lastError: undefined,
        lastReturnToken: undefined,
        receipts: [],
        configCache: undefined,
      },
      stickers: {
        installedPack: null,
        packs: {},
        recentStickers: [],
        favoriteStickers: [],
        blessedPacks: {},
        hiddenPackIds: [],
        stickerManagerTab: 'all',
      },
      theme: ThemeType.dark,
    });

    await itemStorage.fetch({
      DataReader,
      DataWriter,
    });
  },

  prepareTests() {
    // oxlint-disable-next-line no-console
    console.log('Preparing tests...');
    const files = globSync('../../test-electron/**/*_test.*.{ts,tsx}', {
      absolute: true,
      cwd: __dirname,
    });

    for (const [i, file] of files.entries()) {
      if (i % workerCount === worker) {
        try {
          // oxlint-disable-next-line import/no-dynamic-require, global-require
          require(file);
        } catch (error) {
          window.testUtilities.onTestEvent({
            type: 'fail',
            title: ['Failed to load test:', file],
            error: error.stack || String(error),
          });
        }
      }
    }
  },
};
