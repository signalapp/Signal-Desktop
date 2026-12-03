// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

// When updating this make sure to update `observedCapabilities` type in
// ts/types/Storage.d.ts
export type CapabilitiesType = {
  attachmentBackfill: boolean;
  replyPrivately: boolean;
  usernameChangeSyncMessage: boolean;
  adminRemoveAndDelete: boolean;
};
export type CapabilitiesUploadType = Required<{
  attachmentBackfill: boolean;
  replyPrivately: true;
  spqr: true;
  usernameChangeSyncMessage: true;
  adminRemoveAndDelete: true;
  optionalPhoneNumber: boolean;
  storage: boolean;
}>;
