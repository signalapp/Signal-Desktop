// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { join } from 'node:path';
import { parseArgs, styleText } from 'node:util';
import pMap from 'p-map';
import prettier from 'prettier';
import packageJson from '../package.json' with { type: 'json' };

// During development, you might use local versions of dependencies which are missing
// acknowledgment files. In this case we'll skip rebuilding the acknowledgment files.
// Enable this flag to throw an error.
const REQUIRE_SIGNAL_LIB_FILES = Boolean(process.env.REQUIRE_SIGNAL_LIB_FILES);
const IS_CI = process.env.CI != null;

const { values: args } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
  },
});

const { dependencies, devDependencies, optionalDependencies } = packageJson;

const SIGNAL_LIBS = [
  '@signalapp/libsignal-client',
  '@signalapp/ringrtc',
  '@signalapp/mute-state-change',
  '@signalapp/clonefile',
  '@signalapp/lame',
];

const SKIPPED_DEPENDENCIES = new Set(SIGNAL_LIBS);

// Workspace packages whose dependencies don't ship with the app
const SKIPPED_WORKSPACE_PACKAGES = new Set(['@signalapp/mock-server']);

const rootDir = join(import.meta.dirname, '..');
const nodeModulesPath = join(rootDir, 'node_modules');
const destinationPath = join(rootDir, 'ACKNOWLEDGMENTS.md');

function isLicenseFileName(fileName: string): boolean {
  return /^licen[s|c]e/i.test(fileName);
}

type Dependency = Readonly<{
  name: string;
  // The node_modules directory that `name` resolves from
  nodeModulesPath: string;
}>;

function isWorkspaceVersion(version: string): boolean {
  return version.startsWith('workspace:');
}

// Our own workspace packages (e.g. @signalapp/axo) aren't open source projects
// to acknowledge, but the packages they depend on get bundled into the app.
function collectDependencies(
  versionsByName: Readonly<Record<string, string>>,
  fromNodeModulesPath: string,
  result: Map<string, Dependency>,
  visitedWorkspaces: Set<string>
): void {
  for (const [name, version] of Object.entries(versionsByName)) {
    if (SKIPPED_DEPENDENCIES.has(name)) {
      continue;
    }

    if (!isWorkspaceVersion(version)) {
      if (!result.has(name)) {
        result.set(name, { name, nodeModulesPath: fromNodeModulesPath });
      }
      continue;
    }

    if (SKIPPED_WORKSPACE_PACKAGES.has(name) || visitedWorkspaces.has(name)) {
      continue;
    }
    visitedWorkspaces.add(name);

    const workspacePath = fs.realpathSync(join(fromNodeModulesPath, name));
    const workspacePackageJson = JSON.parse(
      fs.readFileSync(join(workspacePath, 'package.json'), 'utf8')
    );
    collectDependencies(
      workspacePackageJson.dependencies ?? {},
      join(workspacePath, 'node_modules'),
      result,
      visitedWorkspaces
    );
  }
}

async function getMarkdownForDependency({
  name: dependencyName,
  nodeModulesPath: dependencyNodeModulesPath,
}: Dependency): Promise<string> {
  let licenseBody: string;

  // fs-xattr is an optional dependency that may fail to install (on Windows, most
  //   commonly), so we have a special case for it here. We may need to do something
  //   similar for new optionalDependencies in the future.
  if (dependencyName === 'fs-xattr' || dependencyName === 'growing-file') {
    licenseBody = 'License: MIT';
  } else {
    const dependencyRootPath = join(dependencyNodeModulesPath, dependencyName);

    const licenseFileName = (
      await fs.promises.readdir(dependencyRootPath)
    ).find(isLicenseFileName);

    if (licenseFileName) {
      const licenseFilePath = join(dependencyRootPath, licenseFileName);
      licenseBody = (
        await fs.promises.readFile(licenseFilePath, 'utf8')
      ).trim();
    } else {
      const packageJsonPath = join(dependencyRootPath, 'package.json');
      const { license } = JSON.parse(
        await fs.promises.readFile(packageJsonPath, 'utf8')
      );
      if (!license) {
        throw new Error(`Could not find license for ${dependencyName}`);
      }
      licenseBody = `License: ${license}`;
    }
  }

  return [
    `## ${dependencyName}`,
    '',
    ...licenseBody.split(/\r?\n/).map(line => {
      const trimmed = line.trim();
      if (trimmed) {
        return `    ${trimmed}`;
      }
      return trimmed;
    }),
  ].join('\n');
}

async function getMarkdownForSignalLib(
  dependencyName: string
): Promise<string> {
  const dependencyRootPath = join(nodeModulesPath, dependencyName);
  const licenseFilePath = join(
    dependencyRootPath,
    'dist',
    'acknowledgments.md'
  );

  let licenseBody: string;
  try {
    licenseBody = await fs.promises.readFile(licenseFilePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT' && !REQUIRE_SIGNAL_LIB_FILES) {
      console.warn(
        `Missing acknowledgments file for ${dependencyName}. Skipping generation of acknowledgments.`
      );
      process.exit(0);
    }

    throw err;
  }

  return [
    `# Acknowledgements for ${dependencyName}`,
    '',
    licenseBody.replace(/^# Acknowledgments/, '').trim(),
  ].join('\n');
}

assert.deepStrictEqual(
  Object.keys(optionalDependencies),
  ['fs-xattr'],
  'Unexpected optionalDependencies when generating acknowledgments file. To ensure that this file is generated deterministically, make sure to special-case it the acknowledgments generation script.'
);

const dependenciesByName = new Map<string, Dependency>();
const visitedWorkspaces = new Set<string>();
// Root dependencies first, so they win over a workspace package's copy
for (const versionsByName of [
  dependencies,
  devDependencies,
  optionalDependencies,
]) {
  collectDependencies(
    Object.fromEntries(
      Object.entries(versionsByName).filter(
        ([, version]) => !isWorkspaceVersion(version)
      )
    ),
    nodeModulesPath,
    dependenciesByName,
    visitedWorkspaces
  );
}
for (const versionsByName of [
  dependencies,
  devDependencies,
  optionalDependencies,
]) {
  collectDependencies(
    versionsByName,
    nodeModulesPath,
    dependenciesByName,
    visitedWorkspaces
  );
}

const sortedDependencies = Array.from(dependenciesByName.values()).toSorted(
  (a, b) => {
    if (a.name === b.name) {
      return 0;
    }
    return a.name < b.name ? -1 : 1;
  }
);

const markdownsForDependency = await pMap(
  sortedDependencies,
  getMarkdownForDependency,
  // Without this, we may run into "too many open files" errors.
  {
    concurrency: 100,
    signal: AbortSignal.timeout(1000 * 60 * 2),
  }
);

// For our libraries copy the respective acknowledgement lists
const markdownsFromSignalLibs = await pMap(
  SIGNAL_LIBS,
  getMarkdownForSignalLib,
  {
    concurrency: 100,
    signal: AbortSignal.timeout(1000 * 60 * 2),
  }
);

const unformattedOutput = [
  '<!-- Copyright 2020 Signal Messenger, LLC -->',
  '<!-- SPDX-License-Identifier: AGPL-3.0-only -->',
  '# Acknowledgments',
  '',
  'Signal Desktop makes use of the following open source projects.',
  '',
  markdownsForDependency.join('\n\n'),
  '',
  '## Kyber Patent License',
  '',
  '<https://csrc.nist.gov/csrc/media/Projects/post-quantum-cryptography/documents/selected-algos-2022/nist-pqc-license-summary-and-excerpts.pdf>',
  '',
  markdownsFromSignalLibs.join('\n\n'),
].join('\n');

const prettierConfig = await prettier.resolveConfig(destinationPath);
const output = await prettier.format(unformattedOutput, {
  ...prettierConfig,
  filepath: destinationPath,
});

if (args.check) {
  // `pnpm install` rewrites the file, so compare with the committed one
  const committed = execFileSync('git', ['show', 'HEAD:ACKNOWLEDGMENTS.md'], {
    cwd: rootDir,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (committed === output) {
    process.exit(0);
  }

  if (IS_CI) {
    console.log(
      '::error file=ACKNOWLEDGMENTS.md::ACKNOWLEDGMENTS.md is out of date, run `pnpm build:acknowledgments` and commit it.'
    );
  } else {
    console.log(
      styleText(
        'red',
        `ACKNOWLEDGMENTS.md is out of date, run ${styleText('magenta', '`pnpm build:acknowledgments`')} and commit it.\n`
      )
    );
  }
  process.exit(1);
}

await fs.promises.writeFile(destinationPath, output);
