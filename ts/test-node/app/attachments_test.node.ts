// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eraseTempPath } from '../../../app/attachments.node.ts';

describe('eraseTempPath', () => {
  let profile: string;
  let temp: string;

  beforeEach(async () => {
    profile = await mkdtemp(join(tmpdir(), 'signal-attachments-'));
    temp = join(profile, 'temp');
  });

  afterEach(async () => {
    await rm(profile, { recursive: true, force: true });
  });

  it('removes nested files and tolerates repeated cleanup', async () => {
    await mkdir(join(temp, 'nested'), { recursive: true });
    await writeFile(join(temp, 'nested', 'attachment'), 'data');

    await eraseTempPath(profile);
    assert.isFalse(existsSync(temp));
    await eraseTempPath(profile);
  });

  it('removes a directory link without deleting its target', async () => {
    const other = join(profile, 'other');
    await mkdir(other);
    await writeFile(join(other, 'keep'), 'data');
    await symlink(other, temp, 'junction');

    await eraseTempPath(profile);
    assert.isFalse(existsSync(temp));
    assert.isTrue(existsSync(join(other, 'keep')));
  });
});
