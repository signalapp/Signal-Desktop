// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { realpath } from 'node:fs/promises';
import spawn from 'nano-spawn';
import type { MacConfiguration } from 'electron-builder';

// Types not exported by electron-builder
type CustomMacSign = Extract<
  MacConfiguration['sign'],
  (...args: Array<never>) => unknown
>;
type CustomMacSignOptions = Parameters<CustomMacSign>[0];

export async function sign(configuration: CustomMacSignOptions): Promise<void> {
  if (process.env.SKIP_SIGNING_SCRIPT === '1') {
    console.log('SKIP_SIGNING_SCRIPT=1, skipping custom macOS signing script');
    return;
  }

  const scriptPath = process.env.SIGN_MACOS_SCRIPT;
  if (!scriptPath) {
    throw new Error(
      'path to macos sign script must be provided in environment variable SIGN_MACOS_SCRIPT'
    );
  }

  const target = await realpath(configuration.app);

  // The script will update the file in-place
  await spawn('bash', [scriptPath, target], {
    stdio: ['ignore', 'inherit', 'inherit'],
    env: {
      ELECTRON_BUILDER_PLATFORM: configuration.platform,
    },
  });
}
