// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import { hasDangerousAttachment } from '../../util/hasDangerousAttachment.std.ts';
import { fakeAttachment } from '../../test-helpers/fakeAttachment.std.ts';
import { APPLICATION_OCTET_STREAM } from '../../types/MIME.std.ts';

const exe = fakeAttachment({
  contentType: APPLICATION_OCTET_STREAM,
  fileName: 'setup.exe',
});
const pdf = fakeAttachment({
  contentType: APPLICATION_OCTET_STREAM,
  fileName: 'report.pdf',
});

describe('hasDangerousAttachment', () => {
  it('flags an .exe', () => {
    assert.isTrue(hasDangerousAttachment([exe]));
  });

  it('allows a .pdf', () => {
    assert.isFalse(hasDangerousAttachment([pdf]));
  });

  it('flags a set containing one dangerous file', () => {
    assert.isTrue(hasDangerousAttachment([pdf, exe]));
  });
});
