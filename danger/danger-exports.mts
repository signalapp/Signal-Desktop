// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type * as Danger from 'danger';

/** @public */
export const danger: typeof Danger.danger =
  // @ts-expect-error Danger global
  globalThis.danger;

/** @public */
export const warn: typeof Danger.warn =
  // @ts-expect-error Danger global
  globalThis.warn;

/** @public */
export const fail: typeof Danger.fail =
  // @ts-expect-error Danger global
  globalThis.fail;

/** @public */
export const message: typeof Danger.message =
  // @ts-expect-error Danger global
  globalThis.message;

/** @public */
export const markdown: typeof Danger.markdown =
  // @ts-expect-error Danger global
  globalThis.markdown;
