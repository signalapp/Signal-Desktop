// Copyright 2024 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { styleText } from 'node:util';
import semver from 'semver';
import { got, HTTPError } from 'got';
import enquirer from 'enquirer';
import spawn from 'nano-spawn';
import { assert } from './utils/assert.mts';

const rootDir = join(import.meta.dirname, '..');

// oxlint-disable-next-line typescript/no-explicit-any
async function readJsonFile(path: string): Promise<any> {
  return JSON.parse(await readFile(path, 'utf-8'));
}

function parseNumberField(
  value: string | number | null | undefined
): number | null {
  if (value == null) {
    return null;
  }
  if (typeof value === 'number') {
    return value;
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return parsed;
}

const npm = got.extend({
  prefixUrl: 'https://registry.npmjs.org/',
  responseType: 'json',
  retry: {
    calculateDelay: retry => {
      if (
        retry.error instanceof HTTPError &&
        retry.error.response.statusCode === 429
      ) {
        const retryAfter = parseNumberField(
          retry.error.response.headers['retry-after']
        );
        if (retryAfter != null) {
          console.log(
            styleText(
              'gray',
              `Rate limited, retrying after ${retryAfter} seconds`
            )
          );
          return retryAfter * 1000;
        }
      }

      return retry.computedValue;
    },
  },
});

const DependencyTypes = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
] as const;

type LocalDependency = {
  name: string;
  depType: (typeof DependencyTypes)[number];
  requestedVersion: string;
  resolvedVersion: string;
};

type FetchedDependencyProps = {
  latestVersion: string;
  moduleType: 'commonjs' | 'esm';
  diff: semver.ReleaseType | null;
};

type FetchedDependency = LocalDependency & FetchedDependencyProps;

const packageJson = await readJsonFile(join(rootDir, 'package.json'));
const packageLock = await readJsonFile(join(rootDir, 'package-lock.json'));

const localDeps: ReadonlyArray<LocalDependency> = DependencyTypes.flatMap(
  depType => {
    return Object.keys(packageJson[depType] ?? {}).map(name => {
      const requestedVersion = packageJson[depType][name];
      const resolvedVersion =
        packageLock.packages[`node_modules/${name}`]?.version;
      assert(resolvedVersion, `Could not find resolved version for ${name}`);

      return { name, depType, requestedVersion, resolvedVersion };
    });
  }
);

console.log(
  `Found ${styleText('cyan', `${localDeps.length}`)} local dependencies`
);

const fetchedDeps: ReadonlyArray<FetchedDependency> = await Promise.all(
  localDeps.map(async dep => {
    // oxlint-disable-next-line typescript/no-explicit-any
    const info: any = await npm(`${dep.name}/latest`).json();
    const latestVersion = info.version;
    const moduleType = info.type ?? 'commonjs';
    assert(
      moduleType === 'commonjs' || moduleType === 'module',
      `Unexpected module type for ${dep.name}: ${moduleType}`
    );
    const diff = semver.lt(dep.resolvedVersion, latestVersion)
      ? semver.diff(dep.resolvedVersion, latestVersion)
      : null;
    return { ...dep, latestVersion, moduleType, diff };
  })
);

const outdatedDeps = fetchedDeps.filter(dep => dep.diff != null);
console.log(
  `Found ${styleText('cyan', `${outdatedDeps.length}`)} outdated dependencies`
);

const upgradeableDeps = outdatedDeps.filter(dep => {
  return dep.moduleType === 'commonjs';
});

console.log(
  `Found ${styleText('cyan', `${upgradeableDeps.length}`)} upgradeable dependencies`
);

const upgradeableDepsByDiff = new Map<string, Set<string>>();

for (const dep of upgradeableDeps) {
  assert(dep.diff != null, 'Expected diff to be non-null');

  let group = upgradeableDepsByDiff.get(dep.diff);
  if (group == null) {
    group = new Set();
    upgradeableDepsByDiff.set(dep.diff, group);
  }

  group.add(dep.name);
}

for (const [diff, deps] of upgradeableDepsByDiff) {
  console.log(` - ${diff}: ${styleText('cyan', `${deps.size}`)}`);
}

let longestNameLength = 0;
for (const dep of upgradeableDeps) {
  longestNameLength = Math.max(longestNameLength, dep.name.length);
}

const { approvedDeps } = await enquirer.prompt<{
  approvedDeps: ReadonlyArray<string>;
}>({
  type: 'multiselect',
  name: 'approvedDeps',
  message: 'Select which dependencies to upgrade',
  choices: upgradeableDeps.map(deps => {
    let color: 'red' | 'green' | 'yellow' = 'red';
    if (deps.diff === 'patch') {
      color = 'green';
    } else if (deps.diff === 'minor') {
      color = 'yellow';
    }

    return {
      name: deps.name,
      message: deps.name.padEnd(longestNameLength),
      hint: `(${styleText(color, `${deps.diff}`)}: ${deps.resolvedVersion} -> ${styleText(color, deps.latestVersion)})`,
    };
  }),
});

console.log(
  `Starting upgrade of ${styleText('cyan', `${approvedDeps.length}`)} dependencies`
);

for (const dep of upgradeableDeps) {
  try {
    if (!approvedDeps.includes(dep.name)) {
      console.log(`Skipping ${dep.name}`);
      continue;
    }

    // oxlint-disable-next-line no-await-in-loop
    const gitStatusBefore = await spawn('git', ['status', '--porcelain']);
    if (gitStatusBefore.stdout.trim() !== '') {
      console.error(styleText('red', 'Found uncommitted changes, exiting'));
      console.error(styleText('red', gitStatusBefore.stdout));
      process.exit(1);
    }

    console.log(
      `Upgrading ${styleText('cyan', dep.name)} ` +
        `from ${styleText('yellow', dep.resolvedVersion)} ` +
        `to ${styleText('magenta', dep.latestVersion)}`
    );
    // oxlint-disable-next-line no-await-in-loop
    await spawn(
      'npm',
      ['install', '--save-exact', `${dep.name}@${dep.latestVersion}`],
      { stdio: 'inherit' }
    );

    // oxlint-disable-next-line no-await-in-loop
    const { npmScriptsToRun } = await enquirer.prompt<{
      npmScriptsToRun: Array<string>;
    }>({
      type: 'multiselect',
      name: 'npmScriptsToRun',
      message: 'Select which scripts to run',
      choices: [
        // Fast and common
        { name: 'oxlint' },
        { name: 'test-node' },
        { name: 'test-electron' },
        // Long
        { name: 'test-mock' },
        // Uncommon
        { name: 'test-oxlint' },
        { name: 'test-lint-intl' },
      ],
    });

    const allNpmScriptToRun = [
      // Mandatory
      'generate',
      'check:types',
      'lint-deps',
      // Optional
      ...npmScriptsToRun,
    ];

    for (const script of allNpmScriptToRun) {
      console.log(`Running ${styleText('cyan', `npm run ${script}`)}`);

      // oxlint-disable-next-line no-constant-condition
      while (true) {
        try {
          // oxlint-disable-next-line no-await-in-loop
          await spawn('npm', ['run', script], { stdio: 'inherit' });
          break;
        } catch (error) {
          console.log(
            styleText(
              'red',
              `Failed to run ${script}, you could go make changes and try again`
            )
          );

          // oxlint-disable-next-line no-await-in-loop
          const { retry } = await enquirer.prompt<{ retry: boolean }>({
            type: 'confirm',
            name: 'retry',
            message: 'Retry running script?',
            initial: true,
          });

          if (!retry) {
            throw error;
          } else {
            console.log(`Retrying ${styleText('cyan', `npm run ${script}`)}`);
            continue;
          }
        }
      }
    }

    console.log('Changes after upgrade:');
    // oxlint-disable-next-line no-await-in-loop
    await spawn('git', ['status', '--porcelain'], { stdio: 'inherit' });

    // oxlint-disable-next-line no-await-in-loop
    const { commitChanges } = await enquirer.prompt<{
      commitChanges: boolean;
    }>({
      type: 'select',
      name: 'commitChanges',
      message: 'Commit these changes?',
      choices: [
        { name: 'commit', message: 'Commit and continue', value: true },
        { name: 'revert', message: 'Revert and skip', value: false },
      ],
    });

    if (!commitChanges) {
      console.log('Reverting changes, and skipping');
      // oxlint-disable-next-line no-await-in-loop
      await spawn('git', ['checkout', '.']);
      continue;
    }

    console.log('Committing changes');
    // oxlint-disable-next-line no-await-in-loop
    await spawn('git', ['add', '.']);
    // oxlint-disable-next-line no-await-in-loop
    await spawn('git', [
      'commit',
      '-m',
      `Upgrade ${dep.name} ${dep.depType} from ${dep.requestedVersion} to ${dep.latestVersion}`,
    ]);
  } catch (error) {
    console.error(styleText('red', error));
    console.log(
      styleText('red', `Failed to upgrade ${dep.name}, reverting and skipping`)
    );
    // oxlint-disable-next-line no-await-in-loop
    await spawn('git', ['checkout', '.']);
  }
}
