// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import * as Bytes from '../Bytes.std.ts';
import type { ConversationAttributesType } from '../model-types.std.ts';
import { SignalDesktop } from '../protobuf/index.std.ts';

/** The local fields a v2 profile fetch writes, plus the avatar CDN config */
export type ProfileEtagState = SignalDesktop.ProfileEtagState.Params;

export namespace ProfileEtagState {
  export function fromAttributes(
    attributes: ConversationAttributesType,
    avatarCdnUrlPrefixes: ReadonlyArray<string>
  ): ProfileEtagState {
    const badges = attributes.badges ?? [];
    return {
      profileName: attributes.profileName ?? null,
      profileFamilyName: attributes.profileFamilyName ?? null,
      about: attributes.about ?? null,
      aboutEmoji: attributes.aboutEmoji ?? null,
      sharingPhoneNumber: attributes.sharingPhoneNumber ?? null,
      remoteAvatarUrl: attributes.remoteAvatarUrl ?? null,
      sealedSender: attributes.sealedSender ?? null,
      badgeIds: badges.map(badge => badge.id),
      avatarCdnUrlPrefixes: [...avatarCdnUrlPrefixes],
    };
  }

  export function encode(state: ProfileEtagState): Uint8Array<ArrayBuffer> {
    return SignalDesktop.ProfileEtagState.encode(state);
  }

  /** Local edits (storage service names, sealed sender resets) need a full fetch to correct them */
  export function isEtagUsable(
    stored: Readonly<{
      profileKeyVersion: string;
      stateHash: Uint8Array<ArrayBuffer>;
    }>,
    profileKeyVersion: string,
    stateHash: Uint8Array<ArrayBuffer>
  ): boolean {
    return (
      stored.profileKeyVersion === profileKeyVersion &&
      Bytes.areEqual(stored.stateHash, stateHash)
    );
  }
}
