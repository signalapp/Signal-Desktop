// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { Transform } from 'node:stream';
import { Buffer } from 'node:buffer';

import { missingCaseError } from './missingCaseError.std.ts';

const PNG_SIGNATURE = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const ACTL_TYPE = new Uint8Array([0x61, 0x63, 0x54, 0x4c]);
const ACTL_THUMBNAIL_DATA_AND_CRC = new Uint8Array([
  0x00,
  0x00,
  0x00,
  0x01, // num_frames
  0x00,
  0x00,
  0x00,
  0x01, // num_plays
  0xc3,
  0x2a,
  0xd9,
  0x36, // crc of ACTL_TYPE and 8 bytes above,
  // computed with 'crc' package
]);
const FCTL_TYPE = new Uint8Array([0x66, 0x63, 0x54, 0x4c]);

const CHUNK_SIZE = 16 * 1024;

type StateType = {
  length: number;
} & (
  | {
      type: 'signature';
    }
  | {
      type: 'length';
    }
  | {
      type: 'type';
      chunkLength: number;
    }
  | {
      type: 'actl';
    }
  | {
      type: 'fctl';
    }
  | {
      type: 'data';
      remaining: number;
    }
  | {
      type: 'crc';
    }
  | {
      type: 'passthrough';
    }
);

export class APNGThumbnailStream extends Transform {
  #state: StateType = {
    type: 'signature',
    length: PNG_SIGNATURE.byteLength,
  };
  #buffer = Buffer.alloc(0);
  #duration = 0;

  public get duration(): number {
    return this.#duration;
  }

  override _transform(
    chunk: Buffer<ArrayBuffer>,
    _encoding: BufferEncoding,
    done: (error?: Error) => void
  ): void {
    if (this.#buffer.byteLength === 0) {
      // To make passthrough a no-op transform without any allocations
      this.#buffer = chunk;
    } else {
      this.#buffer = Buffer.concat([this.#buffer, chunk]);
    }

    // oxlint-disable-next-line no-constant-condition
    while (true) {
      // Not enough bytes
      if (
        this.#buffer.byteLength === 0 ||
        this.#buffer.byteLength < this.#state.length
      ) {
        break;
      }

      const data = this.#buffer.subarray(0, this.#state.length);
      this.#buffer = this.#buffer.subarray(this.#state.length);

      switch (this.#state.type) {
        case 'signature':
          if (data.equals(PNG_SIGNATURE)) {
            this.#state = { type: 'length', length: 4 };
          } else {
            this.#state = { type: 'passthrough', length: 0 };
          }
          this.push(data);
          break;
        case 'length':
          this.#state = {
            type: 'type',
            length: 4,
            chunkLength: data.readUInt32BE(0),
          };
          this.push(data);
          break;
        case 'type':
          if (data.equals(ACTL_TYPE) && this.#state.chunkLength === 8) {
            // Get both data and crc
            this.#state = { type: 'actl', length: 12 };
            this.push(data);
            break;
          }

          if (data.equals(FCTL_TYPE) && this.#state.chunkLength === 26) {
            this.#state = { type: 'fctl', length: 26 };
            this.push(data);
            break;
          }

          this.#state = {
            type: 'data',
            length: Math.min(CHUNK_SIZE, this.#state.chunkLength),
            remaining: this.#state.chunkLength,
          };
          this.push(data);
          break;
        case 'data':
          this.push(data);
          this.#state.remaining -= data.byteLength;
          this.#state.length = Math.min(CHUNK_SIZE, this.#state.remaining);
          if (this.#state.remaining === 0) {
            this.#state = { type: 'crc', length: 4 };
          }
          break;
        case 'crc':
          this.push(data);
          // Next block
          this.#state = { type: 'length', length: 4 };
          break;
        case 'actl':
          this.push(ACTL_THUMBNAIL_DATA_AND_CRC);
          // Next block
          this.#state = { type: 'length', length: 4 };
          break;
        case 'fctl': {
          const num = data.readUInt16BE(20);
          const denum = data.readUInt16BE(22) || 100;
          // See https://chromium.googlesource.com/chromium/src/+/refs/heads/main/third_party/blink/renderer/platform/graphics/deferred_image_decoder.cc#306
          let frameDuration = num / denum;
          if (frameDuration <= 0.01) {
            frameDuration = 0.1;
          }
          this.#duration += frameDuration;
          this.push(data);
          this.#state = { type: 'crc', length: 4 };
          break;
        }
        case 'passthrough':
          // No getting out of this state
          this.push(this.#buffer);
          this.#buffer = Buffer.alloc(0);
          break;
        default:
          done(missingCaseError(this.#state));
          return;
      }
    }
    done();
  }

  override _flush(callback: (error?: Error) => void): void {
    this.push(this.#buffer);
    callback();
  }
}
