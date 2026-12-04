// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { declare } from '@babel/helper-plugin-utils';
import { relative, dirname, join } from 'node:path';
import type { NodePath, types as t, PluginPass } from '@babel/core';

const importPath = join(
  import.meta.dirname,
  '..',
  'ts',
  'util',
  'toNumber.std.js'
);

export default declare(function transform(babel) {
  const { types: t } = babel;

  let program: t.Program | undefined;

  function Program({ node }: NodePath<t.Program>): void {
    program = node;
  }

  function addImport(filename: string): void {
    if (program === undefined) {
      return;
    }

    let index = program.body.findLastIndex(
      stmt => stmt.type === 'ImportDeclaration'
    );
    if (index === -1) {
      index = 0;
    } else {
      index += 1;
    }
    let relativePath = relative(dirname(filename), importPath);
    if (!relativePath.startsWith('.')) {
      relativePath = `./${relativePath}`;
    }
    program.body.splice(
      index,
      0,
      t.importDeclaration(
        [t.importSpecifier(t.identifier('toNumber'), t.identifier('toNumber'))],
        t.stringLiteral(relativePath)
      )
    );
    program = undefined;
  }

  function CallExpression(
    path: NodePath<t.CallExpression | t.OptionalCallExpression>,
    { filename }: PluginPass
  ): void {
    const { callee, arguments: args } = path.node;
    if (args.length !== 0) {
      return;
    }
    if (
      callee.type !== 'MemberExpression' &&
      callee.type !== 'OptionalMemberExpression'
    ) {
      return;
    }
    if (
      callee.property.type !== 'Identifier' ||
      callee.property.name !== 'toNumber'
    ) {
      return;
    }

    const replacement = t.callExpression(t.identifier('toNumber'), [
      callee.object,
    ]);
    path.replaceWith(replacement);
    if (filename == null) {
      throw path.buildCodeFrameError('Missing filename');
    }
    addImport(filename);
  }

  return {
    visitor: {
      Program,
      CallExpression,
      OptionalCallExpression: CallExpression,
    },
  };
});
