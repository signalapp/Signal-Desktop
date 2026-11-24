// Copyright 2017 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// oxlint-disable signal-desktop/enforce-file-suffix
import { contextBridge } from 'electron';

import { createLogger } from '../../logging/log.std.ts';

// oxlint-disable signal-desktop/enforce-file-suffix
import '../context.sandbox.ts';
// oxlint-disable signal-desktop/enforce-file-suffix
import '../clipboard.sandbox.ts';

// Connect websocket early
import '../../textsecure/preconnect.preload.ts';

// oxlint-disable signal-desktop/enforce-file-suffix
import './phase0-sandbox.sandbox.ts';
import './phase1-ipc.preload.ts';
// oxlint-disable signal-desktop/enforce-file-suffix
import '../preload.sandbox.ts';
import './phase2-dependencies.preload.ts';
import './phase3-post-signal.preload.ts';
import './phase4-test.preload.ts';

import type {
  CdsLookupOptionsType,
  GetIceServersResultType,
} from '../../textsecure/WebAPI.preload.ts';
import {
  cdsLookup,
  deleteFromSVR2,
  getSocketStatus,
  restoreFromSVR2,
  storeWithSVR2,
} from '../../textsecure/WebAPI.preload.ts';
import type { FeatureFlagType } from '../../window.d.ts';
import type { StorageAccessType } from '../../types/Storage.d.ts';
import { calling } from '../../services/calling.preload.ts';
import { Environment, getEnvironment } from '../../environment.std.ts';
import { isProduction } from '../../util/version.std.ts';
import { benchmarkConversationOpen } from '../../CI/benchmarkConversationOpen.preload.ts';
import { itemStorage } from '../../textsecure/Storage.dom.ts';
import { getSelectedConversationId } from '../../state/selectors/nav.std.ts';
import * as Bytes from '../../Bytes.std.ts';
import { maybeUpdateRegistrationLock } from '../../util/registrationLock.preload.ts';

const log = createLogger('start');

window.addEventListener('contextmenu', e => {
  const node = e.target as Element | null;

  const isEditable = Boolean(
    node?.closest('textarea, input, [contenteditable="plaintext-only"]')
  );
  const isLink = Boolean(node?.closest('a'));
  const isImage = Boolean(node?.closest('#lightbox img'));
  const hasSelection = Boolean(window.getSelection()?.toString());

  if (!isEditable && !hasSelection && !isLink && !isImage) {
    e.preventDefault();
  }
});

if (window.SignalContext.config.proxyUrl) {
  log.info('Using provided proxy url');
}

if (
  !isProduction(window.SignalContext.getVersion()) ||
  window.SignalContext.config.devTools
) {
  const testKey = 'p10bLPYMs6SjewuhrdWUK2hoqR0Jc/+56GuA/+VBZRg=';

  const SignalDebug = {
    async setupRegistrationLock() {
      await maybeUpdateRegistrationLock(true);
    },
    async disableRegistrationLock() {
      await maybeUpdateRegistrationLock(false);
    },
    restoreFromSVR2: async (pin: string, expectedKey = testKey) => {
      const result = await restoreFromSVR2({ pin });

      if (result.success) {
        const inBase64 = Bytes.toBase64(result.data);
        const match = inBase64 === expectedKey;
        return { ...result, match };
      }

      return result;
    },
    deleteFromSVR2: async () => {
      return deleteFromSVR2();
    },
    storeWithSVR2: async (pin: string, key = testKey) => {
      return storeWithSVR2({
        pin,
        data: Bytes.fromBase64(key),
      });
    },
    cdsLookup: (options: CdsLookupOptionsType) => cdsLookup(options),
    getSelectedConversation: () => {
      const conversationId = getSelectedConversationId(
        window.reduxStore.getState()
      );
      return window.ConversationController.get(conversationId)?.attributes;
    },
    archiveSessionsForCurrentConversation: async () => {
      const conversationId = getSelectedConversationId(
        window.reduxStore.getState()
      );
      await window.ConversationController.archiveSessionsForConversation(
        conversationId
      );
    },
    getConversations: () =>
      window.ConversationController.getAll().map(
        conversation => conversation.attributes
      ),
    getConversation: (id: string) => window.ConversationController.get(id),
    getMessageById: (id: string) => window.MessageCache.getById(id)?.attributes,
    getMessageBySentAt: async (timestamp: number) => {
      const message = await window.MessageCache.findBySentAt(
        timestamp,
        () => true
      );
      return message?.attributes;
    },
    getReduxState: () => window.reduxStore.getState(),
    getSfuUrl: () => calling.sfuUrl,
    getIceServerOverride: () => calling._iceServerOverride,
    getSocketStatus: () => getSocketStatus(),
    getStorageItem: (name: keyof StorageAccessType) => itemStorage.get(name),
    putStorageItem: <K extends keyof StorageAccessType>(
      name: K,
      value: StorageAccessType[K]
    ) => itemStorage.put(name, value),
    setFlag: (name: keyof FeatureFlagType, value: boolean) => {
      if (!Object.hasOwn(window.Flags, name)) {
        return;
      }
      window.Flags[name] = value;
    },
    setSfuUrl: async (url: string) => {
      await itemStorage.put('sfuUrl', url);
    },
    setGroupSvcMode: async (scalabilityMode: string) => {
      await itemStorage.put('groupSvcMode', scalabilityMode);
    },
    setGroupSvcModeForScreenshare: async (scalabilityMode: string) => {
      await itemStorage.put('groupSvcModeForScreenshare', scalabilityMode);
    },
    setIceServerOverride: (
      override: GetIceServersResultType | string | undefined
    ) => {
      if (typeof override === 'string') {
        if (!/(turn|turns|stun):.*/.test(override)) {
          log.warn(
            'Override url should be prefixed with `turn:`, `turns:`, or `stun:` else override may not work'
          );
        }
      }

      calling._iceServerOverride = override;
    },
    ...(window.SignalContext.config.ciMode === 'benchmark'
      ? {
          benchmarkConversationOpen,
        }
      : {}),
  };

  if (getEnvironment() !== Environment.Test) {
    contextBridge.exposeInMainWorld('SignalDebug', SignalDebug);
  }
}

// See ts/logging/log.ts
if (
  getEnvironment() !== Environment.PackagedApp &&
  getEnvironment() !== Environment.Test
) {
  const debug = (...args: Array<string>) => {
    localStorage.setItem('debug', args.join(','));
  };
  contextBridge.exposeInMainWorld('debug', debug);
}

if (window.SignalContext.config.ciMode === 'full') {
  contextBridge.exposeInMainWorld('SignalCI', window.SignalCI);
}

if (getEnvironment() !== Environment.Test) {
  contextBridge.exposeInMainWorld('showDebugLog', window.IPC.showDebugLog);
  contextBridge.exposeInMainWorld('startApp', window.startApp);
}
