// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { protocol } from 'electron';
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import z from 'zod';

import { createLogger } from '../ts/logging/log.std.ts';
import {
  SHARE_ATTACHMENT_SCHEME,
  type SharePickerItemsType,
} from '../ts/types/Share.std.ts';
import { safeParseUnknown } from '../ts/util/schemas.std.ts';

const log = createLogger('shareChannel');

// The App Group shared with the macOS share extension. This is the same group
// used by the Mac App Store build; direct-distribution builds can read the
// group container directly because they are not sandboxed.
const DEFAULT_APP_GROUP = 'U68MSDN6DR.org.whispersystems.signal-desktop';

const manifestItemSchema = z.object({
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  size: z.number().nonnegative(),
  path: z.string().min(1),
});

const manifestSchema = z.object({
  version: z.literal(1),
  items: z.array(manifestItemSchema),
});

const REQUEST_ID_REGEX = /^[a-zA-Z0-9-]{1,64}$/;
const RELATIVE_PATH_REGEX = /^[^/\\]+$/;

let initialized = false;
const indexedPaths = new Map<string, string>();

function getGroupContainerDir(): string {
  const groupId = process.env.SIGNAL_SHARE_APP_GROUP ?? DEFAULT_APP_GROUP;
  return join(homedir(), 'Library', 'Group Containers', groupId);
}

function getRequestDir(requestId: string): string {
  return join(getGroupContainerDir(), 'share', requestId);
}

function indexKey(requestId: string, index: number): string {
  return `${requestId}:${index}`;
}

export function initialize(): void {
  if (initialized) {
    return;
  }
  initialized = true;

  protocol.handle(SHARE_ATTACHMENT_SCHEME, handleShareAttachmentRequest);
}

export async function readSharedItems(
  requestId: string
): Promise<SharePickerItemsType | null> {
  if (!REQUEST_ID_REGEX.test(requestId)) {
    log.warn('readSharedItems: Invalid requestId', requestId);
    return null;
  }

  const requestDir = getRequestDir(requestId);
  const manifestPath = join(requestDir, 'manifest.json');

  let raw: string;
  try {
    raw = await readFile(manifestPath, { encoding: 'utf8' });
  } catch (error) {
    log.warn('readSharedItems: Failed to read manifest', error);
    return null;
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    log.warn('readSharedItems: Failed to parse manifest', error);
    return null;
  }

  const parsed = safeParseUnknown(manifestSchema, parsedJson);
  if (!parsed.success) {
    log.warn('readSharedItems: Invalid manifest', parsed.error.format());
    return null;
  }

  const items: Array<{ fileName: string; contentType: string; size: number }> =
    [];
  for (const [index, item] of parsed.data.items.entries()) {
    if (!RELATIVE_PATH_REGEX.test(item.path)) {
      log.warn('readSharedItems: Invalid item path', item.path);
      continue;
    }

    const absolutePath = join(requestDir, item.path);
    let actualSize: number;
    try {
      ({ size: actualSize } = await stat(absolutePath));
    } catch (error) {
      log.warn('readSharedItems: Failed to stat item', absolutePath, error);
      continue;
    }

    indexedPaths.set(indexKey(requestId, index), absolutePath);

    items.push({
      fileName: item.fileName,
      contentType: item.contentType,
      size: actualSize,
    });
  }

  if (items.length === 0) {
    log.warn('readSharedItems: No usable items for request', requestId);
    return null;
  }

  return { requestId, items };
}

async function handleShareAttachmentRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  if (url.host !== 'v1') {
    return new Response('Unknown host', { status: 404 });
  }

  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length !== 2) {
    return new Response('Invalid path', { status: 400 });
  }

  const [requestId, indexString] = parts;
  const index = Number(indexString);
  if (!Number.isInteger(index) || index < 0) {
    return new Response('Invalid index', { status: 400 });
  }

  const path = indexedPaths.get(indexKey(requestId, index));
  if (path == null) {
    return new Response('Not found', { status: 404 });
  }

  const fileName = path.split('/').at(-1) ?? 'shared-file';
  return new Response(Readable.toWeb(createReadStream(path)) as BodyInit, {
    status: 200,
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="${fileName}"`,
    },
  });
}
