// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { AfterPackContext } from 'electron-builder';
import { afterPack as fuseElectron } from './fuse-electron.mts';
import { afterPack as copyPacks } from './copy-language-packs.mts';
import { afterPack as copyShareExtension } from './copy-share-extension.mts';
import { afterPack as pruneMacOSRelease } from './prune-macos-release.mts';
import { afterPack as ensureLinuxFilePermissions } from './ensure-linux-file-permissions.mts';

export async function afterPack(context: AfterPackContext): Promise<void> {
  await pruneMacOSRelease(context);
  await fuseElectron(context);
  await copyPacks(context);
  await copyShareExtension(context);
  await ensureLinuxFilePermissions(context);
}
