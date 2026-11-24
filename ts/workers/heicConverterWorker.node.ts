// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import heicConvert from 'heic-convert';
import { parentPort } from 'node:worker_threads';

import type {
  WrappedWorkerRequest,
  WrappedWorkerResponse,
} from './heicConverterMain.main.ts';

if (!parentPort) {
  throw new Error('Must run as a worker thread');
}

const port = parentPort;

port.on('message', async ({ uuid, data }: WrappedWorkerRequest) => {
  try {
    const buf = await heicConvert({
      buffer: new Uint8Array(data),
      format: 'JPEG',
      quality: 0.75,
    });

    port.postMessage({
      uuid,
      error: undefined,
      response: buf,
    } satisfies WrappedWorkerResponse);
  } catch (error) {
    port.postMessage({
      uuid,
      error,
      response: undefined,
    } satisfies WrappedWorkerResponse);
  }
});
