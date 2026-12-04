// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import {
  getGitHubAdvisory,
  getGitHubOpenPullRequests,
} from './github.mts';

import type { GitHubPullRequest } from './github.mts';

export const REPO_ROOT = join(import.meta.dirname, '..', '..', '..');

export const BRANCH = 'automation/pnpm-audit-advisories';
export const REMOTE_BRANCH = `origin/${BRANCH}`;
/** On the PR and the issue, which is found by it. Must exist in the repo. */
export const LABEL = 'pnpm-audit-autofix';
export const AUTHOR_NAME = 'automated-signal';
export const AUTHOR_EMAIL =
  '37887102+automated-signal@users.noreply.github.com';

/** Added to the environment of every pnpm command that resolves */
export const PNPM_ENV = {
  // Not needed to update lockfiles, patches are still applied
  pnpm_config_ignore_scripts: 'true',
  // `.pnpmfile.mjs` fails on deprecated packages, which would block every fix.
  // They're reported instead, see `getDeprecatedPackages()` in `fix.mts`.
  SKIP_DEPRECATED_CHECK: 'true',
};

export function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new TypeError(message);
  }
}

export type Workspace = Readonly<{
  label: string;
  dir: string;
}>;

export const WORKSPACES: ReadonlyArray<Workspace> = [
  { label: 'root', dir: REPO_ROOT },
  { label: 'danger', dir: join(REPO_ROOT, 'danger') },
  {
    label: 'min-os-version',
    dir: join(REPO_ROOT, '.github', 'scripts', 'min-os-version'),
  },
];

type Severity = 'info' | 'low' | 'moderate' | 'high' | 'critical';

const SEVERITIES: ReadonlyArray<Severity> = [
  'info',
  'low',
  'moderate',
  'high',
  'critical',
];

export function getSeverityRank(severity: Severity): number {
  return SEVERITIES.indexOf(severity);
}

// CI fails on main for advisories at this level or above, once they were
// published (and reviewed) this many business days ago
export const CI_AUDIT_LEVEL = 'high';
export const CI_GRACE_BUSINESS_DAYS = 3;

/**
 * @param entry `name` or `name@version`
 */
export function isEntryForModule(entry: string, moduleName: string): boolean {
  return entry === moduleName || entry.startsWith(`${moduleName}@`);
}

export function isCheckedByCi(advisory: Advisory): boolean {
  return getSeverityRank(advisory.severity) >= getSeverityRank(CI_AUDIT_LEVEL);
}

type RawAdvisoryFinding = Readonly<{
  version: string;
  paths: ReadonlyArray<string>;
  dev: boolean;
}>;

type RawAdvisory = Readonly<{
  id: number;
  title: string;
  module_name: string;
  vulnerable_versions: string;
  patched_versions: string | null;
  severity: Severity;
  github_advisory_id: string;
  findings: ReadonlyArray<RawAdvisoryFinding>;
}>;

type RawAuditReport = Readonly<{
  advisories: Readonly<Record<string, RawAdvisory>>;
}>;

type RawAuditError = Readonly<{
  error: Readonly<{
    code: string;
    message: string;
  }>;
}>;

type DependencyType = 'dependency' | 'devDependency' | 'both';

export type Advisory = Readonly<{
  id: number;
  workspace: Workspace;
  moduleName: string;
  title: string;
  severity: Severity;
  ghsaId: string;
  patchedVersions: string | null;
  dependencyType: DependencyType;
  versions: ReadonlyArray<string>;
  locations: ReadonlyArray<string>;
}>;

function getDependencyType(
  findings: ReadonlyArray<RawAdvisoryFinding>
): DependencyType {
  if (findings.every(finding => finding.dev)) {
    return 'devDependency';
  }
  if (findings.every(finding => !finding.dev)) {
    return 'dependency';
  }
  return 'both';
}

/**
 * Audit paths look like `.>foo>bar` or `packages__mock-server>foo>bar`, where
 * the first segment is the workspace project the dependency is used from.
 */
function getAuditPathLocation(workspace: Workspace, path: string): string {
  const [project] = path.split('>', 1);
  if (project == null || project === '.' || project === '') {
    return workspace.label;
  }
  return project.replaceAll('__', '/');
}

function uniqueSorted(values: Iterable<string>): ReadonlyArray<string> {
  return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
}

export function compareAdvisories(a: Advisory, b: Advisory): number {
  return (
    getSeverityRank(b.severity) - getSeverityRank(a.severity) ||
    a.moduleName.localeCompare(b.moduleName)
  );
}

function normalizeAdvisory(
  workspace: Workspace,
  advisory: RawAdvisory
): Advisory {
  const versions = uniqueSorted(
    advisory.findings.map(finding => finding.version)
  );
  const locations = uniqueSorted(
    advisory.findings.flatMap(finding => {
      return finding.paths.map(path => getAuditPathLocation(workspace, path));
    })
  );

  return {
    id: advisory.id,
    workspace,
    moduleName: advisory.module_name,
    title: advisory.title,
    severity: advisory.severity,
    ghsaId: advisory.github_advisory_id,
    patchedVersions: advisory.patched_versions,
    dependencyType: getDependencyType(advisory.findings),
    versions,
    locations,
  };
}

type RunCommandOptions = Readonly<{
  cwd: string;
  env?: Readonly<Record<string, string>>;
  echoOutput?: boolean;
  allowFailure?: boolean;
}>;

type CommandResult = Readonly<{
  code: number;
  stdout: string;
  stderr: string;
}>;

export async function runCommand(
  command: string,
  args: ReadonlyArray<string>,
  options: RunCommandOptions
): Promise<CommandResult> {
  const { cwd, env = {}, echoOutput = false, allowFailure = false } = options;
  const commandText = [command, ...args].join(' ');

  const child = spawn(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';

  // Decodes characters split across chunks correctly
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');

  child.stdout.on('data', (chunk: string) => {
    stdout += chunk;
    if (echoOutput) {
      process.stdout.write(chunk);
    }
  });

  child.stderr.on('data', (chunk: string) => {
    stderr += chunk;
    if (echoOutput) {
      process.stderr.write(chunk);
    }
  });

  const code: number = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', exitCode => resolve(exitCode ?? 1));
  });

  if (code !== 0 && !allowFailure) {
    const details = `${stdout}\n${stderr}`.trim();
    throw new Error(
      `\`${commandText}\` failed with exit code ${code}\n${details}`.trim()
    );
  }

  return { code, stdout, stderr };
}

/** pnpm-workspace.yaml settings used here */
type ProjectConfig = {
  'audit.ignore': ReadonlyArray<string>;
  auditConfig: Readonly<{
    ignoreGhsas: ReadonlyArray<string>;
  }>;
  minimumReleaseAge: number;
  minimumReleaseAgeExclude: ReadonlyArray<string>;
  overrides: Readonly<Record<string, string>>;
  patchedDependencies: Readonly<Record<string, string>>;
};

export async function getProjectConfig<Key extends keyof ProjectConfig>(
  workspace: Workspace,
  key: Key
): Promise<ProjectConfig[Key] | null> {
  const { stdout } = await runCommand(
    'pnpm',
    ['config', 'get', '--location=project', '--json', key],
    { cwd: workspace.dir }
  );
  const trimmed = stdout.trim();
  return trimmed === '' ? null : (JSON.parse(trimmed) as ProjectConfig[Key]);
}

export async function setProjectConfig<Key extends keyof ProjectConfig>(
  workspace: Workspace,
  key: Key,
  value: ProjectConfig[Key]
): Promise<void> {
  await runCommand(
    'pnpm',
    [
      'config',
      'set',
      '--location=project',
      '--json',
      key,
      JSON.stringify(value),
    ],
    { cwd: workspace.dir }
  );
}

/**
 * Step outputs, which may be multiline.
 *
 * @param path `GITHUB_OUTPUT`
 */
export async function appendGitHubOutputs(
  path: string,
  outputs: Readonly<Record<string, string>>
): Promise<void> {
  const delimiter = `EOF_${randomUUID()}`;
  let output = '';
  for (const [key, value] of Object.entries(outputs)) {
    output += `${key}<<${delimiter}\n${value}\n${delimiter}\n`;
  }
  await appendFile(path, output);
}

export async function deleteProjectConfig(
  workspace: Workspace,
  key: string
): Promise<void> {
  await runCommand('pnpm', ['config', 'delete', '--location=project', key], {
    cwd: workspace.dir,
  });
}

export async function git(
  gitArgs: ReadonlyArray<string>,
  options: Readonly<{
    allowFailure?: boolean;
  }> = {}
): Promise<CommandResult> {
  return runCommand(
    'git',
    [
      '-c',
      `user.name=${AUTHOR_NAME}`,
      '-c',
      `user.email=${AUTHOR_EMAIL}`,
      ...gitArgs,
    ],
    { cwd: REPO_ROOT, allowFailure: options.allowFailure ?? false }
  );
}

export async function hasRemoteBranch(): Promise<boolean> {
  const { code } = await git(
    ['rev-parse', '--verify', '--quiet', REMOTE_BRANCH],
    {
      allowFailure: true,
    }
  );
  return code === 0;
}

export async function hasCommitsFromOtherPeople(): Promise<boolean> {
  const { stdout } = await git([
    'log',
    '--no-merges',
    '--format=%ae',
    `origin/main..${REMOTE_BRANCH}`,
  ]);
  return stdout.split('\n').some(email => {
    return email !== '' && email !== AUTHOR_EMAIL;
  });
}

/**
 * @param repo `owner/repo`
 */
export async function getAutofixPullRequest(
  repo: string,
  owner: string
): Promise<GitHubPullRequest | null> {
  const pulls = await getGitHubOpenPullRequests(repo, `${owner}:${BRANCH}`);
  return pulls[0] ?? null;
}

/**
 * @returns relative to `REPO_ROOT`
 */
export function getWorkspacePath(workspace: Workspace): string {
  return workspace.dir === REPO_ROOT ? '.' : relative(REPO_ROOT, workspace.dir);
}

/**
 * Restoring the root also restores the workspaces inside it.
 */
export async function restoreWorkspace(workspace: Workspace): Promise<void> {
  await git(['checkout', 'HEAD', '--', getWorkspacePath(workspace)]);
}

export class PnpmCommandError extends Error {
  readonly errorCode: string | null;
  readonly output: string;

  constructor(command: string, workspace: Workspace, output: string) {
    const errorCode = output.match(/ERR_PNPM_[A-Z0-9_]+/)?.[0] ?? null;
    const withCode = errorCode != null ? ` with \`${errorCode}\`` : '';
    super(`\`${command}\` in \`${workspace.label}\` failed${withCode}`);
    this.errorCode = errorCode;
    this.output = output;
  }

  /** A patch in `patchedDependencies` doesn't apply to the new version */
  get isPatchFailure(): boolean {
    return (
      this.errorCode === 'ERR_PNPM_PATCH_FAILED' ||
      this.errorCode === 'ERR_PNPM_UNUSED_PATCH'
    );
  }
}

/**
 * @throws {PnpmCommandError}
 */
export async function runPnpm(
  workspace: Workspace,
  pnpmArgs: ReadonlyArray<string>
): Promise<void> {
  const command = `pnpm ${pnpmArgs.join(' ')}`;
  console.log(`=== ${workspace.label}: ${command} ===`);
  const { code, stdout, stderr } = await runCommand('pnpm', pnpmArgs, {
    cwd: workspace.dir,
    env: PNPM_ENV,
    echoOutput: true,
    allowFailure: true,
  });
  if (code !== 0) {
    throw new PnpmCommandError(command, workspace, `${stdout}\n${stderr}`);
  }
}

export async function getOverrides(
  workspace: Workspace
): Promise<Readonly<Record<string, string>>> {
  return (await getProjectConfig(workspace, 'overrides')) ?? {};
}

export async function getIgnoredGhsas(
  workspace: Workspace
): Promise<ReadonlyArray<string>> {
  // pnpm 11 reads `auditConfig.ignoreGhsas` as `audit.ignore`
  return (await getProjectConfig(workspace, 'audit.ignore')) ?? [];
}

/**
 * Keeps end-of-line comments with their entries, but drops any other
 * `auditConfig` keys (pnpm can't set nested keys).
 */
export async function setIgnoredGhsas(
  workspace: Workspace,
  ghsaIds: ReadonlyArray<string>
): Promise<void> {
  await setProjectConfig(workspace, 'auditConfig', { ignoreGhsas: ghsaIds });
}

/**
 * Includes advisories in `auditConfig.ignoreGhsas`.
 */
export async function runAuditWithoutIgnores(
  workspace: Workspace
): Promise<ReadonlyArray<Advisory>> {
  const path = join(workspace.dir, 'pnpm-workspace.yaml');
  const original = await readFile(path, 'utf8');
  try {
    await deleteProjectConfig(workspace, 'auditConfig');
    return await runAudit(workspace);
  } finally {
    await writeFile(path, original);
  }
}

export async function runAudit(
  workspace: Workspace,
  options: Readonly<{
    auditLevel?: Severity | null;
  }> = {}
): Promise<ReadonlyArray<Advisory>> {
  const args = ['audit', '--json'];
  if (options.auditLevel != null) {
    args.push('--audit-level', options.auditLevel);
  }

  // Exits non-zero when it finds advisories. pnpm retries network errors itself.
  const { stdout, stderr } = await runCommand('pnpm', args, {
    cwd: workspace.dir,
    allowFailure: true,
  });

  let report: RawAuditReport | RawAuditError;
  try {
    report = JSON.parse(stdout);
  } catch {
    throw new Error(
      `pnpm audit in ${workspace.label} printed invalid JSON:\n${stdout}\n${stderr}`
    );
  }

  if ('error' in report) {
    const { code, message } = report.error;
    throw new Error(
      `pnpm audit in ${workspace.label} failed: ${code} ${message}`
    );
  }

  return Object.values(report.advisories)
    .map(advisory => normalizeAdvisory(workspace, advisory))
    .sort(compareAdvisories);
}

/**
 * Number of weekday midnights (UTC) between `start` and `end`.
 */
export function getBusinessDaysBetween(start: Date, end: Date): number {
  const cursor = new Date(start);
  cursor.setUTCHours(0, 0, 0, 0);
  cursor.setUTCDate(cursor.getUTCDate() + 1);

  let count = 0;
  while (cursor <= end) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) {
      count += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return count;
}

export function getAdvisoryUrl(ghsaId: string): string {
  return `https://github.com/advisories/${encodeURIComponent(ghsaId)}`;
}

/**
 * When the advisory reached `pnpm audit`, which only reports reviewed
 * advisories. Ones imported from NVD can be reviewed weeks after publishing.
 */
async function fetchAdvisoryPublishedAt(ghsaId: string): Promise<Date> {
  const advisory = await getGitHubAdvisory(ghsaId);
  if (advisory.published_at == null) {
    throw new Error('Advisory has no publish date');
  }
  const publishedAt = new Date(advisory.published_at);
  if (advisory.github_reviewed_at == null) {
    return publishedAt;
  }
  const reviewedAt = new Date(advisory.github_reviewed_at);
  return reviewedAt > publishedAt ? reviewedAt : publishedAt;
}

type AdvisoryPublishDates = Readonly<{
  publishDates: ReadonlyMap<string, Date>;
  errors: ReadonlyArray<string>;
}>;

export async function fetchAdvisoryPublishDates(
  ghsaIds: ReadonlyArray<string>
): Promise<AdvisoryPublishDates> {
  const publishDates = new Map<string, Date>();
  const errors: Array<string> = [];

  await Promise.all(
    Array.from(new Set(ghsaIds), async ghsaId => {
      try {
        publishDates.set(ghsaId, await fetchAdvisoryPublishedAt(ghsaId));
      } catch (error) {
        errors.push(`${ghsaId}: ${error}`);
      }
    })
  );

  if (errors.length > 0) {
    // Shows up as an annotation on the workflow run
    console.log(
      `::warning title=GitHub advisory API::Couldn't get publish dates for ${errors.length} advisories`
    );
    console.warn(errors.join('\n'));
  }

  return { publishDates, errors };
}

function getMajorVersion(version: string): number | null {
  const match = version.match(/(\d+)\.\d+\.\d+/);
  return match?.[1] != null ? Number.parseInt(match[1], 10) : null;
}

/**
 * @param toRange e.g. `>=1.2.3`
 */
export function isMajorUpgrade(
  fromVersions: ReadonlyArray<string>,
  toRange: string | null
): boolean {
  const toMajor = toRange != null ? getMajorVersion(toRange) : null;
  if (toMajor == null) {
    return false;
  }
  return fromVersions.some(version => {
    const fromMajor = getMajorVersion(version);
    return fromMajor != null && toMajor > fromMajor;
  });
}
