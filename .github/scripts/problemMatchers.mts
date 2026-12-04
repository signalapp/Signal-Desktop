// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Prints problem matchers for the Lint job's tools as JSON for `::add-matcher::`.
 *
 * The runner doesn't strip color codes before matching
 * (https://github.com/actions/runner/issues/2341), so patterns allow them
 * between tokens. Regexes run in .NET's ECMAScript mode.
 */

type Pattern = {
  regexp: string;
  file?: number;
  line?: number;
  column?: number;
  severity?: number;
  code?: number;
  message?: number;
  loop?: boolean;
};

type Matcher = {
  owner: string;
  severity?: string;
  pattern: ReadonlyArray<Pattern>;
};

/** Any run of color codes, including none */
const ANSI = String.raw`(?:\u001b\[[0-9;]*m)*`;
/** A word that can't start inside a color code */
const TOKEN = String.raw`[^\s\u001b]\S*?`;

const STYLELINT_SYMBOLS = { error: '✖', warning: '⚠' };

const matchers: Array<Matcher> = [
  // `oxlint --format=stylish` and scripts/lintKnip.mts
  {
    owner: 'stylish',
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
