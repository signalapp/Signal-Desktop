// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { formatCommand, parseCommands } from './commands.mts';
import {
  createGitHubIssueCommentReaction,
  getGitHubCollaboratorPermission,
} from './github.mts';
import {
  BRANCH,
  PnpmCommandError,
  REMOTE_BRANCH,
  REPO_ROOT,
  WORKSPACES,
  appendGitHubOutputs,
  assert,
  getAutofixPullRequest,
  getIgnoredGhsas,
  getOverrides,
  git,
  hasCommitsFromOtherPeople,
  hasRemoteBranch,
  isEntryForModule,
  restoreWorkspace,
  runAudit,
  runAuditWithoutIgnores,
  runPnpm,
  setIgnoredGhsas,
  setProjectConfig,
} from './utils.mts';

import type { Command } from './commands.mts';
import type { Advisory, Workspace } from './utils.mts';

const { values: args } = parseArgs({
  options: {
    // Still commits locally and reads from GitHub, but doesn't react to the comment
    'dry-run': { type: 'boolean', default: false },
  },
});

const dryRun = args['dry-run'];

const {
  GITHUB_EVENT_NAME,
  GITHUB_EVENT_PATH,
  GITHUB_OUTPUT,
  GITHUB_REPOSITORY,
  GITHUB_REPOSITORY_OWNER,
} = process.env;
assert(GITHUB_REPOSITORY != null, 'Missing GITHUB_REPOSITORY');
assert(GITHUB_REPOSITORY_OWNER != null, 'Missing GITHUB_REPOSITORY_OWNER');
const repo = GITHUB_REPOSITORY;

type CommandComment = Readonly<{
  id: number;
  login: string;
  issueNumber: number;
  commands: ReadonlyArray<Command>;
  errors: ReadonlyArray<string>;
}>;

type WorkspaceCommand = Command &
  Readonly<{
    workspace: Workspace;
  }>;

type CommandResult = Readonly<{
  status: 'applied' | 'unchanged' | 'failed';
  text: string;
  message: string;
}>;

class CommandError extends Error {}

const VERSION_RANGE = /^[\w\s.^~<>=|*+-]+$/;

async function readCommandComment(): Promise<CommandComment | null> {
  if (GITHUB_EVENT_NAME !== 'issue_comment' || GITHUB_EVENT_PATH == null) {
    return null;
  }

  const event = JSON.parse(await readFile(GITHUB_EVENT_PATH, 'utf8'));
  const { comment, issue } = event;
  const { commands, errors } = parseCommands(comment.body);
  if (commands.length === 0 && errors.length === 0) {
    return null;
  }

  if (!dryRun) {
    await createGitHubIssueCommentReaction(repo, comment.id, 'eyes');
  }

  const base = {
    id: comment.id,
    login: comment.user.login,
    issueNumber: issue.number,
  };

  const { permission } = await getGitHubCollaboratorPermission(
    repo,
    comment.user.login
  );
  if (permission !== 'admin' && permission !== 'write') {
    return {
      ...base,
      commands: [],
      errors: [`${comment.user.login} needs write access to run commands`],
    };
  }

  return { ...base, commands, errors };
}

const advisoryCache = new Map<Workspace, ReadonlyArray<Advisory>>();

async function getAllAdvisories(
  workspace: Workspace
): Promise<ReadonlyArray<Advisory>> {
  const cached = advisoryCache.get(workspace);
  if (cached != null) {
    return cached;
  }
  const advisories = await runAuditWithoutIgnores(workspace);
  advisoryCache.set(workspace, advisories);
  return advisories;
}

async function findAdvisory(
  workspace: Workspace,
  ghsaId: string
): Promise<Advisory> {
  const advisories = await getAllAdvisories(workspace);
  const advisory = advisories.find(candidate => candidate.ghsaId === ghsaId);
  if (advisory == null) {
    throw new CommandError(`it isn't reported in \`${workspace.label}\``);
  }
  return advisory;
}

async function isCommandForWorkspace(
  command: Command,
  workspace: Workspace
): Promise<boolean> {
  if (command.name === 'unignore') {
    const ignored = await getIgnoredGhsas(workspace);
    return ignored.includes(command.ghsaId);
  }
  const advisories = await getAllAdvisories(workspace);
  return advisories.some(advisory => advisory.ghsaId === command.ghsaId);
}

async function getCommandWorkspaces(
  command: Command
): Promise<ReadonlyArray<Workspace>> {
  if (command.workspace != null) {
    return [command.workspace];
  }
  const workspaces: Array<Workspace> = [];
  for (const workspace of WORKSPACES) {
    // oxlint-disable-next-line no-await-in-loop
    if (await isCommandForWorkspace(command, workspace)) {
      workspaces.push(workspace);
    }
  }
  return workspaces;
}

async function addIgnoreComment(
  workspace: Workspace,
  ghsaId: string,
  comment: string
): Promise<void> {
  const path = join(workspace.dir, 'pnpm-workspace.yaml');
  const text = await readFile(path, 'utf8');
  const entry = new RegExp(`^(\\s*- )'?${ghsaId}'?[ \\t]*$`, 'm');
  // Comments can't span lines
  const singleLine = comment.replaceAll(/\s+/g, ' ');
  await writeFile(
    path,
    text.replace(entry, (_match, prefix) => {
      return `${prefix}${ghsaId} # ${singleLine}`;
    })
  );
}

type ConfigSnapshot = Readonly<{
  text: string;
  ignored: ReadonlyArray<string>;
  overrides: Readonly<Record<string, string>>;
}>;

async function readConfigAt(
  workspace: Workspace,
  ref: string
): Promise<ConfigSnapshot> {
  const path = relative(REPO_ROOT, join(workspace.dir, 'pnpm-workspace.yaml'));
  const { stdout: text } = await git(['show', `${ref}:${path}`]);
  const dir = await mkdtemp(join(tmpdir(), 'audit-deps-'));
  try {
    await writeFile(join(dir, 'pnpm-workspace.yaml'), text);
    const snapshot = { ...workspace, dir };
    const ignored = await getIgnoredGhsas(snapshot);
    const overrides = await getOverrides(snapshot);
    return { text, ignored, overrides };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Re-applies the ignores and overrides the open PR changed, onto `main`.
 * Overrides are only kept while `main` still has an advisory for the package.
 *
 * @param base the commit the PR was built on
 * @returns whether anything changed
 */
async function carryDecisions(
  workspace: Workspace,
  base: string
): Promise<boolean> {
  const before = await readConfigAt(workspace, base);
  const after = await readConfigAt(workspace, REMOTE_BRANCH);

  const ignored = await getIgnoredGhsas(workspace);
  const added = after.ignored.filter(id => {
    return !before.ignored.includes(id) && !ignored.includes(id);
  });
  const removed = before.ignored.filter(id => !after.ignored.includes(id));
  const nextIgnored = [
    ...ignored.filter(id => !removed.includes(id)),
    ...added,
  ];
  let changed = false;
  if (added.length > 0 || nextIgnored.length !== ignored.length) {
    await setIgnoredGhsas(workspace, nextIgnored);
    for (const ghsaId of added) {
      const entry = new RegExp(`^\\s*- '?${ghsaId}'?\\s*#\\s*(.+)$`, 'm');
      const comment = after.text.match(entry)?.[1] ?? null;
      if (comment != null) {
        // oxlint-disable-next-line no-await-in-loop
        await addIgnoreComment(workspace, ghsaId, comment);
      }
    }
    changed = true;
  }

  const advisories = await getAllAdvisories(workspace);
  const overrides = await getOverrides(workspace);
  const nextOverrides: Record<string, string> = { ...overrides };
  let overridesChanged = false;
  for (const [key, value] of Object.entries(after.overrides)) {
    const isFromPr = before.overrides[key] !== value;
    // Not git, URL, `file:` or `npm:` sources, which install would fetch
    const isVersionRange = VERSION_RANGE.test(value);
    const isNeeded = advisories.some(advisory => {
      return isEntryForModule(key, advisory.moduleName);
    });
    if (isFromPr && isVersionRange && isNeeded && overrides[key] !== value) {
      nextOverrides[key] = value;
      overridesChanged = true;
    }
  }
  if (overridesChanged) {
    await setProjectConfig(workspace, 'overrides', nextOverrides);
    await runPnpmForCommand(workspace, ['install', '--no-frozen-lockfile']);
    advisoryCache.delete(workspace);
    changed = true;
  }
  return changed;
}

/**
 * @returns the commit subject, `null` when nothing changed
 */
async function applyIgnore(command: WorkspaceCommand): Promise<string | null> {
  const { workspace, ghsaId, reason } = command;
  const advisory = await findAdvisory(workspace, ghsaId);
  const ignored = await getIgnoredGhsas(workspace);
  if (ignored.includes(ghsaId)) {
    return null;
  }
  await setIgnoredGhsas(workspace, [...ignored, ghsaId]);
  const comment =
    reason != null ? `${advisory.moduleName} (${reason})` : advisory.moduleName;
  await addIgnoreComment(workspace, ghsaId, comment);
  return `Ignore ${advisory.moduleName} advisory in ${workspace.label}`;
}

async function applyUnignore(
  command: WorkspaceCommand
): Promise<string | null> {
  const { workspace, ghsaId } = command;
  const ignored = await getIgnoredGhsas(workspace);
  if (!ignored.includes(ghsaId)) {
    return null;
  }
  await setIgnoredGhsas(
    workspace,
    ignored.filter(id => id !== ghsaId)
  );
  return `Stop ignoring ${ghsaId} in ${workspace.label}`;
}

async function runPnpmForCommand(
  workspace: Workspace,
  pnpmArgs: ReadonlyArray<string>
): Promise<void> {
  try {
    await runPnpm(workspace, pnpmArgs);
  } catch (error) {
    if (!(error instanceof PnpmCommandError)) {
      throw error;
    }
    const hint = error.isPatchFailure
      ? ', its patch needs to be recreated by hand'
      : '';
    throw new CommandError(`${error.message}${hint}`);
  }
}

async function applyOverride(
  command: WorkspaceCommand
): Promise<string | null> {
  const { workspace, ghsaId } = command;
  const advisory = await findAdvisory(workspace, ghsaId);
  if ((await getIgnoredGhsas(workspace)).includes(ghsaId)) {
    throw new CommandError('it is ignored, `!unignore` it first');
  }
  if (advisory.patchedVersions == null) {
    throw new CommandError('it has no fixed version');
  }

  const before = await getOverrides(workspace);
  // Writes overrides for every fixable advisory, only this one's are kept
  await runPnpmForCommand(workspace, ['audit', '--fix=override']);
  const after = await getOverrides(workspace);

  const overrides: Record<string, string> = { ...before };
  let added = false;
  for (const [key, value] of Object.entries(after)) {
    if (
      !Object.hasOwn(before, key) &&
      isEntryForModule(key, advisory.moduleName)
    ) {
      overrides[key] = value;
      added = true;
    }
  }
  if (!added) {
    throw new CommandError(
      "`pnpm audit --fix=override` didn't add an override for it"
    );
  }
  await setProjectConfig(workspace, 'overrides', overrides);
  // Frozen by default in CI
  await runPnpmForCommand(workspace, ['install', '--no-frozen-lockfile']);
  advisoryCache.delete(workspace);

  const remaining = await runAudit(workspace);
  if (remaining.some(candidate => candidate.ghsaId === ghsaId)) {
    throw new CommandError('it is still reported after the override');
  }
  return `Override ${advisory.moduleName} in ${workspace.label}`;
}

async function applyWorkspaceCommand(
  command: WorkspaceCommand
): Promise<CommandResult> {
  const text = formatCommand(command);

  let subject: string | null;
  try {
    if (command.name === 'ignore') {
      subject = await applyIgnore(command);
    } else if (command.name === 'unignore') {
      subject = await applyUnignore(command);
    } else {
      subject = await applyOverride(command);
    }
  } catch (error) {
    // Undo a half-applied command, earlier ones are committed
    await discardWorkspaceChanges(command.workspace);
    if (!(error instanceof CommandError)) {
      throw error;
    }
    return { status: 'failed', text, message: error.message };
  }

  const { code } = await git(['diff', '--quiet', 'HEAD'], {
    allowFailure: true,
  });
  if (subject == null || code === 0) {
    return { status: 'unchanged', text, message: 'already done' };
  }

  await commit(subject);
  return { status: 'applied', text, message: subject };
}

async function discardWorkspaceChanges(workspace: Workspace): Promise<void> {
  await restoreWorkspace(workspace);
  advisoryCache.delete(workspace);
}

/**
 * Local commits, so a failed fix can be undone with `git checkout HEAD`.
 * `publish.mts` squashes them into one.
 */
async function commit(message: string): Promise<void> {
  await git(['add', '--update']);
  await git(['commit', '-m', message]);
}

async function writeOutputs(
  outputs: Readonly<Record<string, string>>
): Promise<void> {
  if (GITHUB_OUTPUT != null) {
    await appendGitHubOutputs(GITHUB_OUTPUT, outputs);
    return;
  }
  for (const [key, value] of Object.entries(outputs)) {
    console.log(`--- ${key} ---\n${value}`);
  }
}

const STATUS_ICONS = { applied: '✅', unchanged: '➖', failed: '❌' };

function renderResult(result: CommandResult): string {
  return `- ${STATUS_ICONS[result.status]} \`${result.text}\`: ${result.message}\n`;
}

const commandComment = await readCommandComment();

const pr = await getAutofixPullRequest(repo, GITHUB_REPOSITORY_OWNER);
const hasOpenPr = pr != null && (await hasRemoteBranch());
const blocked = hasOpenPr && (await hasCommitsFromOtherPeople());

if (hasOpenPr && !blocked) {
  const { stdout } = await git(['merge-base', 'HEAD', REMOTE_BRANCH]);
  const base = stdout.trim();
  for (const workspace of WORKSPACES) {
    try {
      // oxlint-disable-next-line no-await-in-loop
      if (await carryDecisions(workspace, base)) {
        // oxlint-disable-next-line no-await-in-loop
        await commit(
          `Keep decisions from the pull request in ${workspace.label}`
        );
      }
    } catch (error) {
      if (!(error instanceof CommandError)) {
        throw error;
      }
      console.log(
        `::warning title=Pull request decisions::Dropped them in ${workspace.label}: ${error.message}`
      );
      // oxlint-disable-next-line no-await-in-loop
      await discardWorkspaceChanges(workspace);
    }
  }
}

const commentCommands: Array<WorkspaceCommand> = [];
const commentErrors: Array<string> = [...(commandComment?.errors ?? [])];
if (commandComment != null && blocked) {
  commentErrors.push(
    `\`${BRANCH}\` has commits from other people, so it isn't updated anymore. Merge or close its pull request first.`
  );
} else if (commandComment != null) {
  for (const command of commandComment.commands) {
    // oxlint-disable-next-line no-await-in-loop
    const workspaces = await getCommandWorkspaces(command);
    if (workspaces.length === 0) {
      const state = command.name === 'unignore' ? 'ignored' : 'reported';
      commentErrors.push(
        `\`${formatCommand(command)}\`: ${command.ghsaId} isn't ${state} in any workspace`
      );
    }
    for (const workspace of workspaces) {
      commentCommands.push({ ...command, workspace });
    }
  }
}

const commentResults: Array<CommandResult> = [];
for (const command of commentCommands) {
  // oxlint-disable-next-line no-await-in-loop
  const result = await applyWorkspaceCommand(command);
  console.log(`${result.status}: ${result.text} (${result.message})`);
  commentResults.push(result);
}

let reply = '';
if (commandComment != null) {
  for (const result of commentResults) {
    reply += renderResult(result);
  }
  for (const error of commentErrors) {
    reply += `- ❌ ${error}\n`;
  }
}

const replyFailed =
  commentErrors.length > 0 ||
  commentResults.some(result => result.status === 'failed');

await writeOutputs({
  reply,
  'reply-failed': `${replyFailed}`,
  'reply-to': commandComment != null ? `${commandComment.issueNumber}` : '',
  'reply-comment-id': commandComment != null ? `${commandComment.id}` : '',
});
