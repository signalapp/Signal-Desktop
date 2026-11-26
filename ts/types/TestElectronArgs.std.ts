// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type TestElectronArgs = Readonly<{
  grep: string | null;
  worker: number;
  workerCount: number;
}>;
