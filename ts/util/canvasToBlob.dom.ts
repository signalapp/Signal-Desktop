// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { IMAGE_JPEG } from '../types/MIME.std.ts';
import type {
  CanvasToBlobRequestType,
  CanvasToBlobResponseType,
} from '../workers/canvasToBlob.std.ts';
import { explodePromise } from './explodePromise.std.ts';
import type { ExplodePromiseResultType } from './explodePromise.std.ts';

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, ExplodePromiseResultType<Blob>>();

function getWorker(): Worker {
  if (worker) {
    return worker;
  }

  const newWorker = new Worker('bundles/workers/canvasToBlob.js');
  newWorker.onmessage = ({ data }: MessageEvent<CanvasToBlobResponseType>) => {
    const request = pending.get(data.id);
    pending.delete(data.id);
    if ('blob' in data) {
      request?.resolve(data.blob);
    } else {
      request?.reject(
        new Error("Couldn't convert the canvas to a Blob", {
          cause: data.error,
        })
      );
    }
  };
  newWorker.onerror = () => {
    for (const { reject } of pending.values()) {
      reject(new Error('canvasToBlob: Worker failed'));
    }
    pending.clear();
    newWorker.terminate();
    worker = undefined;
  };

  worker = newWorker;
  return newWorker;
}

/**
 * Similar to [the built-in `toBlob` method][0], but returns a Promise and
 * encodes in a worker. On the main thread Chromium waits for idle time to encode
 * PNGs and JPEGs, which can take more than a second if the app is busy.
 *
 * [0]: https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob
 */
export async function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType = IMAGE_JPEG,
  quality?: number
): Promise<Blob> {
  const bitmap = await window.createImageBitmap(canvas);

  const id = nextId;
  nextId += 1;

  const request = explodePromise<Blob>();
  pending.set(id, request);
  getWorker().postMessage(
    { id, bitmap, mimeType, quality } satisfies CanvasToBlobRequestType,
    [bitmap]
  );
  return request.promise;
}
