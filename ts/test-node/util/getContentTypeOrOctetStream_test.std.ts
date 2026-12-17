// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';

import {
  getContentTypeOrOctetStream,
  isValidContentType,
} from '../../util/getContentTypeOrOctetStream.std.ts';
import { APPLICATION_OCTET_STREAM } from '../../types/MIME.std.ts';

describe('getContentTypeOrOctetStream', () => {
  describe('isValidContentType', () => {
    it('accepts common, structured and vendor types', () => {
      for (const value of [
        'image/jpeg',
        'image/svg+xml',
        'audio/x-m4a',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        `${'a'.repeat(127)}/${'a'.repeat(127)}`,
      ]) {
        assert.isTrue(isValidContentType(value), JSON.stringify(value));
      }
    });

    it('rejects malformed types and unsafe characters', () => {
      for (const value of [
        '',
        'application',
        'application/',
        '/pdf',
        'application/pdf/html',
        'application/.html',
        'application/pdf .html',
        'application/pdf\n.html',
        'application/‮fdp.html',
        'application/pdf\u0000',
        'application/pdfé',
        'image/jpeg; charset=x',
        'text/plain;charset=utf-8',
        'text/plain; charset=utf-8',
        'text/plain ',
        `${'a'.repeat(128)}/pdf`,
        `application/${'a'.repeat(128)}`,
      ]) {
        assert.isFalse(isValidContentType(value), JSON.stringify(value));
      }
    });
  });

  describe('getContentTypeOrOctetStream', () => {
    it('returns valid content types unchanged', () => {
      assert.strictEqual(
        getContentTypeOrOctetStream('image/jpeg'),
        'image/jpeg'
      );
    });

    it('falls back to octet-stream when missing or invalid', () => {
      for (const value of [
        null,
        undefined,
        '',
        'application/pdf .html',
        'text/plain; charset=utf-8',
      ]) {
        assert.strictEqual(
          getContentTypeOrOctetStream(value),
          APPLICATION_OCTET_STREAM,
          JSON.stringify(value)
        );
      }
    });
  });
});
