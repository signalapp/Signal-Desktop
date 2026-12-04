// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { setTimeout as sleep } from 'node:timers/promises';
// oxlint-disable-next-line eslint/no-restricted-imports -- Type-only
import type { components } from '@octokit/openapi-types';

type GitHubSchemas = components['schemas'];
export type GitHubPullRequest = GitHubSchemas['pull-request-simple'];
export type GitHubIssue = GitHubSchemas['issue'];
type GitHubIssueComment = GitHubSchemas['issue-comment'];
type GitHubAdvisory = GitHubSchemas['global-advisory'];

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Before each retry */
const RETRY_DELAYS = [1 * SECOND, 5 * SECOND, 10 * SECOND, 30 * SECOND];
/** Across all attempts and retries of one request */
const MAX_RETRY_TIME = MINUTE;

const RETRIABLE_STATUS_CODES = new Set([408, 429, 500, 502, 503, 504]);

class FetchError extends Error {
  readonly #request: Request;
  readonly #response: Response | null;

  /**
   * @param response `null` when there was no response
   * @param details the response body, or why there was no response
   */
  constructor(request: Request, response: Response | null, details: string) {
    const { method, url } = request;
    const status =
      response != null ? `${response.status} ${response.statusText}` : 'failed';
    super(`${method} ${url} -> ${status}: ${details}`);
    this.#request = request;
    this.#response = response;
  }

  isRetryable() {
    // POSTs might have gone through
    if (this.#request.method === 'POST') {
      return false;
    }
    return (
      this.#response == null ||
      RETRIABLE_STATUS_CODES.has(this.#response.status)
    );
  }

  getRetryAfter(): number | null {
    if (this.#response == null) {
      return null;
    }

    const retryAfter = this.#response.headers.get('Retry-After');
    if (retryAfter != null) {
      return Number(retryAfter) * SECOND;
    }

    const remaining = this.#response.headers.get('x-ratelimit-remaining');
    if (remaining == null || Number(remaining) > 0) {
      return null;
    }

    const reset = this.#response.headers.get('x-ratelimit-reset');
    if (reset != null) {
      const timestamp = Number(reset) * SECOND;
      return Math.max(0, timestamp - Date.now());
    }

    return null;
  }
}

async function retryFetch<T>(doFetch: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + MAX_RETRY_TIME;

  async function next(retryCount: number): Promise<T> {
    try {
      return await doFetch();
    } catch (error) {
      if (!(error instanceof FetchError) || !error.isRetryable()) {
        throw error;
      }
      const defaultRetryDelay = RETRY_DELAYS[retryCount];
      if (defaultRetryDelay == null) {
        throw error;
      }
      const retryDelay = error.getRetryAfter() ?? defaultRetryDelay;
      const retryAt = Date.now() + retryDelay;
      if (retryAt > deadline) {
        throw error;
      }
      console.warn(
        `${error.message}, retrying in ${Math.ceil(retryDelay / SECOND)}s`
      );
      await sleep(retryDelay);
      return next(retryCount + 1);
    }
  }
  return next(0);
}

type FetchParams = {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  path: string;
  json?: unknown;
};

async function fetchGitHubApi(params: FetchParams): Promise<unknown> {
  const { method, path } = params;
  const url = new URL(path, 'https://api.github.com');

  const headers = new Headers({
    Accept: 'application/vnd.github+json',
    'User-Agent': 'signal-desktop-audit-deps',
  });
  const token = process.env.GITHUB_TOKEN ?? null;
  if (token != null) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let body: string | null;
  if (params.json != null) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(params.json);
  } else {
    body = null;
  }

  return retryFetch(async () => {
    const signal = AbortSignal.timeout(10 * SECOND);
    const init: RequestInit = { method, headers, signal };
    init.body = body;
    const request = new Request(url, init);
    let response: Response;
    try {
      response = await fetch(request);
    } catch (error) {
      throw new FetchError(request, null, `${error}`);
    }
    if (!response.ok) {
      throw new FetchError(request, response, await response.text());
    }
    return response.json();
  });
}

export async function getGitHubAdvisory(
  ghsaId: string
): Promise<GitHubAdvisory> {
  const result = await fetchGitHubApi({
    method: 'GET',
    path: `/advisories/${encodeURIComponent(ghsaId)}`,
  });
  return result as GitHubAdvisory;
}

/**
 * @param repo `owner/repo`
 * @param head `owner:branch`
 */
export async function getGitHubOpenPullRequests(
  repo: string,
  head: string
): Promise<ReadonlyArray<GitHubPullRequest>> {
  const query = new URLSearchParams({ state: 'open', head });
  const result = await fetchGitHubApi({
    method: 'GET',
    path: `/repos/${repo}/pulls?${query.toString()}`,
  });
  return result as ReadonlyArray<GitHubPullRequest>;
}

/**
 * @param repo `owner/repo`
 */
export async function createGitHubPullRequest(
  repo: string,
  pullRequest: Readonly<{
    title: string;
    head: string;
    base: string;
    body: string;
  }>
): Promise<GitHubPullRequest> {
  const result = await fetchGitHubApi({
    method: 'POST',
    path: `/repos/${repo}/pulls`,
    json: pullRequest,
  });
  return result as GitHubPullRequest;
}

/**
 * Pull requests are issues, so this labels them too.
 *
 * @param repo `owner/repo`
 */
export async function addGitHubIssueLabels(
  repo: string,
  number: number,
  labels: ReadonlyArray<string>
): Promise<void> {
  await fetchGitHubApi({
    method: 'POST',
    path: `/repos/${repo}/issues/${number}/labels`,
    json: { labels },
  });
}

/**
 * @param repo `owner/repo`
 */
export async function updateGitHubPullRequest(
  repo: string,
  number: number,
  changes: Readonly<{
    title?: string;
    body?: string;
    state?: 'open' | 'closed';
  }>
): Promise<void> {
  await fetchGitHubApi({
    method: 'PATCH',
    path: `/repos/${repo}/pulls/${number}`,
    json: changes,
  });
}

/**
 * @param repo `owner/repo`
 */
export async function getGitHubIssue(
  repo: string,
  number: number
): Promise<GitHubIssue> {
  const result = await fetchGitHubApi({
    method: 'GET',
    path: `/repos/${repo}/issues/${number}`,
  });
  return result as GitHubIssue;
}

/**
 * @param repo `owner/repo`
 * @param page 100 comments per page, oldest first
 */
export async function getGitHubIssueComments(
  repo: string,
  number: number,
  page: number
): Promise<ReadonlyArray<GitHubIssueComment>> {
  const query = new URLSearchParams({ per_page: '100', page: `${page}` });
  const result = await fetchGitHubApi({
    method: 'GET',
    path: `/repos/${repo}/issues/${number}/comments?${query.toString()}`,
  });
  return result as ReadonlyArray<GitHubIssueComment>;
}

/**
 * @param repo `owner/repo`
 */
export async function createGitHubIssueComment(
  repo: string,
  number: number,
  body: string
): Promise<void> {
  await fetchGitHubApi({
    method: 'POST',
    path: `/repos/${repo}/issues/${number}/comments`,
    json: { body },
  });
}

/**
 * @param repo `owner/repo`
 */
export async function updateGitHubIssueComment(
  repo: string,
  commentId: GitHubIssueComment['id'],
  body: string
): Promise<void> {
  await fetchGitHubApi({
    method: 'PATCH',
    path: `/repos/${repo}/issues/comments/${commentId}`,
    json: { body },
  });
}

/**
 * Includes pull requests with the label, they have `pull_request` set.
 *
 * @param repo `owner/repo`
 */
export async function getGitHubOpenIssues(
  repo: string,
  label: string
): Promise<ReadonlyArray<GitHubIssue>> {
  const query = new URLSearchParams({ state: 'open', labels: label });
  const result = await fetchGitHubApi({
    method: 'GET',
    path: `/repos/${repo}/issues?${query.toString()}`,
  });
  return result as ReadonlyArray<GitHubIssue>;
}

/**
 * @param repo `owner/repo`
 */
export async function createGitHubIssue(
  repo: string,
  issue: Readonly<{
    title: string;
    body: string;
    labels: ReadonlyArray<string>;
  }>
): Promise<void> {
  await fetchGitHubApi({
    method: 'POST',
    path: `/repos/${repo}/issues`,
    json: issue,
  });
}

/**
 * @param repo `owner/repo`
 */
export async function updateGitHubIssue(
  repo: string,
  number: number,
  changes: Readonly<{
    title?: string;
    body?: string;
    state?: 'open' | 'closed';
  }>
): Promise<void> {
  await fetchGitHubApi({
    method: 'PATCH',
    path: `/repos/${repo}/issues/${number}`,
    json: changes,
  });
}

/**
 * @param repo `owner/repo`
 */
export async function getGitHubCollaboratorPermission(
  repo: string,
  username: string
): Promise<GitHubSchemas['repository-collaborator-permission']> {
  const result = await fetchGitHubApi({
    method: 'GET',
    path: `/repos/${repo}/collaborators/${encodeURIComponent(username)}/permission`,
  });
  return result as GitHubSchemas['repository-collaborator-permission'];
}

/**
 * @param repo `owner/repo`
 */
export async function createGitHubIssueCommentReaction(
  repo: string,
  commentId: GitHubIssueComment['id'],
  content: 'eyes' | '+1' | '-1'
): Promise<void> {
  await fetchGitHubApi({
    method: 'POST',
    path: `/repos/${repo}/issues/comments/${commentId}/reactions`,
    json: { content },
  });
}
