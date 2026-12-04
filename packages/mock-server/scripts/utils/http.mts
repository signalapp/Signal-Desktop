// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

async function baseFetch(url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url}: ${response.status} ${response.statusText}`);
  }
  return response;
}

export async function fetchJson(url: string): Promise<unknown> {
  const response = await baseFetch(url);
  return response.json();
}

export async function fetchText(url: string): Promise<string> {
  const response = await baseFetch(url);
  return response.text();
}
