// Copyright 2017 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ServiceIdString } from '../types/ServiceId.std.ts';
import type {
  KeyChangeOptions,
  SignalProtocolStore,
} from '../SignalProtocolStore.preload.ts';

export function init(signalProtocolStore: SignalProtocolStore): void {
  signalProtocolStore.onKeyChange(
    async (
      serviceId: ServiceIdString,
      reason: string,
      { storedKeyChanged }: KeyChangeOptions
    ): Promise<void> => {
      const conversation =
        await window.ConversationController.getOrCreateAndWait(
          serviceId,
          'private'
        );
      void conversation.addKeyChange(reason, undefined, {
        resetSenderKey: storedKeyChanged,
      });
    }
  );
}
