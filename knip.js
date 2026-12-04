// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check

import { defineConfig } from 'knip/config';

// Reads the mode from Knip's arguments so scripts/lintKnip.mts can run both
// modes in one process
export default defineConfig(args => {
  const productionOnly = args.production === true || args.strict === true;

  return {
    tags: ['-@knipignore', ...(productionOnly ? ['-@testexport'] : [])],
    treatConfigHintsAsErrors: true,
    ignoreExportsUsedInFile: productionOnly
      ? true
      : {
          type: true,
          interface: true,
          enum: true,
          member: true,
        },
    exclude: ['types'],
    ignoreIssues: {
      'packages/axo/src/**/*.{ts,tsx}': ['namespaceMembers'],
    },
    workspaces: {
      '.': {
        entry: [
          // Main
          'app/config.main.ts!',
          // Preload
          'ts/windows/about/preload.sandbox.ts!',
          'ts/windows/calldiagnostic/preload.sandbox.ts!',
          'ts/windows/debuglog/preload.sandbox.ts!',
          'ts/windows/loading/preload.sandbox.ts!',
          'ts/windows/pdf/preload.sandbox.ts!',
          'ts/windows/permissions/preload.sandbox.ts!',
          'ts/windows/screenShare/preload.sandbox.ts!',
          'ts/windows/sticker-creator/preload.sandbox.ts!',
          // DOM
          'ts/windows/about/app.dom.tsx!',
          'ts/windows/calldiagnostic/app.dom.tsx!',
          'ts/windows/debuglog/app.dom.tsx!',
          'ts/windows/loading/start.dom.ts!',
          'ts/windows/pdf/app.dom.tsx!',
          'ts/windows/permissions/app.dom.tsx!',
          'ts/windows/screenShare/app.dom.tsx!',
          // Compiled by `build:styles:sass`, manifest.scss is already an
          // entry outside production mode through vitest.config.mts
          ...(productionOnly ? ['stylesheets/manifest.scss!'] : []),
          'stylesheets/manifest_bridge.scss!',
          // Others
          'codemods/**/*.mts',
          'scripts/**/*.mts',
          '.github/scripts/**/*.mts',
          '!.github/scripts/min-os-version/**/*.mts',
        ],
        project: [
          // Production
          'ts/**/*.{ts,tsx}!',
          '!ts/**/*.stories.{ts,tsx}!',
          '!ts/storybook/**/*.{ts,tsx}!',
          '!ts/test-electron/**/*.{ts,tsx}!',
          '!ts/test-helpers/**/*.{ts,tsx}!',
          '!ts/test-mock/**/*.{ts,tsx}!',
          '!ts/test-node/**/*.{ts,tsx}!',
          '!ts/util/lint/**/*.{ts,tsx}!',
          'app/**/*.{ts,tsx}!',
          // Knip follows imports in stylesheets because `sass` is a dependency
          'stylesheets/**/*.{css,sass,scss}!',

          // Development
          'ts/**/*.d.ts',
          'ts/util/lint/**/*.{ts,tsx}',
          'test/**/*.mjs',
          'scripts/**/*.mts',
          '.github/scripts/**/*.mts',
          'codemods/**/*.mts',

          // exclude workspaces
          '!danger/**/*.mts',
          '!.github/scripts/min-os-version/**/*.mts',
        ],
        ignoreDependencies: [
          'buffer', // same name as builtin
          'url', // same name as builtin
          'danger', // turn into real workspace
          '@types/audioworklet', // only referenced via triple-slash include
          'buildkite-test-collector', // loaded by MOCHA_OPTIONS in ci.yml
          'mocha-multi-reporters', // loaded by MOCHA_OPTIONS in ci.yml
          'emoji-regex-xs', // used by build/intl-linter
        ],
        ignoreFiles: ['ts/components/Profiler.dom.tsx'],
        ignoreBinaries: productionOnly ? ['electron'] : [],
        storybook: {
          entry: [
            '.storybook/main.ts',
            '.storybook/preview.tsx',
            '.storybook/test-runner.ts',
            'ts/**/*.stories.{ts,tsx}',
          ],
        },
        mocha: {
          entry: [
            '.mocharc.json',
            'ts/test-electron/**/*.{ts,tsx}',
            'ts/test-helpers/**/*.{ts,tsx}',
            'ts/test-mock/**/*.{ts,tsx}',
            'ts/test-node/**/*.{ts,tsx}',
          ],
        },
        oxlint: {
          entry: ['.oxlintrc.json', '.oxlint/plugin.mts'],
          project: ['.oxlint/rules/**/*.mts'],
        },
      },
      danger: {
        danger: {
          // Default entry lacks .mts
          entry: ['dangerfile.mts'],
        },
        project: ['**/*.mts'],
      },
      '.github/scripts/min-os-version': {
        entry: ['.pnpmfile.mjs'],
        project: ['*.{mjs,mts}'],
      },
      'packages/axo': {
        project: [
          'src/**/*.{ts,tsx}!',
          '!src/**/*.stories.{ts,tsx}!',
          '!src/_test-helpers/**/*.{ts,tsx}!',
        ],
        ignoreFiles: productionOnly ? ['src/**/*.dom.tsx'] : [],
      },
      'packages/emoji': {
        project: ['src/**/*.ts!', 'scripts/**/*.mts'],
      },
      'packages/mute-state-change': {
        ignoreDependencies: ['node-addon-api'],
      },
      'packages/clonefile': {
        ignoreDependencies: ['node-addon-api'],
      },
      'packages/windows-ucv': {
        ignoreDependencies: ['node-addon-api'],
      },
      'packages/mock-server': {
        entry: [
          'src/index.ts!',
          'certs/generate-trust-root.js',
          'certs/generate-zk-params.js',
          'scripts/**/*.mts',
        ],
        ignoreFiles: ['src/**/*.ts', 'test/**/*.ts'],
        ignoreDependencies: ['.*'],
      },
      'sticker-creator': {
        project: [
          'src/**/*.{ts,tsx}!',
          'src/util/protos.js!',
          '!src/**/*.test.{ts,tsx}!',
          'src/**/*.{sass,scss}!',
        ],
      },
    },
  };
});
