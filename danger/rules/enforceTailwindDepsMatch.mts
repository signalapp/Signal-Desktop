// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { fail } from '../danger-exports.mts';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import * as YAML from 'js-yaml';

const rootDir = resolve(import.meta.dirname, '..', '..');
const pkgPath = resolve(rootDir, 'package.json');
const pkgContents = readFileSync(pkgPath, 'utf8');
const pkgJson = JSON.parse(pkgContents);

const lockPath = resolve(rootDir, 'pnpm-lock.yaml');
const lockContents = readFileSync(lockPath, 'utf8');
type LockfileDocument = {
  packages: Record<string, unknown>;
};

const lockYaml = YAML.loadAll(lockContents) as Array<LockfileDocument>;

const expectedVersion = pkgJson.devDependencies.tailwindcss;
if (typeof expectedVersion !== 'string') {
  throw new TypeError('Missing tailwindcss package version');
}

function isTailwindPackage(pkgName: string): boolean {
  return pkgName === 'tailwindcss' || pkgName.startsWith('@tailwindcss/');
}

for (const depType of ['dependencies', 'devDependencies']) {
  for (const [depName, depSpec] of Object.entries(pkgJson[depType])) {
    if (typeof depSpec !== 'string') {
      throw new TypeError(
        `Expected string value for "${depName}" in package.json#${depType}`
      );
    }
    if (isTailwindPackage(depName) && depSpec !== expectedVersion) {
      fail(
        `**Tailwind package versions must all match**\n` +
          `Expected to match tailwindcss@${expectedVersion}\n` +
          `See ${depName}@${depSpec} in package.json#${depType}.`,
        'package.json'
      );
    }
  }
}

for (const document of lockYaml) {
  for (const depKey of Object.keys(document.packages)) {
    const match = depKey.match(/^((?:@[^\/]+\/)?[^@]+)@(.+)$/);
    if (match == null) {
      throw new Error(`Could not parse "${depKey}"`);
    }

    const [, depName, depSpec] = match;
    if (depName == null || depSpec == null) {
      throw new Error(`Could not parse "${depKey}"`);
    }

    if (isTailwindPackage(depName) && depSpec !== expectedVersion) {
      fail(
        `**Tailwind package versions must all match**\n` +
          `Expected to match tailwindcss@${expectedVersion}\n` +
          `See ${depName}@${depSpec} in pnpm-lock.yaml#packages.`,
        'pnpm-lock.yaml'
      );
    }
  }
}
