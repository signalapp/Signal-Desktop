// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { ESLintUtils, type TSESTree } from '@typescript-eslint/utils';
import { getReferenceType } from './utils/getReferenceType.mts';
import { isStringLiteral } from './utils/astUtils.mts';
import { assert } from './utils/assert.mts';

type Node = TSESTree.Node;
type ImportDeclaration = TSESTree.ImportDeclaration;
type ExportAllDeclaration = TSESTree.ExportAllDeclaration;
type ExportNamedDeclaration = TSESTree.ExportNamedDeclaration;
type ImportClause = TSESTree.ImportClause;
type ExportSpecifier = TSESTree.ExportSpecifier;

type Suffix = 'std' | 'node' | 'dom' | 'preload' | 'sandbox' | 'main';

const ELECTRON_MAIN_MODULES = new Set([
  'app',
  'autoUpdater',
  'BaseWindow',
  'BrowserView',
  'BrowserWindow',
  'ClipboardItem',
  'clipboard',
  'contentTracing',
  'desktopCapturer',
  'dialog',
  'globalShortcut',
  'inAppPurchase',
  'ipcMain',
  'Menu',
  'MenuItem',
  'MessageChannelMain',
  'MessagePortMain',
  'nativeTheme',
  'net',
  'netLog',
  'Notification',
  'powerMonitor',
  'powerSaveBlocker',
  'process',
  'protocol',
  'pushNotifications',
  'safeStorage',
  'screen',
  'session',
  'ShareMenu',
  'shell',
  'systemPreferences',
  'TouchBar',
  'Tray',
  'utilityProcess',
  'webContents',
  'WebContentsView',
  'webFrameMain',
  'View',
]);
const ELECTRON_SANDBOX_MODULES = new Set([
  'contextBridge',
  'ipcRenderer',
  'webFrame',
  'webUtils',
]);
const ELECTRON_SHARED_MODULES = new Set(['crashReporter', 'nativeImage']);

// Packages that use Node.js APIs (file system, etc)
const NODE_PACKAGES = new Set([
  '@electron/asar',
  '@indutny/mac-screen-share',
  '@indutny/range-finder',
  '@indutny/simple-windows-notifications',
  '@signalapp/libsignal-client',
  '@signalapp/mute-state-change',
  '@signalapp/clonefile',
  '@signalapp/ringrtc',
  '@signalapp/sqlcipher',
  '@signalapp/windows-ucv',
  'config',
  'dashdash',
  'fs-extra',
  'fs-xattr',
  'got',
  'growing-file',
  'http-proxy-agent',
  'https-proxy-agent',
  'node-fetch',
  'read-last-lines',
  'socks-proxy-agent',
  'split2',
  'write-file-atomic',

  // Dev dependencies
  '@electron/fuses',
  '@electron/notarize',
  '@electron/symbolicate-mac',
  '@indutny/parallel-prettier',
  '@indutny/rezip-electron',
  '@napi-rs/canvas',
  '@signalapp/mock-server',
  '@tailwindcss/cli',
  '@tailwindcss/postcss',
  'better-blockmap',
  'chokidar-cli',
  'cross-env',
  'electron-builder',
  'electron-mocha',
  'endanger',
  'enhanced-resolve',
  'enquirer',
  'http-server',
  'json-to-ast',
  'log-symbols',
  'nano-spawn',
  'node-gyp',
  'node-gyp-build',
  'npm-run-all',
  'p-limit',
  'pixelmatch',
  'playwright',
  'postcss-loader',
  'prettier',
  'prettier-plugin-tailwindcss',
  'resolve-url-loader',
  'rolldown',
  'sass',
  'sass-loader',
  'style-loader',
  'stylelint',
  'stylelint-config-css-modules',
  'stylelint-config-recommended-scss',
  'stylelint-use-logical-spec',
  'svgo',
  'synckit',
  'tailwindcss',
  'tinyglobby',
  'tsdown',
  'tsx',
  'typescript',
  '@vitest/browser-playwright',
  'wait-on',
  'webpack',
  'webpack-cli',
  'webpack-dev-server',
]);

// A subset of NODE_PACKAGES and `node:*` that are allowed to import in preload.
// Do not extend this list. If you need to use node package - create an IPC
// wrapper of it in .main.ts
const PRELOAD_PACKAGES = new Set([
  '@indutny/mac-screen-share',
  '@signalapp/libsignal-client',
  '@signalapp/mute-state-change',
  '@signalapp/clonefile',
  '@signalapp/ringrtc',
  'fs-extra',
  'fs-xattr',
  'http-proxy-agent',
  'https-proxy-agent',
  'node-fetch',
  'socks-proxy-agent',
  'tinyglobby',

  'node:crypto',
  'node:fs',
  'node:fs/promises',
  'node:path',
  'node:stream',
  'node:stream/promises',
  'node:zlib',
]);

// Packages that use DOM APIs
const DOM_PACKAGES = new Set([
  '@popperjs/core',
  '@react-aria/focus',
  '@react-aria/interactions',
  '@react-aria/utils',
  '@react-spring/web',
  '@tanstack/react-virtual',
  'blob-util',
  'blueimp-load-image',
  'dom-accessibility-api',
  'fabric',
  'mediabunny',
  'radix-ui',
  'react-aria',
  'react-aria-components',
  'react-blurhash',
  'react-popper',
  'react-virtualized',
  // Note that: react-dom/server is categorized separately
  'react-dom',

  // Dev dependencies
  '@storybook/addon-a11y',
  '@storybook/addon-actions',
  '@storybook/addon-controls',
  '@storybook/addon-interactions',
  '@storybook/addon-jest',
  '@storybook/addon-measure',
  '@storybook/addon-toolbars',
  '@storybook/addon-viewport',
  '@storybook/addon-webpack5-compiler-swc',
  '@storybook/react',
  '@storybook/react-webpack5',
  '@storybook/test',
  '@storybook/test-runner',
  '@storybook/types',
  'storybook',
  'vitest-browser-react',
]);

// Packages that can run in both browser/node
const STD_PACKAGES = new Set([
  '@babel/core',
  '@babel/plugin-transform-runtime',
  '@babel/plugin-transform-typescript',
  '@babel/preset-react',
  '@babel/preset-typescript',
  '@formatjs/fast-memoize',
  '@formatjs/icu-messageformat-parser',
  '@formatjs/intl',
  '@formatjs/intl-localematcher',
  '@indutny/dicer',
  '@indutny/sneequals',
  '@internationalized/date',
  '@react-types/shared',
  '@signalapp/emoji',
  '@signalapp/types',
  '@signalapp/minimask',
  '@signalapp/parchment-cjs',
  '@signalapp/quill-cjs',
  '@signalapp/lame',
  '@typescript-eslint/eslint-plugin',
  '@typescript-eslint/parser',
  '@vitest/pretty-format',
  'axe-core',
  'babel-core',
  'babel-loader',
  'babel-plugin-lodash',
  'binary-search',
  'blurhash',
  'buffer',
  'card-validator',
  'casual',
  'chai',
  'chai-as-promised',
  'changedpi',
  'cirbuf',
  'classnames',
  'country-codes-list',
  'credit-card-type',
  'css-loader',
  'csv-parse',
  'danger',
  'debug',
  'direction',
  'emoji-regex-xs',
  'eslint',
  'eslint-plugin-better-tailwindcss',
  'filesize',
  'firstline',
  'form-data',
  'micromatch',
  'motion',
  'motion/react',
  'fuse.js',
  'google-libphonenumber',
  'heic-convert',
  'humanize-duration',
  'js-yaml',
  'jsqr',
  'linkify-it',
  'lodash',
  'lru-cache',
  'memoizee',
  'mocha',
  'moment',
  'mp4box',
  'nop',
  'normalize-path',
  'p-map',
  'p-queue',
  'p-timeout',
  'parsecurrency',
  'pathe',
  'pino',
  'pngjs',
  'qrcode-generator',
  'react',
  'react-intl',
  'react-redux',
  'redux',
  'redux-logger',
  'redux-promise-middleware',
  'redux-thunk',
  'reselect',
  'semver',
  'sinon',
  'tinykeys',
  'type-fest',
  'unicode-number',
  'url',
  'uuid',
  'vitest',
  'zod',
]);

// Workspace packages whose `exports` point at suffixed source files. Imports
// of these use the suffix of the file that the export points at.
// ex: `@signalapp/axo/AxoDialog` -> `./src/dialogs/AxoDialog.dom.tsx`
const SOURCE_PACKAGE_DIRS = new Map<string, string>([
  ['@signalapp/axo', 'packages/axo'],
]);

const SOURCE_PACKAGE_EXPORTS = new Map<string, string>();
for (const [pkgName, pkgDir] of SOURCE_PACKAGE_DIRS) {
  const pkgJsonPath = join(
    import.meta.dirname,
    '../..',
    pkgDir,
    'package.json'
  );
  const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8')) as {
    exports: Record<string, string>;
  };
  for (const [subpath, target] of Object.entries(pkgJson.exports)) {
    SOURCE_PACKAGE_EXPORTS.set(posix.join(pkgName, subpath), target);
  }
}

// Optional segments allowed between the suffix and the extension
// ex: `Foo.dom.stories.tsx`, `Foo.dom.test.tsx`, `foo.std.bench.ts`
const SUFFIX_MODIFIERS = '(?:\\.stories|\\.test|\\.visual\\.test|\\.bench)?';
const LOCAL_DEP_REGEXP = new RegExp(
  `\\.([^.\\/]+)${SUFFIX_MODIFIERS}\\.m?tsx?$`
);
const FILENAME_REGEXP = new RegExp(
  `\\.([^.\\/]+)${SUFFIX_MODIFIERS}\\.(?:ts|tsx|mts|js|mjs)$`
);

export const enforceFileSuffix = ESLintUtils.RuleCreator.withoutDocs({
  name: 'enforce-file-suffix',
  meta: {
    type: 'problem',
    messages: {
      missingFileSuffix: 'Missing file suffix in {{source}} import',
      unknownSourcePackageExport:
        '"{{source}}" is not in the exports of {{moduleName}}/package.json',
      unrecognizedFileSuffix:
        'Unrecognized file suffix in {{source}}, expected: node/sandbox/preload/main/std, found: {{depSuffix}}',
      commonJsImportOfElectronNoAllowed:
        'CJS import of electron is not allowed',
      uncategorizedElectronApi:
        'Uncategorized electron API: "{{name}}". ' +
        'Please update .oxlint/rules/file-suffix.js and add it to ' +
        'ELECTRON_MAIN_MODULES/ELECTRON_SANDBOX_MODULES/' +
        'ELECTRON_SHARED_MODULES',
      unsupportedNamespaceImportForElectron:
        'Unsupported namespace import specifier for electron',
      unsupportedImportSpecifierForElectron:
        'Unsupported import specifier for electron',
      uncategorizedDependency:
        'Uncategorized dependency "{{moduleName}}". ' +
        'Please update .oxlint/rules/file-suffix.js and add it to either ' +
        'of NODE_PACKAGES/DOM_PACKAGES/STD_PACKAGES',
      disallowedPreloadDependency:
        'Dependency "{{moduleName}}" cannot be imported from preload files.',
      missingFileSuffixMustBeOneOf:
        'Missing file suffix. Has to be one of: node/preload/main/std',
      wrongFileSuffix:
        'Invalid suffix {{fileSuffix}}, expected: {{expectedSuffix}}',
      invalidImportForSuffix:
        'Invalid import/reference for suffix: {{expectedSuffix}}',
      invalidRequireCount: 'Invalid require() argument count',
    },
    schema: [],
    defaultOptions: [],
  },
  create(context) {
    const { filename, sourceCode } = context;

    let fileSuffix: string;

    const nodeUses: Array<Node> = [];
    const domUses: Array<Node> = [];
    const preloadUses: Array<Node> = [];
    const sandboxUses: Array<Node> = [];
    const mainUses: Array<Node> = [];

    const invalidUsesBySuffix: Record<Suffix, Array<Array<Node>>> = {
      std: [nodeUses, domUses, sandboxUses, mainUses],
      node: [domUses, sandboxUses, mainUses],
      dom: [nodeUses, sandboxUses, mainUses],
      preload: [mainUses, sandboxUses],
      sandbox: [mainUses, nodeUses, preloadUses],
      main: [domUses, preloadUses, sandboxUses],
    };

    function trackLocalDep(node: Node, source: string) {
      if (!/\.m?tsx?/.test(source)) {
        return;
      }

      const match = source.match(LOCAL_DEP_REGEXP);
      if (match == null) {
        context.report({
          node,
          messageId: 'missingFileSuffix',
          data: { source },
        });
        return;
      }

      const [, depSuffix] = match;
      if (depSuffix === 'node') {
        nodeUses.push(node);
      } else if (depSuffix === 'dom') {
        domUses.push(node);
      } else if (depSuffix === 'preload') {
        preloadUses.push(node);
      } else if (depSuffix === 'sandbox') {
        sandboxUses.push(node);
      } else if (depSuffix === 'main') {
        mainUses.push(node);
      } else if (depSuffix === 'std') {
        // Ignore
      } else {
        context.report({
          node,
          messageId: 'unrecognizedFileSuffix',
          data: { source, depSuffix },
        });
      }
    }

    function processUse(
      node: Node,
      source: string,
      specifiers: Array<ImportClause | ExportSpecifier> | null
    ) {
      if (source.startsWith('.')) {
        trackLocalDep(node, source);
        return;
      }

      // Node APIs
      if (source.startsWith('node:')) {
        if (fileSuffix === 'preload' && !PRELOAD_PACKAGES.has(source)) {
          context.report({
            node,
            messageId: 'disallowedPreloadDependency',
            data: { moduleName: source },
          });
        }
        nodeUses.push(node);
        return;
      }

      // Electron
      if (source === 'electron' && specifiers == null) {
        context.report({
          node,
          messageId: 'commonJsImportOfElectronNoAllowed',
        });
        return;
      } else if (source === 'electron') {
        for (const s of specifiers ?? []) {
          // We implicitly skip:
          // they are used in scripts
          if (s.type === 'ImportSpecifier') {
            if (s.importKind === 'type') {
              continue;
            }
            let importName: string;
            if (s.imported.type === 'Identifier') {
              importName = s.imported.name;
            } else {
              importName = s.imported.value;
            }

            if (ELECTRON_MAIN_MODULES.has(importName)) {
              mainUses.push(s);
            } else if (ELECTRON_SANDBOX_MODULES.has(importName)) {
              sandboxUses.push(s);
            } else if (ELECTRON_SHARED_MODULES.has(importName)) {
              // no-op
            } else {
              context.report({
                node: s,
                messageId: 'uncategorizedElectronApi',
                data: { name: importName },
              });
            }
          } else if (s.type === 'ImportNamespaceSpecifier') {
            // import * as electron from 'electron';
            context.report({
              node: s,
              messageId: 'unsupportedNamespaceImportForElectron',
            });
            nodeUses.push(s);
          } else if (s.type === 'ImportDefaultSpecifier') {
            // import ELECTRON_CLI from 'electron';
            nodeUses.push(s);
          } else {
            context.report({
              node: s,
              messageId: 'unsupportedImportSpecifierForElectron',
            });
          }
        }
        return;
      }

      const match = source.match(/^([^@/]+|@[^/]+\/[^/]+)/);
      if (match == null) {
        return;
      }

      const [, moduleName] = match;
      assert(moduleName, 'Missing moduleName');
      if (SOURCE_PACKAGE_DIRS.has(moduleName)) {
        const target = SOURCE_PACKAGE_EXPORTS.get(source);
        if (target == null) {
          context.report({
            node,
            messageId: 'unknownSourcePackageExport',
            data: { source, moduleName },
          });
          return;
        }
        trackLocalDep(node, target);
        return;
      }
      if (NODE_PACKAGES.has(moduleName)) {
        if (fileSuffix === 'preload' && !PRELOAD_PACKAGES.has(moduleName)) {
          context.report({
            node,
            messageId: 'disallowedPreloadDependency',
            data: { moduleName },
          });
        }
        nodeUses.push(node);
      } else if (source === 'react-dom/server') {
        // no-op
      } else if (source === 'vitest/node' || source === 'vitest/config') {
        nodeUses.push(node);
      } else if (
        DOM_PACKAGES.has(moduleName) ||
        source === 'react-dom/client' ||
        source === 'vitest/browser'
      ) {
        domUses.push(node);
      } else if (!STD_PACKAGES.has(moduleName)) {
        context.report({
          node,
          messageId: 'uncategorizedDependency',
          data: { moduleName },
        });
      }
    }

    function processESMReference(
      node: ImportDeclaration | ExportAllDeclaration | ExportNamedDeclaration
    ) {
      let specifiers: Array<ImportClause | ExportSpecifier> | null;
      if (node.type === 'ImportDeclaration') {
        if (node.importKind === 'type') {
          return;
        }

        if (node.specifiers.length > 0) {
          const allTypes = node.specifiers.every(specifier => {
            return (
              specifier.type === 'ImportSpecifier' &&
              specifier.importKind === 'type'
            );
          });

          if (allTypes) {
            return;
          }
        }

        specifiers = node.specifiers;
      } else if (node.type === 'ExportNamedDeclaration') {
        specifiers = node.specifiers;
      } else {
        specifiers = null;
      }

      if (!node.source) {
        return;
      }
      if (node.source.type !== 'Literal') {
        return;
      }
      const source = node.source.value;
      processUse(node, source, specifiers);
    }

    return {
      Program: node => {
        if (/\.d\.m?ts$/.test(filename)) {
          // Skip types
          return;
        }

        const match = filename.match(FILENAME_REGEXP);
        if (match == null) {
          context.report({
            node,
            messageId: 'missingFileSuffixMustBeOneOf',
          });
          return;
        }

        const matchedSuffix = match[1];
        assert(matchedSuffix, 'Missing matchedSuffix');
        fileSuffix = matchedSuffix;
      },
      'Program:exit': node => {
        if (fileSuffix == null) {
          return;
        }

        let expectedSuffix: Suffix;
        if (mainUses.length > 0) {
          expectedSuffix = 'main';
        } else if (preloadUses.length > 0) {
          expectedSuffix = 'preload';
        } else if (nodeUses.length > 0) {
          if (domUses.length > 0 || sandboxUses.length > 0) {
            expectedSuffix = 'preload';
          } else {
            expectedSuffix = 'node';
          }
        } else if (sandboxUses.length > 0) {
          expectedSuffix = 'sandbox';
        } else if (domUses.length > 0) {
          expectedSuffix = 'dom';
        } else {
          expectedSuffix = 'std';
        }

        // All .tsx files should normally be .dom.tsx, but could also be
        // .std.tsx.
        if (
          expectedSuffix === 'std' &&
          filename.endsWith('.tsx') &&
          fileSuffix !== 'std'
        ) {
          expectedSuffix = 'dom';
        }

        if (fileSuffix !== expectedSuffix) {
          context.report({
            node,
            messageId: 'wrongFileSuffix',
            data: { fileSuffix, expectedSuffix },
          });
        }

        const invalid = invalidUsesBySuffix[expectedSuffix].flat();
        for (const use of invalid) {
          context.report({
            node: use,
            messageId: 'invalidImportForSuffix',
            data: { expectedSuffix },
          });
        }
      },
      ImportDeclaration(node) {
        processESMReference(node);
      },
      ExportAllDeclaration(node) {
        processESMReference(node);
      },
      ExportNamedDeclaration(node) {
        processESMReference(node);
      },
      CallExpression(node) {
        if (
          node.callee.type !== 'Identifier' ||
          node.callee.name !== 'require'
        ) {
          return;
        }

        const refType = getReferenceType(sourceCode, node.callee);
        if (refType !== 'global') {
          return;
        }

        const { arguments: args } = node;
        if (args.length !== 1) {
          context.report({
            node,
            messageId: 'invalidRequireCount',
          });
          return;
        }
        const [arg] = args;
        assert(arg, 'Missing arg');

        let source: string;
        if (isStringLiteral(arg)) {
          source = arg.value;
        } else if (
          arg.type === 'TSAsExpression' &&
          isStringLiteral(arg.expression)
        ) {
          source = arg.expression.value;
        } else {
          // Ignore other expressions
          return;
        }

        processUse(node, source, null);
      },
      Identifier(node) {
        if (node.name !== 'window' && node.name !== 'document') {
          return;
        }
        const refType = getReferenceType(sourceCode, node);
        if (refType == null) {
          // Not part of expression
          return;
        }
        if (refType !== 'global') {
          return;
        }
        domUses.push(node);
      },
    };
  },
});
