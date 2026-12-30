// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type SharedItemType = {
  fileName: string;
  contentType: string;
  size: number;
};

export type SharePickerItemsType = {
  requestId: string;
  items: ReadonlyArray<SharedItemType>;
};

export const SHARE_ATTACHMENT_SCHEME = 'share-attachment';
