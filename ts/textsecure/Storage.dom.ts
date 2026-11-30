// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type {
  StorageAccessType as Access,
  StorageInterface,
} from '../types/Storage.d.ts';
import { User } from './storage/User.std.ts';
import { Blocked } from './storage/Blocked.std.ts';

import type { DataReader, DataWriter } from '../sql/Client.dom.ts';
import { createLogger } from '../logging/log.std.ts';

const log = createLogger('Storage');

export const DEFAULT_AUTO_DOWNLOAD_ATTACHMENT = {
  photos: true,
  videos: true,
  audio: true,
  documents: true,
};

type FetchOptionsType = Readonly<{
  DataReader: Pick<typeof DataReader, 'getAllItems'>;
  DataWriter: Pick<typeof DataWriter, 'createOrUpdateItem' | 'removeItemById'>;
}>;

export class Storage implements StorageInterface {
  public readonly user: User;

  public readonly blocked: Blocked;

  #sql: FetchOptionsType | undefined;
  #ready = false;
  #readyCallbacks: Array<() => void> = [];
  #items: Partial<Access> = Object.create(null);

  constructor() {
    this.user = new User(this);
    this.blocked = new Blocked(this);
  }

  // `StorageInterface` implementation

  public get<K extends keyof Access, V extends Access[K]>(
    key: K
  ): V | undefined;

  public get<K extends keyof Access>(
    key: K,
    defaultValue: Exclude<Access[K], undefined>
  ): Exclude<Access[K], undefined>;

  public get<K extends keyof Access>(
    key: K,
    defaultValue?: Access[K]
  ): Access[K] | undefined {
    if (!this.#ready) {
      log.error('Called storage.get before storage is ready. key:', key);
    }

    const item = this.#items[key];
    if (item === undefined) {
      return defaultValue;
    }

    return item;
  }

  public async put<K extends keyof Access>(
    key: K,
    value: Access[K]
  ): Promise<void> {
    if (!this.#ready) {
      log.error('Called storage.put before storage is ready. key:', key);
    }
    if (this.#sql == null) {
      throw new Error('Call fetch() first');
    }

    this.#items[key] = value;
    window.reduxActions?.items.putItemExternal(key, value);
    await this.#sql.DataWriter.createOrUpdateItem({ id: key, value });
  }

  public async remove<K extends keyof Access>(key: K): Promise<void> {
    if (!this.#ready) {
      log.error('Called storage.remove before storage is ready. key:', key);
    }
    if (this.#sql == null) {
      throw new Error('Call fetch() first');
    }

    delete this.#items[key];
    await this.#sql.DataWriter.removeItemById(key);

    window.reduxActions?.items.removeItemExternal(key);
  }

  // Regular methods

  public onready(callback: () => void): void {
    if (this.#ready) {
      callback();
    } else {
      this.#readyCallbacks.push(callback);
    }
  }

  public async fetch(options: FetchOptionsType): Promise<void> {
    this.#sql = options;
    this.reset();

    Object.assign(this.#items, await options.DataReader.getAllItems());

    this.#ready = true;

    this.blocked.load();
    this.#callListeners();
  }

  public reset(): void {
    this.#ready = false;
    this.#items = Object.create(null);
    this.blocked.reset();
  }

  public getItemsState(): Partial<Access> {
    if (!this.#ready) {
      log.error('Called getItemsState before storage is ready');
    }

    log.info('getItemsState: now preparing copy of items...');

    const state = Object.create(null);

    const items = this.#items;
    const allKeys = Object.keys(items) as Array<keyof typeof items>;

    for (const key of allKeys) {
      state[key] = items[key];
    }

    return state;
  }

  #callListeners(): void {
    if (!this.#ready) {
      return;
    }
    const callbacks = this.#readyCallbacks;
    this.#readyCallbacks = [];
    callbacks.forEach(callback => callback());
  }
}

export const itemStorage = new Storage();
