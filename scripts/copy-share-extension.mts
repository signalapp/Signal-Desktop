// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import path from 'node:path';
import fse from 'fs-extra';
import type { AfterPackContext } from 'electron-builder';

export async function afterPack({
  appOutDir,
  packager,
  electronPlatformName,
}: AfterPackContext): Promise<void> {
  if (electronPlatformName !== 'darwin' && electronPlatformName !== 'mas') {
    return;
  }

  const { productFilename } = packager.appInfo;
  const sourceAppex = path.join(
    import.meta.dirname,
    '..',
    'build',
    'share-extension',
    'SignalShareExtension.appex'
  );

  if (!(await fse.pathExists(sourceAppex))) {
    console.warn(
      'copy-share-extension: SignalShareExtension.appex not found; ' +
        'skipping. Run `pnpm run build:share-extension` to build it.'
    );
    return;
  }

  const pluginsDir = path.join(
    appOutDir,
    `${productFilename}.app`,
    'Contents',
    'PlugIns'
  );
  const destinationAppex = path.join(
    pluginsDir,
    'SignalShareExtension.appex'
  );

  await fse.ensureDir(pluginsDir);
  await fse.copy(sourceAppex, destinationAppex);

  console.log('copy-share-extension: copied share extension into', pluginsDir);
}
