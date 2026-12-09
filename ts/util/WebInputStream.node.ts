// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { InputStream } from '@signalapp/libsignal-client/dist/io.js';
import { concatenate } from '../Bytes.std.ts';

const SKIP_CHUNK_SIZE = 64 * 1024;

export class WebInputStream extends InputStream {
  readonly #reader: ReadableStreamDefaultReader;
  #buffer = new Uint8Array(0);

  constructor(stream: ReadableStream) {
    super();
    this.#reader = stream.getReader();
  }

  public override async read(amount: number): Promise<Uint8Array<ArrayBuffer>> {
    let isEnded = false;

    // oxlint-disable-next-line no-constant-condition
    while (true) {
      const remaining = amount - this.#buffer.length;
      if (remaining <= 0 || isEnded) {
        const result = this.#buffer.subarray(0, amount);
        this.#buffer = this.#buffer.subarray(amount);
        return result;
      }

      // oxlint-disable-next-line no-await-in-loop
      const { value: chunk, done } = await this.#reader.read();
      isEnded = done;
      if (chunk != null) {
        this.#buffer = concatenate([this.#buffer, chunk]);
      }
    }
  }

  public override async skip(amount: number): Promise<void> {
    for (let read = 0; read < amount; read += SKIP_CHUNK_SIZE) {
      // Read, but discard the result
      // oxlint-disable-next-line no-await-in-loop
      await this.read(Math.min(SKIP_CHUNK_SIZE, amount - read));
    }
  }

  public override async close(): Promise<void> {
    await super.close();

    await this.#reader.cancel('Closed');
  }
}
