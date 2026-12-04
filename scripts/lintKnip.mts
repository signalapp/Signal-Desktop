// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Runs Knip in its default and production modes and reports each problem
 * once. Problems are printed as soon as each mode finishes.
 *
 * Usage: node scripts/lintKnip.mts [--cache]
 */

import { relative } from 'node:path';
import { parseArgs, stripVTControlCharacters, styleText } from 'node:util';
import { main as analyzeWithKnip } from 'knip';
import { createOptions, finalizeConfigurationHints } from 'knip/session';
import type { Issue, IssueType } from 'knip/session';

type Severity = 'error' | 'warning';

type Problem = {
  line: number;
  column: number;
  severity: Severity;
  message: string;
  rule: string;
};

const { values: ARGS } = parseArgs({
  options: {
    cache: { type: 'boolean', default: false },
  },
});

const MESSAGES: Readonly<Record<IssueType, (name: string) => string>> = {
  files: () => 'Unused file',
  dependencies: name => `Unused dependency \`${name}\``,
  devDependencies: name => `Unused devDependency \`${name}\``,
  optionalPeerDependencies: name =>
    `Referenced optional peerDependency \`${name}\``,
  unlisted: name => `Unlisted dependency \`${name}\``,
  binaries: name => `Unlisted binary \`${name}\``,
  unresolved: name => `Unresolved import \`${name}\``,
  exports: name => `Unused export \`${name}\``,
  nsExports: name => `Unused export \`${name}\` in a used namespace`,
  types: name => `Unused exported type \`${name}\``,
  nsTypes: name => `Unused exported type \`${name}\` in a used namespace`,
  enumMembers: name => `Unused enum member \`${name}\``,
  namespaceMembers: name => `Unused namespace member \`${name}\``,
  duplicates: name => `Duplicate exports ${name}`,
  catalog: name => `Unused catalog entry \`${name}\``,
  catalogReferences: name => `Unresolved catalog reference \`${name}\``,
  subpaths: name => `Unused package.json subpath \`${name}\``,
  cycles: name => `Circular dependency ${name}`,
};

/** Set when a problem is printed, decides the exit code */
let errorCount = 0;
let warningCount = 0;

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

function getIssueName(issue: Issue): string {
  if (issue.type === 'duplicates') {
    const names = [];
    for (const duplicate of issue.symbols ?? []) {
      names.push(`\`${duplicate.symbol}\``);
    }
    return names.join(', ');
  }
  if (issue.parentSymbol != null) {
    return `${issue.parentSymbol}.${issue.symbol}`;
  }
  return issue.symbol;
}

function getIssueProblem(issue: Issue, productionOnly: boolean): Problem {
  const getMessage =
    MESSAGES[issue.type] ?? ((name: string) => `${issue.type} \`${name}\``);
  const note = productionOnly ? ' in production' : '';
  return {
    line: issue.line ?? 1,
    column: issue.col ?? 1,
    severity: issue.severity === 'warn' ? 'warning' : 'error',
    message: `${getMessage(getIssueName(issue))}${note}`,
    rule: `knip(${issue.type})`,
  };
}

/**
 * Prints problems grouped by file, in the same format as `oxlint --format=stylish`.
 */
function printProblems(
  problemsByFile: ReadonlyMap<string, ReadonlyArray<Problem>>
): void {
  const files = [...problemsByFile.keys()].toSorted();
  for (const file of files) {
    const problems = [...(problemsByFile.get(file) ?? [])].toSorted((a, b) => {
      return a.line - b.line || a.column - b.column;
    });

    console.log('');
    console.log(styleText('underline', file));
    for (const problem of problems) {
      const position = `${problem.line}:${problem.column}`;
      const severity =
        problem.severity === 'error'
          ? styleText('red', 'error')
          : styleText('yellow', 'warning');
      console.log(
        `  ${styleText('dim', position)}  ${severity}  ${problem.message}  ${styleText('dim', problem.rule)}`
      );

      if (problem.severity === 'error') {
        errorCount += 1;
      } else {
        warningCount += 1;
      }
    }
  }
}

function addProblem(
  problemsByFile: Map<string, Array<Problem>>,
  file: string,
  problem: Problem
): void {
  const problems = problemsByFile.get(file) ?? [];
  problems.push(problem);
  problemsByFile.set(file, problems);
}

async function runKnipMode(production: boolean) {
  const options = await createOptions({
    args: { production, cache: ARGS.cache, 'no-progress': true },
  });
  const results = await analyzeWithKnip(options);
  return { options, results };
}

const reported = new Set<string>();

for (const production of [false, true]) {
  // oxlint-disable-next-line no-await-in-loop
  const { options, results } = await runKnipMode(production);

  const problemsByFile = new Map<string, Array<Problem>>();

  for (const [type, records] of Object.entries(results.issues)) {
    for (const [file, issuesBySymbol] of Object.entries(records)) {
      for (const [symbol, issue] of Object.entries(issuesBySymbol)) {
        const key = `${type}\0${file}\0${symbol}`;
        if (issue.severity === 'off' || reported.has(key)) {
          continue;
        }
        reported.add(key);
        addProblem(problemsByFile, file, getIssueProblem(issue, production));
      }
    }
  }

  if (!options.isDisableConfigHints) {
    const hints = finalizeConfigurationHints(results, {
      cwd: options.cwd,
      configFilePath: options.configFilePath,
    });
    for (const hint of hints) {
      const file =
        hint.filePath != null && hint.filePath !== ''
          ? hint.filePath
          : relative(options.cwd, options.configFilePath ?? options.cwd);
      addProblem(problemsByFile, file, {
        line: 1,
        column: 1,
        severity: options.isTreatConfigHintsAsErrors ? 'error' : 'warning',
        message: `${hint.identifier}: ${stripVTControlCharacters(hint.message)}`,
        rule: 'knip(configuration-hint)',
      });
    }
  }

  if (results.hasConfigLoadErrors) {
    errorCount += 1;
    console.error(styleText('red', 'Knip could not load its configuration'));
  }

  printProblems(problemsByFile);
}

console.log('');
const total = errorCount + warningCount;
if (total === 0) {
  console.log(styleText('green', '✔ Knip found no problems'));
} else {
  console.log(
    styleText(
      errorCount > 0 ? 'red' : 'yellow',
      `✖ ${pluralize(total, 'problem')} (${pluralize(errorCount, 'error')}, ${pluralize(warningCount, 'warning')})`
    )
  );
}

if (errorCount > 0) {
  process.exit(1);
}
