// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { AvatarCdnUrlValidationConfig } from '@signalapp/libsignal-client/dist/net.js';

const { cdnUrl0, cdnUrl2, cdnUrl3 } = window.SignalContext.config;

function isFullUrl(value: string): boolean {
  return value.startsWith('https://') || value.startsWith('http://');
}

/** Expands a CDN0 avatar path (from REST v1 or older clients) into a full URL */
export function getProfileAvatarUrl(storedAvatar: string): string {
  if (isFullUrl(storedAvatar)) {
    return storedAvatar;
  }
  return `${cdnUrl0}/${storedAvatar}`;
}

/** Avatar objects are named `profiles/<id>` on every CDN */
const PROFILE_AVATAR_URL_PATTERN = /^https?:\/\/[^/]+\/(profiles\/.+)$/;

/**
 * For the deprecated `avatarUrlPath` in storage service and backups: the
 * `profiles/<id>` part of the URL. Other values are kept as they are.
 */
export function getProfileAvatarPath(storedAvatar: string): string {
  const match = PROFILE_AVATAR_URL_PATTERN.exec(storedAvatar);
  return match?.[1] ?? storedAvatar;
}

/**
 * Reads the avatar from a storage service or backup account record. Older
 * clients only update `avatarUrlPath`, so it wins unless the URL ends with it.
 */
export function getProfileAvatarUrlFromRecord(
  avatarUrl: string | null,
  avatarUrlPath: string | null
): string | null {
  if (avatarUrlPath == null || avatarUrlPath === '') {
    return null;
  }
  if (
    avatarUrl != null &&
    (avatarUrl === avatarUrlPath || avatarUrl.endsWith(`/${avatarUrlPath}`))
  ) {
    return avatarUrl;
  }
  return getProfileAvatarUrl(avatarUrlPath);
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
