// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { DialogType } from '../types/Dialogs.std.ts';
import type {
  UpdateDialogOptionsType,
  ShowUpdateDialogActionType,
} from '../state/ducks/updates.dom.ts';

type UpdatesActions = {
  showUpdateDialog: (
    x: DialogType,
    options: UpdateDialogOptionsType
  ) => ShowUpdateDialogActionType;
};

export function initializeUpdateListener(updatesActions: UpdatesActions): void {
  window.IPC.updater.onShowUpdateDialog((dialogType, options) => {
    updatesActions.showUpdateDialog(dialogType, options);
  });
}
