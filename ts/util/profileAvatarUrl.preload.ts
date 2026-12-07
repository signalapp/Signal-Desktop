// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { AvatarCdnUrlValidationConfig } from '@signalapp/libsignal-client/dist/net.js';

const { cdnUrl0, cdnUrl2, cdnUrl3 } = window.SignalContext.config;

function isFullUrl(value: string): boolean {
  return value.startsWith('https://') || value.startsWith('http://');
}

/**
 * Stored profile avatars are full URLs (from profiles v2) or CDN0 paths (from
 * v1, storage service and backups). Returns the URL.
 */
export function getProfileAvatarUrl(storedAvatar: string): string {
  if (isFullUrl(storedAvatar)) {
    return storedAvatar;
  }
  return `${cdnUrl0}/${storedAvatar}`;
}

/**
 * Storage service and backups still carry CDN0 paths, which other clients
 * expect. Avatars on another CDN are kept as they are.
 */
export function getProfileAvatarPath(storedAvatar: string): string {
  const prefix = `${cdnUrl0}/`;
  if (!storedAvatar.startsWith(prefix)) {
    return storedAvatar;
  }
  return storedAvatar.slice(prefix.length);
}

export function getAvatarCdnUrlPrefixes(): ReadonlyArray<string> {
  return [cdnUrl0, cdnUrl2, cdnUrl3].map(cdnUrl => `${cdnUrl}/`);
}

let avatarCdnUrlValidationConfig: AvatarCdnUrlValidationConfig | null = null;

export function getAvatarCdnUrlValidationConfig(): AvatarCdnUrlValidationConfig {
  avatarCdnUrlValidationConfig ??= AvatarCdnUrlValidationConfig.fromUrlPrefixes(
    [...getAvatarCdnUrlPrefixes()]
  );
  return avatarCdnUrlValidationConfig;
}
