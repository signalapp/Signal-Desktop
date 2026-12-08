// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { fail } from '../danger-exports.mts';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import * as YAML from 'js-yaml';

const rootDir = resolve(import.meta.dirname, '..', '..');
const lockPath = resolve(rootDir, 'pnpm-lock.yaml');
const lockContents = readFileSync(lockPath, 'utf8');
const SHA512_INTEGRITY = /^sha512-[A-Za-z0-9+/]{86}==$/;

type LockfileDocument = {
  packages: Record<
    string,
    { resolution?: { type?: string; integrity?: unknown } }
  >;
  snapshots?: Record<string, { resolution?: unknown }>;
};

const lockYaml = YAML.loadAll(lockContents) as Array<LockfileDocument>;

// Strips trailing `(patch_hash=...)` and `(peer@version)` groups
function getPackageId(depPath: string): string {
  if (!depPath.endsWith(')')) {
    return depPath;
  }
  let open = 1;
  for (let i = depPath.length - 2; i >= 0; i -= 1) {
    const char = depPath[i];
    if (char === '(') {
      open -= 1;
    } else if (char === ')') {
      open += 1;
    } else if (open === 0) {
      return depPath.slice(0, i + 1);
    }
  }
  return depPath;
}

function hasValidIntegrity(
  resolution: { type?: string; integrity?: unknown } | undefined
): boolean {
  if (resolution == null || resolution.type != null) {
    return false;
  }
  const { integrity } = resolution;
  return typeof integrity === 'string' && SHA512_INTEGRITY.test(integrity);
}

for (const document of lockYaml) {
  for (const [name, spec] of Object.entries(document.packages)) {
    if (!hasValidIntegrity(spec.resolution)) {
      fail(
        `**Dependency resolution missing integrity**\n` +
          `All dependencies should have a tarball resolution with a sha512 integrity field.\n` +
          `You may need to override it or provide it manually.\n` +
          `\n` +
          `See "${name}".`,
        'pnpm-lock.yaml'
      );
    }
  }

  // Snapshots must resolve through a checked packages entry
  for (const [name, snapshot] of Object.entries(document.snapshots ?? {})) {
    const hasOwnResolution = snapshot?.resolution != null;
    const hasPackage = Object.hasOwn(document.packages, getPackageId(name));

    if (hasOwnResolution || !hasPackage) {
      fail(
        `**Dependency resolution outside of packages**\n` +
          `All dependencies should have an entry in "packages" with their resolution.\n` +
          `\n` +
          `See "${name}" in pnpm-lock.yaml#snapshots.`,
        'pnpm-lock.yaml'
      );
    }
  }
}
