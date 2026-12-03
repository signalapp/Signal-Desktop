// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { showConfirmationDialog } from './showConfirmationDialog.dom.tsx';

export function confirmPlaintextFileCopy(fileCount: number): Promise<boolean> {
  const { i18n } = window.SignalContext;
  return new Promise(resolve => {
    showConfirmationDialog({
      title: i18n('icu:CopyAttachmentsConfirmation__title', {
        count: fileCount,
      }),
      description: i18n('icu:CopyAttachmentsConfirmation__description', {
        count: fileCount,
      }),
      okText: i18n('icu:CopyAttachmentsConfirmation__copy'),
      resolve: () => resolve(true),
      reject: () => resolve(false),
    });
  });
}
