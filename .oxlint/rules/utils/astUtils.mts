// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { TSESTree } from '@typescript-eslint/utils';

export function isStringLiteral(
  node?: TSESTree.Node
): node is TSESTree.StringLiteral {
  return node?.type === 'Literal' && typeof node.value === 'string';
}

export function isPropertyAccess(
  node: TSESTree.Node | null | undefined,
  property: string
): node is TSESTree.MemberExpression {
  if (node?.type !== 'MemberExpression') {
    return false;
  }

  if (node.computed) {
    return node.property.type === 'Literal' && node.property.value === property;
  }

  return node.property.type === 'Identifier' && node.property.name === property;
}
