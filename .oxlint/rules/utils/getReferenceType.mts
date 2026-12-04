// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { TSESLint, TSESTree } from '@typescript-eslint/utils';

export function getReferenceType(
  sourceCode: TSESLint.SourceCode,
  node: TSESTree.Identifier
): TSESLint.Scope.Scope['type'] | null {
  const scope = sourceCode.getScope(node);
  const ref = scope.references.find(r => r.identifier === node);
  return ref?.resolved?.scope.type ?? null;
}
