// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { enforceFileSuffix } from './enforceFileSuffix.mts';
import { RuleTester } from '@typescript-eslint/rule-tester';

const ruleTester = new RuleTester();

const ALLOWED_REFERENCES = [
  {
    fileSuffix: 'std',
    requiredLine: '',
    depSuffixes: ['std'],
  },
  {
    fileSuffix: 'dom',
    requiredLine: 'window.addEventListener();',
    depSuffixes: ['std', 'dom'],
  },
  {
    fileSuffix: 'node',
    requiredLine: 'require("node:fs");',
    depSuffixes: ['std', 'node'],
  },
  {
    fileSuffix: 'preload',
    requiredLine: 'import { readFile } from "node:fs";window.SignalContext;',
    depSuffixes: ['std', 'node', 'preload'],
  },
  {
    fileSuffix: 'sandbox',
    requiredLine: 'import { ipcRenderer } from "electron";',
    depSuffixes: ['std', 'dom', 'sandbox'],
  },
  {
    fileSuffix: 'main',
    requiredLine: 'import { autoUpdater } from "electron";',
    depSuffixes: ['std', 'node', 'main'],
  },
];

const DISALLOWED_REFERENCES = [
  {
    fileSuffix: 'std',
    depSuffixes: ['dom', 'node', 'preload', 'sandbox', 'main'],
  },
  { fileSuffix: 'dom', depSuffixes: ['node', 'preload', 'sandbox', 'main'] },
  { fileSuffix: 'node', depSuffixes: ['preload', 'sandbox', 'main'] },
  { fileSuffix: 'preload', depSuffixes: ['main', 'sandbox'] },
  { fileSuffix: 'sandbox', depSuffixes: ['preload', 'main', 'node'] },
  { fileSuffix: 'main', depSuffixes: ['dom', 'preload', 'sandbox'] },
];

ruleTester.run('file-suffix', enforceFileSuffix, {
  valid: [
    ...ALLOWED_REFERENCES.map(({ fileSuffix, requiredLine, depSuffixes }) => {
      return depSuffixes.map(depSuffix => {
        return {
          name: `importing ${depSuffix} from ${fileSuffix}`,
          filename: `a.${fileSuffix}.ts`,
          code: `
            import { x } from './b.${depSuffix}.ts';
            ${requiredLine}
          `,
          languageOptions: {
            globals: {
              window: 'writable',
              require: 'readable',
            },
          },
        } as const;
      });
    }).flat(),
    {
      name: 'type import should have no effect',
      filename: 'a.std.ts',
      code: `import type { ReadonlyDeep } from './b.dom.ts'`,
    },
    {
      name: 'std test file',
      filename: 'a.std.test.ts',
      code: `import { test } from 'vitest'; import { x } from './a.std.ts';`,
    },
    {
      name: 'std bench file',
      filename: 'a.std.bench.ts',
      code: `import { test } from 'vitest'; import { x } from './a.std.ts';`,
    },
    {
      name: 'dom test file',
      filename: 'a.dom.test.tsx',
      code: `import { page } from 'vitest/browser'; import { x } from './a.dom.tsx';`,
    },
    {
      name: 'dom visual test file',
      filename: 'a.dom.visual.test.tsx',
      code: `import { render } from 'vitest-browser-react';`,
    },
    {
      name: 'node mts file',
      filename: 'a.node.mts',
      code: `import type { BrowserCommand } from 'vitest/node'; import { x } from 'vitest/node';`,
    },
    {
      name: 'std export of source package in std file',
      filename: 'a.std.ts',
      code: `import { AxoTokens } from '@signalapp/axo/AxoTokens';`,
    },
    {
      name: 'dom export of source package in dom file',
      filename: 'a.dom.tsx',
      code: `import { AxoDialog } from '@signalapp/axo/AxoDialog';`,
    },
    {
      name: 'type import of dom export of source package in std file',
      filename: 'a.std.ts',
      code: `import type { AxoEnv } from '@signalapp/axo/AxoProvider';`,
    },
  ],
  invalid: [
    ...DISALLOWED_REFERENCES.map(({ fileSuffix, depSuffixes }) => {
      return depSuffixes.map(depSuffix => {
        return {
          name: `importing ${depSuffix} from ${fileSuffix}`,
          filename: `a.${fileSuffix}.ts`,
          code: `import { x } from './b.${depSuffix}.ts'`,
          errors: [
            {
              messageId: 'wrongFileSuffix',
              data: { fileSuffix, expectedSuffix: depSuffix },
            },
          ],
        } as const;
      });
    }).flat(),

    ...['dom', 'node', 'preload', 'main', 'sandbox'].map(fileSuffix => {
      return {
        name: `no ${fileSuffix} imports`,
        filename: `a.${fileSuffix}.ts`,
        code: '',
        errors: [
          {
            messageId: 'wrongFileSuffix',
            data: { fileSuffix, expectedSuffix: 'std' },
          },
        ],
      } as const;
    }),

    {
      name: 'test file without a suffix',
      filename: 'a.test.ts',
      code: '',
      errors: [
        {
          messageId: 'wrongFileSuffix',
          data: { fileSuffix: 'test', expectedSuffix: 'std' },
        },
      ],
    },
    {
      name: 'vitest/browser in std test file',
      filename: 'a.std.test.ts',
      code: `import { page } from 'vitest/browser';`,
      errors: [
        {
          messageId: 'wrongFileSuffix',
          data: { fileSuffix: 'std', expectedSuffix: 'dom' },
        },
      ],
    },

    {
      name: 'dom export of source package in std file',
      filename: 'a.std.ts',
      code: `import { AxoDialog } from '@signalapp/axo/AxoDialog';`,
      errors: [
        {
          messageId: 'wrongFileSuffix',
          data: { fileSuffix: 'std', expectedSuffix: 'dom' },
        },
      ],
    },
    {
      name: 'missing export of source package',
      filename: 'a.std.ts',
      code: `import { x } from '@signalapp/axo/dialogs/AxoDialog.dom.tsx';`,
      errors: [
        {
          messageId: 'unknownSourcePackageExport',
          data: {
            source: '@signalapp/axo/dialogs/AxoDialog.dom.tsx',
            moduleName: '@signalapp/axo',
          },
        },
      ],
    },

    // Invalid imports
    {
      name: 'preload in main',
      filename: 'a.main.ts',
      code: `
        import { autoUpdater } from 'electron';
        import './b.preload.ts';
      `,
      errors: [
        {
          messageId: 'invalidImportForSuffix',
          data: { expectedSuffix: 'main' },
        },
      ],
    },
    {
      name: 'main in preload',
      filename: 'a.preload.ts',
      code: `
        import { ipcRenderer } from 'electron';
        import './b.main.ts';
      `,
      errors: [
        {
          messageId: 'wrongFileSuffix',
          data: { fileSuffix: 'preload', expectedSuffix: 'main' },
        },
        {
          messageId: 'invalidImportForSuffix',
          data: { expectedSuffix: 'main' },
        },
      ],
    },
  ],
});
