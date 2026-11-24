// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { getAppRootDir } from '../util/appRootDir.main.ts';

export type WrappedWorkerRequest = {
  readonly uuid: string;
  readonly data: Uint8Array<ArrayBuffer>;
};

export type WrappedWorkerResponse = Readonly<
  {
    uuid: string;
  } & (
    | {
        error: string;
        response: undefined;
      }
    | {
        error: undefined;
        response: Buffer<ArrayBuffer>;
      }
  )
>;

export function getHeicConverter(): (
  uuid: string,
  data: Uint8Array<ArrayBuffer>
) => Promise<Buffer<ArrayBuffer>> {
  const scriptDir = join(getAppRootDir(), 'bundles', 'workers', 'heic.js');
  const worker = new Worker(scriptDir);

  const ResponseMap = new Map<
    string,
    (response: WrappedWorkerResponse) => void
  >();

  worker.on('message', (wrappedResponse: WrappedWorkerResponse) => {
    const { uuid } = wrappedResponse;

    const resolve = ResponseMap.get(uuid);
    if (!resolve) {
      throw new Error(`Cannot find resolver for ${uuid}`);
    }

    resolve(wrappedResponse);
  });

  return async (uuid, data) => {
    const wrappedRequest: WrappedWorkerRequest = {
      uuid,
      data,
    };

    const promise = new Promise<WrappedWorkerResponse>(resolve => {
      ResponseMap.set(uuid, resolve);
    });

    worker.postMessage(wrappedRequest);

    const result = await promise;
    if (result.error != null) {
      throw new Error(result.error);
    }
    return result.response;
  };
}
