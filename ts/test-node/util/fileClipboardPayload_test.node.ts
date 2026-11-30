// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  buildFileUriList,
  buildGnomeCopiedFiles,
  resolveClipboardFilePaths,
} from '../../util/fileClipboardPayload.node.ts';

const dir = join('/', 'signal', 'temp', 'clipboard');
const tmp = resolve('/tmp');
const tmpUri = pathToFileURL(tmp).href;

describe('fileClipboardPayload', () => {
  describe('resolveClipboardFilePaths', () => {
    it('joins plain file names onto the clipboard folder', () => {
      assert.deepEqual(resolveClipboardFilePaths(dir, ['a.pdf', 'b c.md']), [
        join(dir, 'a.pdf'),
        join(dir, 'b c.md'),
      ]);
    });

    it('rejects anything that is not a plain file name', () => {
      for (const name of [
        '',
        '.',
        '..',
        '../evil',
        'sub/x.txt',
        '/etc/passwd',
        '...',
        ' ',
        'x.',
        'a\u0000b',
        'a\nb',
      ]) {
        assert.throws(() => resolveClipboardFilePaths(dir, [name]), /invalid/);
      }
    });

    it('rejects an empty list', () => {
      assert.throws(() => resolveClipboardFilePaths(dir, []), /no files/);
    });
  });

  it('builds a CRLF-separated file URI list with escaping', () => {
    assert.strictEqual(
      buildFileUriList([join(tmp, 'a b.txt'), join(tmp, 'c#.md')]),
      `${tmpUri}/a%20b.txt\r\n${tmpUri}/c%23.md`
    );
  });

  it('builds the GNOME copied-files payload', () => {
    assert.strictEqual(
      buildGnomeCopiedFiles([join(tmp, 'a.txt'), join(tmp, 'b.txt')]),
      `copy\n${tmpUri}/a.txt\n${tmpUri}/b.txt`
    );
  });
});
