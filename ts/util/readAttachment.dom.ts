// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

type OptionsType = Readonly<{
  path: string;
  localKey: string;
  size: number;
  sink: WritableStream;
}>;

export async function readAttachment({
  path,
  localKey,
  size,
  sink,
}: OptionsType): Promise<void> {
  const url = new URL('attachment://v2/');
  url.pathname = path;
  url.searchParams.set('key', localKey);
  url.searchParams.set('size', String(size));

  let res: Response;
  try {
    res = await window.fetch(url);
  } catch (error) {
    try {
      await sink.abort(error.message ?? 'Fetch failed');
    } catch {
      // Ignored
    }
    return;
  }

  if (!res.ok) {
    try {
      await sink.abort('Failed to fetch attachment');
    } catch {
      // Ignored
    }
    return;
  }

  if (res.body == null) {
    try {
      await sink.abort('Missing attachment body');
    } catch {
      // Ignored
    }
    return;
  }

  await res.body.pipeTo(sink);
}
