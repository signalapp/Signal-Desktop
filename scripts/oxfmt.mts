// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { format, type OxfmtConfig } from 'oxfmt';
import config from '../oxfmt.config.mts';

// Only meaningful to the CLI; generated files use the top-level options
const options: OxfmtConfig = { ...config };
delete options.ignorePatterns;
delete options.overrides;

/**
 * Formats `sourceText` the same way `pnpm run format` would format a file at
 * `filePath` (the extension picks the parser).
 */
export async function formatWithOxfmt(
  filePath: string,
  sourceText: string
): Promise<string> {
  const { code, errors } = await format(filePath, sourceText, options);
  if (errors.length > 0) {
    throw new Error(
      `oxfmt failed to format ${filePath}: ${errors
        .map(error => error.message)
        .join('\n')}`
    );
  }
  return code;
}
