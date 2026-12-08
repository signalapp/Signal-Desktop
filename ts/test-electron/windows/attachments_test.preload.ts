// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import path from 'node:path';
import fs from 'node:fs';
import fse from 'fs-extra';
import * as Attachments from '../../windows/main/attachments.preload.ts';
import {
  getAbsoluteAttachmentPath,
  getAbsoluteTempPath,
} from '../../util/migrations.preload.ts';
import { createDeleter } from '../../../app/attachments.node.ts';
import * as Bytes from '../../Bytes.std.ts';
import { createName, getRelativePath } from '../../util/attachmentPath.node.ts';

const PREFIX_LENGTH = 2;
const NUM_SEPARATORS = 1;
const NAME_LENGTH = 64;
const PATH_LENGTH = PREFIX_LENGTH + NUM_SEPARATORS + NAME_LENGTH;

describe('Attachments', () => {
  let tempRootDirectory: string;

  before(() => {
    tempRootDirectory = fs.mkdtempSync(
      path.join(window.SignalContext.config.tempPath, 'Signal')
    );
  });

  after(async () => {
    await fse.remove(tempRootDirectory);
  });

  describe('copyAttachment', () => {
    let filesToRemove: Array<string>;

    const getFakeAttachment = async () => {
      const relative = `fake-attachments-${Date.now()}-${Math.random()}`;
      const result = getAbsoluteAttachmentPath(relative);
      await fse.ensureFile(result);
      await fse.writeFile(result, 'hello world');
      filesToRemove.push(result);
      return relative;
    };

    // These tests use the `userData` path. In `electron-mocha`, these are temporary
    //   directories; no need to be concerned about messing with the "real" directory.
    before(() => {
      filesToRemove = [];
    });

    after(async () => {
      await Promise.all(filesToRemove.map(toRemove => fse.remove(toRemove)));
      filesToRemove = [];
    });

    it('returns a function that rejects if the source path is not in the user config directory', async () => {
      await assert.isRejected(
        window.IPC.copyAttachment({
          path: '../123',
          from: 'draft',
          to: 'attachment',
        }),
        "'sourcePath' must be relative to the user config directory"
      );
    });

    it('returns a function that copies the source path into the attachments directory and returns its path', async () => {
      const attachmentPath = await getFakeAttachment();

      const newPath = await window.IPC.copyAttachment({
        path: attachmentPath,
        from: 'attachment',
        to: 'temporary',
      });

      assert.notEqual(attachmentPath, newPath);
      assert.strictEqual(
        await fs.promises.readFile(getAbsoluteTempPath(newPath), 'utf8'),
        'hello world'
      );
    });
  });

  describe('createAbsolutePathGetter', () => {
    const isWindows = process.platform === 'win32';

    it('combines root and relative path', () => {
      const root = isWindows ? 'C:\\temp' : '/tmp';
      const relative = 'ab/abcdef';
      const pathGetter = Attachments.createAbsolutePathGetter(root);
      const absolutePath = pathGetter(relative);

      assert.strictEqual(
        absolutePath,
        isWindows ? 'C:\\temp\\ab\\abcdef' : '/tmp/ab/abcdef'
      );
    });

    it('throws if relative path goes higher than root', () => {
      const root = isWindows ? 'C:\\temp' : 'tmp';
      const relative = '../../ab/abcdef';
      const pathGetter = Attachments.createAbsolutePathGetter(root);

      try {
        pathGetter(relative);
      } catch (error) {
        assert.strictEqual(error.message, 'Invalid relative path');
        return;
      }

      throw new Error('Expected an error');
    });
  });

  describe('getUnusedFilename', () => {
    it('replaces leading dots when saving into baseDir', () => {
      const baseDir = fs.mkdtempSync(path.join(tempRootDirectory, 'unused'));
      fs.writeFileSync(path.join(baseDir, '_dog.jpg'), '');

      assert.strictEqual(
        Attachments.getUnusedFilename({ filename: '.dog.jpg', baseDir }),
        '_dog-1.jpg'
      );
    });

    it('keeps leading dots without baseDir', () => {
      assert.strictEqual(
        Attachments.getUnusedFilename({ filename: '.gitignore' }),
        '.gitignore'
      );
    });
  });

  describe('createName', () => {
    it('should return random file name with correct length', () => {
      assert.lengthOf(createName(), NAME_LENGTH);
    });

    it('can include a suffix', () => {
      const result = createName('.txt');
      assert.lengthOf(result, NAME_LENGTH + '.txt'.length);
      assert(result.endsWith('.txt'));
    });
  });

  describe('getRelativePath', () => {
    it('should return correct path', () => {
      const name =
        '608ce3bc536edbf7637a6aeb6040bdfec49349140c0dd43e97c7ce263b15ff7e';
      assert.lengthOf(getRelativePath(name), PATH_LENGTH);
    });
  });

  describe('createDeleter', () => {
    it('should delete file from disk', async () => {
      const tempDirectory = path.join(
        tempRootDirectory,
        'Attachments_createDeleter'
      );

      const relativePath = getRelativePath(createName());
      const fullPath = path.join(tempDirectory, relativePath);
      const input = Bytes.fromString('test string');

      await fse.ensureFile(fullPath);
      await fse.writeFile(fullPath, input);
      await createDeleter(tempDirectory)(relativePath);

      const existsFile = await fse.pathExists(fullPath);
      assert.isFalse(existsFile);
    });

    it('throws if relative path goes higher than root', async () => {
      const tempDirectory = path.join(
        tempRootDirectory,
        'Attachments_createDeleter'
      );

      const relativePath = '../../parent';

      try {
        await createDeleter(tempDirectory)(relativePath);
      } catch (error) {
        assert.strictEqual(error.message, 'Invalid relative path');
        return;
      }

      throw new Error('Expected an error');
    });
  });
});
