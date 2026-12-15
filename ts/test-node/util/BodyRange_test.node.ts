// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import assert from 'node:assert';

import { BodyRange } from '../../types/BodyRange.std.ts';
import type { AciString } from '../../types/ServiceId.std.ts';
import { filterAndClean } from '../../util/BodyRange.node.ts';

describe('util/BodyRange', () => {
  describe('filterAndClean', () => {
    it('drops mentions of anything other than an ACI', () => {
      const bold = { start: 2, length: 5, style: BodyRange.Style.BOLD };

      assert.deepStrictEqual(
        filterAndClean([
          { start: 0, length: 1, mentionAci: '+12025550123' as AciString },
          { start: 0, length: 1, mentionAci: 'not-an-aci' as AciString },
          bold,
        ]),
        [bold]
      );
    });
  });
});
