// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
// @ts-check

/**
 * Prints problem matchers for the Lint job's tools as JSON for `::add-matcher::`.
 *
 * The runner doesn't strip color codes before matching
 * (https://github.com/actions/runner/issues/2341), so patterns allow them
 * between tokens. Regexes run in .NET's ECMAScript mode.
 */

/**
 * @typedef {{
 *   regexp: string;
 *   file?: number;
 *   line?: number;
 *   column?: number;
 *   severity?: number;
 *   code?: number;
 *   message?: number;
 *   loop?: boolean;
 * }} Pattern
 * @typedef {{
 *   owner: string;
 *   severity?: string;
 *   pattern: ReadonlyArray<Pattern>;
 * }} Matcher
 */

/** Any run of color codes, including none */
const ANSI = String.raw`(?:\u001b\[[0-9;]*m)*`;
/** A word that can't start inside a color code */
const TOKEN = String.raw`[^\s\u001b]\S*?`;

const STYLELINT_SYMBOLS = { error: '✖', warning: '⚠' };

/** @type {Array<Matcher>} */
const matchers = [
  {
    owner: 'oxlint',
    pattern: [
      { regexp: String.raw`^${ANSI}(\S.*?)${ANSI}$`, file: 1 },
      {
        regexp: String.raw`^\s+${ANSI}(\d+):(\d+)\s*${ANSI}\s+${ANSI}(error|warning)${ANSI}\s+(.+?)(?:\s{2,}${ANSI}(${TOKEN}))?\s*${ANSI}\s*$`,
        line: 1,
        column: 2,
        severity: 3,
        message: 4,
        code: 5,
        loop: true,
      },
    ],
  },
  {
    owner: 'tsc',
    pattern: [
      {
        regexp: String.raw`^${ANSI}(.+?)${ANSI}:${ANSI}(\d+)${ANSI}:${ANSI}(\d+)${ANSI} - ${ANSI}(error|warning)${ANSI} (TS\d+): ${ANSI}(.*)$`,
        file: 1,
        line: 2,
        column: 3,
        severity: 4,
        code: 5,
        message: 6,
      },
    ],
  },
  {
    owner: 'prettier',
    severity: 'error',
    pattern: [
      {
        regexp: String.raw`^\[${ANSI}warn${ANSI}\] ((?!Code style issues)\S.*)$`,
        file: 1,
        message: 1,
      },
    ],
  },
];

// Stylelint marks severity with a symbol, so each severity needs its own matcher
for (const [severity, symbol] of Object.entries(STYLELINT_SYMBOLS)) {
  matchers.push({
    owner: `stylelint-${severity}`,
    severity,
    pattern: [
      { regexp: String.raw`^${ANSI}(\S.*\.s?css)${ANSI}$`, file: 1 },
      {
        regexp: String.raw`^\s+${ANSI}(\d+):(\d+)${ANSI}\s+${ANSI}${symbol}${ANSI}\s+(.+?)\s{2,}${ANSI}(${TOKEN})${ANSI}$`,
        line: 1,
        column: 2,
        message: 3,
        code: 4,
        loop: true,
      },
    ],
  });
}

// The runner keeps the first pattern's values, so section titles go in `code`
matchers.push(
  {
    owner: 'knip-files',
    pattern: [
      { regexp: String.raw`^${ANSI}(Unused files)${ANSI} \(\d+\)$`, code: 1 },
      {
        regexp: String.raw`^${ANSI}(${TOKEN})${ANSI}$`,
        file: 1,
        message: 1,
        loop: true,
      },
    ],
  },
  {
    owner: 'knip-symbols',
    pattern: [
      {
        regexp: String.raw`^${ANSI}((?:Unused|Unlisted|Unresolved|Duplicate)(?! files)[^(\u001b]*?)${ANSI} \(\d+\)$`,
        code: 1,
      },
      {
        regexp: String.raw`^${ANSI}(${TOKEN})${ANSI}\s.*?${ANSI}(${TOKEN}):(\d+):(\d+)${ANSI}$`,
        message: 1,
        file: 2,
        line: 3,
        column: 4,
        loop: true,
      },
    ],
  }
);

matchers.push(
  {
    owner: 'lint-intl',
    pattern: [
      {
        regexp: String.raw`^${ANSI}(\S+?):(\d+):(\d+)${ANSI} (.+?) ${ANSI}\(${ANSI}(${TOKEN})${ANSI}\)${ANSI}$`,
        file: 1,
        line: 2,
        column: 3,
        message: 4,
        code: 5,
      },
    ],
  },
  {
    owner: 'lint-license-comments',
    pattern: [
      { regexp: String.raw`^${ANSI}([\w./@-]+\.\w+):${ANSI}$`, file: 1 },
      {
        // Lines indented further are details of the warning above them
        regexp: String.raw`^  ${ANSI}(\S.*?)${ANSI}$|^    `,
        message: 1,
        loop: true,
      },
    ],
  },
  {
    owner: 'lint-deps',
    pattern: [
      { regexp: String.raw`^Questionable lines:$` },
      {
        regexp: String.raw`^  (${TOKEN}):(\d+)  (.+)$`,
        file: 1,
        line: 2,
        message: 3,
        loop: true,
      },
    ],
  }
);

process.stdout.write(`${JSON.stringify({ problemMatcher: matchers }, null, 2)}\n`);
