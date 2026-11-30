// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { join } from 'node:path';

import {
  buildFileUriList,
  buildGnomeCopiedFiles,
  resolveClipboardFilePaths,
} from '../../util/fileClipboardPayload.node.ts';

const dir = join('/', 'signal', 'temp', 'clipboard');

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
      buildFileUriList(['/tmp/a b.txt', '/tmp/c#.md']),
      'file:///tmp/a%20b.txt\r\nfile:///tmp/c%23.md'
    );
  });

  it('builds the GNOME copied-files payload', () => {
    assert.strictEqual(
      buildGnomeCopiedFiles(['/tmp/a.txt', '/tmp/b.txt']),
      'copy\nfile:///tmp/a.txt\nfile:///tmp/b.txt'
    );
  });
});
