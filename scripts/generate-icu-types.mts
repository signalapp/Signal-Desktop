// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { API } from '@typescript/native/sync';
import {
  SyntaxKind,
  TokenFlags,
  type Statement,
  type TypeElement,
  type TypeNode,
} from '@typescript/native/ast';
import * as factory from '@typescript/native/ast/factory';
import prettier from 'prettier';
import {
  getICUMessageParams,
  type ICUMessageParamType,
} from './utils/getICUMessageParams.mts';
import globalMessages from '../_locales/en/messages.json' with { type: 'json' };
import { unreachable } from './utils/assert.mts';
import { DELETED_REGEXP } from './utils/intlMessages.mts';

function translateParamType(
  param: ICUMessageParamType,
  stringType: TypeNode,
  componentType: TypeNode
): TypeNode {
  switch (param.type) {
    case 'string':
      return stringType;
    case 'number':
      return factory.createKeywordTypeNode(SyntaxKind.NumberKeyword);
    case 'date':
    case 'time':
      return factory.createTypeReferenceNode(factory.createIdentifier('Date'));
    case 'jsx':
      return componentType;
    case 'select':
      return factory.createUnionTypeNode(
        param.validOptions.map(option => {
          if (option === 'other') {
            return stringType;
          }

          return factory.createLiteralTypeNode(
            factory.createStringLiteral(option, TokenFlags.SingleQuote)
          );
        })
      );
    default:
      unreachable(param);
  }
}

const messageKeys = (
  Object.keys(globalMessages) as Array<keyof typeof globalMessages>
).sort((a, b) => {
  return a.localeCompare(b);
});

function filterDefaultParams(
  params: Map<string, ICUMessageParamType>
): Map<string, ICUMessageParamType> {
  const filteredParams = new Map<string, ICUMessageParamType>();

  for (const [key, value] of params) {
    if (key === 'emojify') {
      continue;
    }

    filteredParams.set(key, value);
  }

  return filteredParams;
}

const ComponentOrStringNode = factory.createTypeReferenceNode(
  factory.createIdentifier('ComponentOrString')
);
const ComponentNode = factory.createTypeReferenceNode(
  factory.createIdentifier('Component')
);
const StringToken = factory.createKeywordTypeNode(SyntaxKind.StringKeyword);
const NeverToken = factory.createKeywordTypeNode(SyntaxKind.NeverKeyword);

function generateType(name: string, supportsComponents: boolean): Statement {
  const props: Array<TypeElement> = [];
  for (const key of messageKeys) {
    if (key === 'smartling') {
      continue;
    }

    const message = globalMessages[key];

    // Skip deleted strings
    if ('description' in message && DELETED_REGEXP.test(message.description)) {
      continue;
    }

    const { messageformat } = message;

    const rawParams = getICUMessageParams(messageformat);
    const params = filterDefaultParams(rawParams);

    if (!supportsComponents) {
      const needsComponents = Array.from(rawParams.values()).some(value => {
        return value.type === 'jsx';
      });

      if (needsComponents) {
        continue;
      }
    }

    const stringType = supportsComponents ? ComponentOrStringNode : StringToken;
    const componentType = supportsComponents ? ComponentNode : NeverToken;

    let paramType: TypeNode;
    if (params.size === 0) {
      paramType = factory.createKeywordTypeNode(SyntaxKind.UndefinedKeyword);
    } else {
      const subTypes: Array<TypeElement> = [];

      for (const [paramName, value] of params) {
        subTypes.push(
          factory.createPropertySignatureDeclaration(
            undefined,
            factory.createStringLiteral(paramName, TokenFlags.SingleQuote),
            undefined,
            translateParamType(value, stringType, componentType)
          )
        );
      }

      paramType = factory.createTypeLiteralNode(subTypes);
    }

    props.push(
      factory.createPropertySignatureDeclaration(
        undefined,
        factory.createStringLiteral(key, TokenFlags.SingleQuote),
        undefined,
        paramType
      )
    );
  }

  return factory.createTypeAliasDeclaration(
    [factory.createToken(SyntaxKind.ExportKeyword)],
    factory.createIdentifier(name),
    undefined,
    factory.createTypeLiteralNode(props)
  );
}

const statements: Array<Statement> = [];

statements.push(
  factory.createImportDeclaration(
    undefined,
    factory.createImportClause(
      SyntaxKind.TypeKeyword,
      undefined,
      factory.createNamedImports([
        factory.createImportSpecifier(
          false,
          undefined,
          factory.createIdentifier('JSX')
        ),
        factory.createImportSpecifier(
          false,
          undefined,
          factory.createIdentifier('ReactNode')
        ),
      ])
    ),
    factory.createStringLiteral('react', TokenFlags.SingleQuote)
  )
);

const JSXElement = factory.createTypeReferenceNode(
  factory.createQualifiedName(
    factory.createIdentifier('JSX'),
    factory.createIdentifier('Element')
  )
);

statements.push(
  factory.createTypeAliasDeclaration(
    undefined,
    factory.createIdentifier('Component'),
    undefined,
    factory.createUnionTypeNode([
      JSXElement,
      factory.createFunctionTypeNode(
        undefined,
        [
          factory.createParameterDeclaration(
            undefined,
            undefined,
            factory.createIdentifier('parts'),
            undefined,
            factory.createTypeReferenceNode(factory.createIdentifier('Array'), [
              factory.createUnionTypeNode([
                factory.createKeywordTypeNode(SyntaxKind.StringKeyword),
                JSXElement,
              ]),
            ])
          ),
        ],
        JSXElement
      ),
    ])
  )
);

statements.push(
  factory.createTypeAliasDeclaration(
    undefined,
    factory.createIdentifier('ComponentOrString'),
    undefined,
    factory.createUnionTypeNode([
      factory.createKeywordTypeNode(SyntaxKind.StringKeyword),
      factory.createTypeReferenceNode(
        factory.createIdentifier('ReadonlyArray'),
        [
          factory.createUnionTypeNode([
            factory.createKeywordTypeNode(SyntaxKind.StringKeyword),
            JSXElement,
          ]),
        ]
      ),
      factory.createTypeReferenceNode(factory.createIdentifier('Component')),
    ])
  )
);

statements.push(generateType('ICUJSXMessageParamsByKeyType', true));

statements.push(generateType('ICUStringMessageParamsByKeyType', false));

const header = [
  `// Copyright ${new Date().getFullYear()} Signal Messenger, LLC`,
  '// SPDX-License-Identifier: AGPL-3.0-only',
];

function printStatements(
  nodes: ReadonlyArray<Statement>
): ReadonlyArray<string> {
  using api = new API({ cwd: import.meta.dirname });
  const printed: Array<string> = [];
  for (const node of nodes) {
    printed.push(api.printer.printNode(node));
  }
  return printed;
}

const unformattedOutput = [...header, ...printStatements(statements)].join(
  '\n'
);

const destinationPath = path.join(
  import.meta.dirname,
  '..',
  'build',
  'ICUMessageParams.d.ts'
);

let oldHash: string | undefined;
try {
  oldHash = createHash('sha512')
    .update(await fs.readFile(destinationPath))
    .digest('hex');
} catch {
  // Ignore errors
}

const prettierConfig = await prettier.resolveConfig(destinationPath);
const output = await prettier.format(unformattedOutput, {
  ...prettierConfig,
  filepath: destinationPath,
});

const newHash = createHash('sha512').update(output).digest('hex');
if (oldHash === newHash) {
  console.log('ICUMessageParams.d.ts is unchanged');
}

await fs.writeFile(destinationPath, output);
