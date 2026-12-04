// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { TSESTree, TSESLint } from '@typescript-eslint/utils';

type Node = TSESTree.Node;
type Identifier = TSESTree.Identifier;
type CallExpression = TSESTree.CallExpression;
type ReturnStatement = TSESTree.ReturnStatement;
type FunctionNode =
  | TSESTree.FunctionDeclaration
  | TSESTree.FunctionExpression
  | TSESTree.ArrowFunctionExpression;

const CLASS_NAME_PATTERN = /^(?:className|[a-z][a-zA-Z0-9]*ClassName)$/;

const CLASS_LIST_METHODS = new Map([
  ['add', Infinity],
  ['remove', Infinity],
  ['toggle', 1],
  ['contains', 1],
  ['replace', 2],
]);

export function isClassNameIdentifierName(name: string | null): boolean {
  return name != null && CLASS_NAME_PATTERN.test(name);
}

export type ReferenceResolvers = Readonly<{
  resolveConstantReference: (node: Identifier) => Node | null;
  resolveFunctionReference: (node: Identifier) => FunctionNode | null;
}>;

export function getReferenceResolvers(
  sourceCode: TSESLint.SourceCode
): ReferenceResolvers {
  function resolveReference(node: Identifier) {
    const scope = sourceCode.getScope(node);
    const reference = scope.references.find(ref => {
      return ref.identifier === node;
    });
    const variable = reference?.resolved;
    if (variable == null || variable.defs.length !== 1) {
      return null;
    }
    return variable.defs[0] ?? null;
  }

  function resolveConstantReference(node: Identifier): Node | null {
    const def = resolveReference(node);
    if (def == null || def.node.type !== 'VariableDeclarator') {
      return null;
    }
    const declarator = def.node;
    if (
      declarator.id.type !== 'Identifier' ||
      declarator.init == null ||
      declarator.parent.type !== 'VariableDeclaration' ||
      declarator.parent.kind !== 'const'
    ) {
      return null;
    }
    return declarator.init;
  }

  function resolveFunctionReference(node: Identifier): FunctionNode | null {
    const def = resolveReference(node);
    if (def?.node.type === 'FunctionDeclaration') {
      return def.node;
    }
    const init = resolveConstantReference(node);
    if (init != null) {
      const value = unwrap(init);
      if (isFunction(value)) {
        return value;
      }
    }
    return null;
  }

  return { resolveConstantReference, resolveFunctionReference };
}

export type ClassNameGetterTracker = Readonly<{
  mark: (node: FunctionNode) => void;
  recordReturn: (node: ReturnStatement) => void;
  complete: () => void;
}>;

export function createClassNameGetterTracker(
  checkValue: (node: Node) => void
): ClassNameGetterTracker {
  const classNameGetters = new WeakSet<FunctionNode>();
  const pendingClassNameGetters: Array<FunctionNode> = [];
  const returnsByFunction = new Map<FunctionNode, Array<ReturnStatement>>();
  let isProgramComplete = false;

  function checkReturns(node: FunctionNode) {
    for (const returnStatement of returnsByFunction.get(node) ?? []) {
      if (returnStatement.argument != null) {
        checkValue(returnStatement.argument);
      }
    }
  }

  function mark(node: FunctionNode) {
    if (classNameGetters.has(node)) {
      return;
    }
    classNameGetters.add(node);
    if (node.body.type !== 'BlockStatement') {
      checkValue(node.body);
    } else if (isProgramComplete) {
      checkReturns(node);
    } else {
      pendingClassNameGetters.push(node);
    }
  }

  function recordReturn(node: ReturnStatement) {
    const fn = getEnclosingFunction(node);
    if (fn == null) {
      return;
    }
    let returns = returnsByFunction.get(fn);
    if (returns == null) {
      returns = [];
      returnsByFunction.set(fn, returns);
    }
    returns.push(node);
  }

  function complete() {
    isProgramComplete = true;
    for (const fn of pendingClassNameGetters) {
      checkReturns(fn);
    }
  }

  return { mark, recordReturn, complete };
}

export function getClassNameGetter(
  input: Node,
  markClassNameGetter: (node: FunctionNode) => void,
  onValue: (node: Node) => void
): void {
  const node = unwrap(input);
  if (isFunction(node)) {
    markClassNameGetter(node);
    return;
  }
  if (
    node.type === 'CallExpression' &&
    getCalleeName(node.callee) === 'useCallback'
  ) {
    const [callback] = node.arguments;
    if (callback != null) {
      const fn = unwrap(callback);
      if (isFunction(fn)) {
        markClassNameGetter(fn);
        return;
      }
    }
  }
  onValue(node);
}

type LookupKind = 'object' | 'map';
type LookupCallbacks = {
  onValue: (node: Node) => void;
  onUnverifiable?: (node: Node) => void;
  resolveConstantReference: (node: Identifier) => Node | null;
};

/**
 * Visit values in an object, array, Map, or `variants()` lookup.
 *
 *
 * @returns Whether the input was a supported lookup
 */
export function visitClassNameLookup(
  input: Node,
  key: string | null,
  kind: LookupKind,
  callbacks: LookupCallbacks
): boolean {
  const { onValue, onUnverifiable, resolveConstantReference } = callbacks;
  const node = unwrap(input);

  if (node.type === 'Identifier') {
    const init = resolveConstantReference(node);
    return init != null && visitClassNameLookup(init, key, kind, callbacks);
  }

  if (kind === 'object' && node.type === 'ObjectExpression') {
    const match =
      key == null
        ? null
        : node.properties.find(property => getPropertyName(property) === key);
    if (match != null && match.type === 'Property') {
      onValue(match.value);
      return true;
    }
    for (const property of node.properties) {
      if (property.type === 'SpreadElement') {
        if (!visitClassNameLookup(property.argument, null, kind, callbacks)) {
          onUnverifiable?.(property.argument);
        }
      } else {
        onValue(property.value);
      }
    }
    return true;
  }

  if (kind === 'object' && node.type === 'ArrayExpression') {
    for (const element of node.elements) {
      if (element == null) {
        continue;
      }
      if (element.type === 'SpreadElement') {
        if (!visitClassNameLookup(element.argument, null, kind, callbacks)) {
          onUnverifiable?.(element.argument);
        }
      } else {
        onValue(element);
      }
    }
    return true;
  }

  if (
    kind === 'map' &&
    node.type === 'NewExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === 'Map'
  ) {
    const [entriesArg] = node.arguments;
    if (entriesArg == null) {
      return true;
    }
    const entries = unwrap(entriesArg);
    if (entries.type !== 'ArrayExpression') {
      return false;
    }
    for (const entry of entries.elements) {
      if (entry == null) {
        continue;
      }
      const value = entry.type === 'ArrayExpression' ? entry.elements[1] : null;
      if (value != null && value.type !== 'SpreadElement') {
        onValue(value);
      } else {
        onUnverifiable?.(entry);
      }
    }
    return true;
  }

  if (
    kind === 'map' &&
    node.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === 'variants'
  ) {
    const values = node.arguments[node.arguments.length - 1];
    return (
      values != null && visitClassNameLookup(values, null, 'object', callbacks)
    );
  }

  return false;
}

/**
 * @returns Whether the call applies class names
 */
export function visitClassNameCall(
  node: CallExpression,
  onClassName: (node: Node) => void,
  options: { includeContains?: boolean } = {}
): boolean {
  const callee = unwrap(node.callee);
  if (callee.type !== 'MemberExpression') {
    return false;
  }

  const method = getPropertyName(callee);
  if (isClassListObject(callee.object)) {
    let count = 0;

    if (method != null) {
      const shouldSkip = method === 'contains' && !options.includeContains;
      if (!shouldSkip) {
        count = CLASS_LIST_METHODS.get(method) ?? 0;
      }
    }

    const classNameArgs = node.arguments.slice(0, count);
    for (const arg of classNameArgs) {
      if (arg.type === 'SpreadElement') {
        onClassName(arg.argument);
      } else {
        onClassName(arg);
      }
    }

    return true;
  }

  if (method === 'setAttribute') {
    const [attribute, value] = node.arguments;
    if (
      attribute?.type === 'Literal' &&
      attribute.value === 'class' &&
      value != null
    ) {
      onClassName(value);
    }
    return true;
  }

  return false;
}

/**
 * Strip TypeScript-only wrappers and optional chains, which don't change the
 * runtime value.
 */
export function unwrap(node: Node): Node {
  let current = node;
  while (
    current.type === 'TSAsExpression' ||
    current.type === 'TSSatisfiesExpression' ||
    current.type === 'TSNonNullExpression' ||
    current.type === 'TSTypeAssertion' ||
    current.type === 'ChainExpression'
  ) {
    current = current.expression;
  }
  return current;
}

export function isFunction(node: Node): node is FunctionNode {
  return (
    node.type === 'ArrowFunctionExpression' ||
    node.type === 'FunctionExpression' ||
    node.type === 'FunctionDeclaration'
  );
}

function getKeyName(key: Node, computed: boolean): string | null {
  if (!computed && key.type === 'Identifier') {
    return key.name;
  }
  if (key.type === 'Literal' && typeof key.value === 'string') {
    return key.value;
  }
  if (key.type === 'TemplateLiteral' && key.expressions.length === 0) {
    const [quasi] = key.quasis;
    return quasi?.value.cooked ?? null;
  }
  return null;
}

export function getPropertyName(node: Node): string | null {
  if (
    node.type === 'Property' ||
    node.type === 'PropertyDefinition' ||
    node.type === 'MethodDefinition'
  ) {
    return getKeyName(node.key, node.computed);
  }
  if (node.type === 'MemberExpression') {
    return getKeyName(node.property, node.computed);
  }
  return null;
}

export function getCalleeName(input: Node): string | null {
  const callee = unwrap(input);
  if (callee.type === 'Identifier') {
    return callee.name;
  }
  return getPropertyName(callee);
}

export function isClassListObject(node: Node): boolean {
  const object = unwrap(node);
  return (
    object.type === 'MemberExpression' &&
    getPropertyName(object) === 'classList'
  );
}

export function getEnclosingFunction(node: Node): FunctionNode | null {
  let current = node.parent;
  while (current != null) {
    if (isFunction(current)) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

/**
 * The column offset of `text` within the node's source, or `null` if it can't
 * be located precisely (e.g. multiline strings or escape sequences).
 */
export function getTextOffset(node: Node, text: string): number | null {
  if (node.loc.start.line !== node.loc.end.line) {
    return null;
  }
  if (node.type === 'Identifier') {
    return 0;
  }
  if (node.type === 'Literal') {
    return node.raw.slice(1, -1) === text ? 1 : null;
  }
  if (node.type === 'TemplateLiteral') {
    return node.quasis[0]?.value.raw === text ? 1 : null;
  }
  return null;
}

/** `'a'` or `` `a` `` */
export function isStaticString(input: Node): boolean {
  const node = unwrap(input);
  if (node.type === 'Literal') {
    return typeof node.value === 'string';
  }
  return node.type === 'TemplateLiteral' && node.expressions.length === 0;
}
