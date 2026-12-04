// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { defineConfig } from 'oxfmt';

export default defineConfig({
  printWidth: 80,
  singleQuote: true,
  arrowParens: 'avoid',
  trailingComma: 'es5',
  // package.json key order is left to pnpm
  sortPackageJson: false,
  sortTailwindcss: {
    stylesheet: './stylesheets/tailwind-config.css',
    functions: ['tw'],
    attributes: [],
  },

  overrides: [
    {
      // Kept on their original style (Prettier's defaults) to avoid churn
      files: ['packages/mock-server/**', 'packages/windows-ucv/**'],
      options: {
        arrowParens: 'always',
        trailingComma: 'all',
      },
    },
  ],

  // Files ignored by .gitignore (in any directory) are already skipped. These
  // are checked-in files that must not be reformatted.
  ignorePatterns: [
    'pnpm-lock.yaml',

    // Generated
    'build/country-display-names.json',
    'build/locale-display-names.json',
    'packages/lame/wrapper.mjs',
    'sticker-creator/src/util/protos.*',
    'packages/axo/src/_internal/AxoSymbolDefs.generated.std.ts',
    'ts/util/lint/exceptions.json',

    // Written by other tools
    'build/icons/mac/AppIcon.icon/icon.json',
    'packages/emoji/data/emoji-datasource.json',

    // Assets and test data
    '/fixtures/',
    '/images/',
    'sticker-creator/src/assets/',
  ],
});
