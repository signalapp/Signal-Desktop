// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { MainOptions, Results } from 'knip/session';

// Knip's types entry doesn't declare the `main` that dist/index.js exports
declare module 'knip' {
  export function main(options: MainOptions): Promise<Results>;
}
