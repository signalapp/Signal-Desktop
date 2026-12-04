// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { TSESLint } from '@typescript-eslint/utils';
import { enforceArrayBuffer } from './rules/enforceArrayBuffer.mts';
import { enforceClassNameHasStyles } from './rules/enforceClassNameHasStyles.mts';
import { enforceFileSuffix } from './rules/enforceFileSuffix.mts';
import { enforceLicenseComments } from './rules/enforceLicenseComments.mts';
import { enforceStaticClassNames } from './rules/enforceStaticClassNames.mts';
import { enforceTw } from './rules/enforceTw.mts';
import { enforceTypeAliasReadonlyDeep } from './rules/enforceTypeAliasReadonlyDeep.mts';
import { noDisabledTests } from './rules/noDisabledTests.mts';
import { noExtraneousDependencies } from './rules/noExtraneousDependencies.mts';
import { noFocusedTests } from './rules/noFocusedTests.mts';
import { noForIn } from './rules/noForIn.mts';
import { noRestrictedPaths } from './rules/noRestrictedPaths.mts';
import { noThen } from './rules/noThen.mts';

const plugin: TSESLint.Linter.Plugin = {
  meta: {
    name: 'signal-desktop',
    version: '0.0.0',
  },
  rules: {
    'enforce-array-buffer': enforceArrayBuffer,
    'enforce-class-name-has-styles': enforceClassNameHasStyles,
    'enforce-file-suffix': enforceFileSuffix,
    'enforce-license-comments': enforceLicenseComments,
    'enforce-static-class-names': enforceStaticClassNames,
    'enforce-tw': enforceTw,
    'enforce-type-alias-readonlydeep': enforceTypeAliasReadonlyDeep,
    'no-disabled-tests': noDisabledTests,
    'no-extraneous-dependencies': noExtraneousDependencies,
    'no-focused-tests': noFocusedTests,
    'no-for-in': noForIn,
    'no-restricted-paths': noRestrictedPaths,
    'no-then': noThen,
  },
};

export default plugin;
