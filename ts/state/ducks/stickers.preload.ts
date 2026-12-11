// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import lodash, { type Dictionary } from 'lodash';
import type { ReadonlyDeep } from 'type-fest';
import type {
  StickerPackStatusType,
  StickerType as StickerDBType,
  StickerPackType as StickerPackDBType,
} from '../../sql/Interface.std.ts';
import { DataReader, DataWriter } from '../../sql/Client.dom.ts';
import type {
  ActionSourceType,
  StickerReferenceType,
  StickerManagerTabType,
  HiddenStickerPackType,
} from '../../types/Stickers.preload.ts';
import {
  downloadStickerPack as externalDownloadStickerPack,
  getInstalledFavoriteStickersForRedux,
  maybeDeletePack,
} from '../../types/Stickers.preload.ts';
import { drop } from '../../util/drop.std.ts';
import { runStorageServiceUploadJob } from '../../services/storage.preload.ts';
import { sendStickerPackSync } from '../../shims/textsecure.preload.ts';
import { ERASE_STORAGE_SERVICE } from './user.preload.ts';
import type { EraseStorageServiceStateAction } from './user.preload.ts';
import { noopAction, type NoopActionType } from './noop.std.ts';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';
import { strictAssert } from '../../util/assert.std.ts';
import type { Emoji } from '@signalapp/emoji';
import { getFavorites, getPacks } from '../selectors/stickers.std.ts';
import type { AsyncStateThunk } from '../types.std.ts';
import { createLogger } from '../../logging/log.std.ts';
import {
  MAX_FAVORITE_STICKERS,
  redactPackId,
} from '../../util/Stickers.std.ts';
import {
  uninstallFavoriteSticker,
  installFavoriteSticker,
  maybeUnhideStickerPack,
} from '../../util/stickers.preload.ts';
import { showToast, type ShowToastActionType } from './toast.dom.ts';
import { ToastType } from '../../types/Toast.std.ts';

const log = createLogger('ducks/stickers');

const { omit, reject } = lodash;

const { getRecentStickers } = DataReader;
const { updateStickerLastUsed } = DataWriter;

const packInstallFailedListeners = new Set<() => void>();

export function onStickerPackInstallFailed(listener: () => void): () => void {
  packInstallFailedListeners.add(listener);
  return () => {
    packInstallFailedListeners.delete(listener);
  };
}

function notifyStickerPackInstallFailed(): void {
  for (const listener of packInstallFailedListeners) {
    listener();
  }
}

// State

export type StickersStateType = ReadonlyDeep<{
  installedPack: string | null;
  packs: Dictionary<StickerPackDBType>;
  recentStickers: Array<StickerReferenceType>;
  favoriteStickers: Array<StickerReferenceType>;
  blessedPacks: Dictionary<boolean>;
  hiddenPackIds: Array<string>;
  stickerManagerTab: StickerManagerTabType;
}>;

// These are for the React components

export type StickerType = ReadonlyDeep<{
  id: number;
  packId: string;
  emoji?: Emoji.Variant;
  url: string;
}>;

export type StickerPackType = ReadonlyDeep<{
  id: string;
  key: string;
  title: string;
  author: string;
  isBlessed: boolean;
  cover?: StickerType;
  lastUsed?: number;
  attemptedStatus?: 'downloaded' | 'installed' | 'ephemeral' | 'known';
  status: StickerPackStatusType;
  stickers: Array<StickerType>;
  stickerCount: number;
}>;

// Actions

type StickerPackAddedAction = ReadonlyDeep<{
  type: 'stickers/STICKER_PACK_ADDED';
  payload: StickerPackDBType;
}>;

type StickerAddedAction = ReadonlyDeep<{
  type: 'stickers/STICKER_ADDED';
  payload: StickerDBType;
}>;

type InstallStickerPackPayloadType = ReadonlyDeep<{
  packId: string;
  actionSource: ActionSourceType;
  status: 'installed';
  installedAt: number;
  position: number | undefined;
  recentStickers: Array<StickerReferenceType>;
}>;
type InstallStickerPackAction = ReadonlyDeep<{
  type: 'stickers/INSTALL_STICKER_PACK';
  payload: Promise<InstallStickerPackPayloadType>;
}>;
type InstallStickerPackFulfilledAction = ReadonlyDeep<{
  type: 'stickers/INSTALL_STICKER_PACK_FULFILLED';
  payload: InstallStickerPackPayloadType;
}>;
type ClearInstalledStickerPackAction = ReadonlyDeep<{
  type: 'stickers/CLEAR_INSTALLED_STICKER_PACK';
}>;

type UninstallStickerPackPayloadType = ReadonlyDeep<{
  packId: string;
  actionSource: ActionSourceType;
  status: 'downloaded';
  installedAt?: undefined;
  recentStickers: Array<StickerReferenceType>;
}>;
type UninstallStickerPackAction = ReadonlyDeep<{
  type: 'stickers/UNINSTALL_STICKER_PACK';
  payload: Promise<UninstallStickerPackPayloadType>;
}>;
type UninstallStickerPackFulfilledAction = ReadonlyDeep<{
  type: 'stickers/UNINSTALL_STICKER_PACK_FULFILLED';
  payload: UninstallStickerPackPayloadType;
}>;

type StickerPackUpdatedAction = ReadonlyDeep<{
  type: 'stickers/STICKER_PACK_UPDATED';
  payload: { packId: string; patch: Partial<StickerPackDBType> };
}>;

type StickerPackRemovedAction = ReadonlyDeep<{
  type: 'stickers/REMOVE_STICKER_PACK';
  payload: string;
}>;

type UseStickerPayloadType = ReadonlyDeep<{
  packId: string;
  stickerId: number;
  time: number;
}>;
type UseStickerAction = ReadonlyDeep<{
  type: 'stickers/USE_STICKER';
  payload: Promise<UseStickerPayloadType>;
}>;
type UseStickerFulfilledAction = ReadonlyDeep<{
  type: 'stickers/USE_STICKER_FULFILLED';
  payload: UseStickerPayloadType;
}>;

type SetStickerManagerTabAction = ReadonlyDeep<{
  type: 'stickers/SET_STICKER_MANAGER_TAB';
  payload: StickerManagerTabType;
}>;
type StickerPacksPositionsUpdatedAction = ReadonlyDeep<{
  type: 'stickers/STICKER_PACKS_POSITIONS_UPDATED';
  payload: ReadonlyArray<{ id: string; position: number }>;
}>;

type AddFavoriteStickerAction = ReadonlyDeep<{
  type: 'stickers/FAVORITE_STICKER_ADDED';
  payload: StickerReferenceType;
}>;
type RemoveFavoriteStickerAction = ReadonlyDeep<{
  type: 'stickers/FAVORITE_STICKER_REMOVED';
  payload: StickerReferenceType;
}>;
type FavoriteStickersReloadedAction = ReadonlyDeep<{
  type: 'stickers/FAVORITE_STICKERS_RELOADED';
  payload: Array<StickerReferenceType>;
}>;

type AddHiddenStickerPackAction = ReadonlyDeep<{
  type: 'stickers/HIDDEN_PACK_ADDED';
  payload: string;
}>;
type RemoveHiddenStickerPackAction = ReadonlyDeep<{
  type: 'stickers/HIDDEN_PACK_REMOVED';
  payload: string;
}>;

export type StickersActionType = ReadonlyDeep<
  | AddFavoriteStickerAction
  | AddHiddenStickerPackAction
  | ClearInstalledStickerPackAction
  | FavoriteStickersReloadedAction
  | InstallStickerPackFulfilledAction
  | NoopActionType
  | RemoveFavoriteStickerAction
  | RemoveHiddenStickerPackAction
  | SetStickerManagerTabAction
  | StickerAddedAction
  | StickerPackAddedAction
  | StickerPackRemovedAction
  | StickerPackUpdatedAction
  | UninstallStickerPackFulfilledAction
  | UseStickerFulfilledAction
  | StickerPacksPositionsUpdatedAction
>;

// Action Creators

export const actions = {
  addFavoriteSticker,
  addHiddenStickerPack,
  clearInstalledStickerPack,
  downloadStickerPack,
  installStickerPack,
  markStickerAsFavorite,
  markStickerPackAsHidden,
  reloadFavoriteStickers,
  removeFavoriteSticker,
  removeHiddenStickerPack,
  removeStickerPack,
  setStickerManagerTab,
  stickerAdded,
  stickerPackAdded,
  stickerPackUpdated,
  uninstallStickerPack,
  useSticker,
  updateStickerPacksPositions,
};

export const useStickersActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

function removeStickerPack(id: string): StickerPackRemovedAction {
  return {
    type: 'stickers/REMOVE_STICKER_PACK',
    payload: id,
  };
}

function stickerAdded(payload: StickerDBType): StickerAddedAction {
  return {
    type: 'stickers/STICKER_ADDED',
    payload,
  };
}

function stickerPackAdded(
  payload: StickerPackDBType,
  options?: { suppressError?: boolean }
): StickerPackAddedAction {
  const { status, attemptedStatus } = payload;

  if (
    status === 'error' &&
    attemptedStatus === 'installed' &&
    !options?.suppressError
  ) {
    notifyStickerPackInstallFailed();
  }

  return {
    type: 'stickers/STICKER_PACK_ADDED',
    payload,
  };
}

function downloadStickerPack(
  packId: string,
  packKey: string,
  {
    finalStatus,
    actionSource,
  }: {
    finalStatus?: 'installed' | 'downloaded';
    actionSource: ActionSourceType;
  }
): NoopActionType {
  // We're just kicking this off, since it will generate more redux events
  drop(
    externalDownloadStickerPack(packId, packKey, {
      finalStatus,
      actionSource,
    })
  );

  return noopAction('downloadStickerPack');
}

function installStickerPack(
  packId: string,
  packKey: string,
  {
    actionSource,
    position,
  }: { actionSource: ActionSourceType; position?: number }
): InstallStickerPackAction {
  return {
    type: 'stickers/INSTALL_STICKER_PACK',
    payload: doInstallStickerPack(packId, packKey, { actionSource, position }),
  };
}
async function doInstallStickerPack(
  packId: string,
  packKey: string,
  {
    actionSource,
    position,
  }: { actionSource: ActionSourceType; position?: number }
): Promise<InstallStickerPackPayloadType> {
  const timestamp = Date.now();
  const { wasPreviouslyUninstalled, position: newPosition } =
    await DataWriter.installStickerPack(packId, timestamp, position);
  await maybeUnhideStickerPack(packId);

  if (actionSource === 'ui') {
    // Kick this off, but don't wait for it
    drop(sendStickerPackSync(packId, packKey, true));
  }

  if (
    // Don't cause storageService loop
    actionSource !== 'storageService' &&
    // Stickers downloaded on startup should already be synced
    actionSource !== 'startup' &&
    wasPreviouslyUninstalled
  ) {
    runStorageServiceUploadJob({ reason: 'doInstallServicePack' });
  }

  const recentStickers = await getRecentStickers();

  return {
    packId,
    actionSource,
    status: 'installed',
    installedAt: timestamp,
    position: newPosition,
    recentStickers: recentStickers.map(item => ({
      packId: item.packId,
      stickerId: item.id,
    })),
  };
}
function uninstallStickerPack(
  packId: string,
  packKey: string,
  {
    actionSource,
    uninstalledAt,
  }: { actionSource: ActionSourceType; uninstalledAt?: number }
): UninstallStickerPackAction {
  return {
    type: 'stickers/UNINSTALL_STICKER_PACK',
    payload: doUninstallStickerPack(packId, packKey, {
      actionSource,
      uninstalledAt,
    }),
  };
}
async function doUninstallStickerPack(
  packId: string,
  packKey: string,
  {
    actionSource,
    uninstalledAt = Date.now(),
  }: {
    actionSource: ActionSourceType;
    uninstalledAt?: number;
  }
): Promise<UninstallStickerPackPayloadType> {
  // uninstallStickerPack() moves the pack to status downloaded
  const changed = await DataWriter.uninstallStickerPack(packId, uninstalledAt);

  // If there are no more references, it should be removed
  await maybeDeletePack(packId);

  if (actionSource === 'ui') {
    // Kick this off, but don't wait for it
    drop(sendStickerPackSync(packId, packKey, false));
  }

  if (
    // Don't cause storageService loop
    actionSource !== 'storageService' &&
    // Stickers downloaded on startup should already be synced
    actionSource !== 'startup' &&
    changed
  ) {
    runStorageServiceUploadJob({ reason: 'doUninstallStickerPack' });
  }

  const recentStickers = await getRecentStickers();

  return {
    packId,
    actionSource,
    status: 'downloaded',
    installedAt: undefined,
    recentStickers: recentStickers.map(item => ({
      packId: item.packId,
      stickerId: item.id,
    })),
  };
}
function clearInstalledStickerPack(): ClearInstalledStickerPackAction {
  return { type: 'stickers/CLEAR_INSTALLED_STICKER_PACK' };
}

function stickerPackUpdated(
  packId: string,
  patch: Partial<StickerPackDBType>,
  options?: { suppressError?: boolean }
): StickerPackUpdatedAction {
  const { status, attemptedStatus } = patch;

  if (
    status === 'error' &&
    attemptedStatus === 'installed' &&
    !options?.suppressError
  ) {
    notifyStickerPackInstallFailed();
  }

  return {
    type: 'stickers/STICKER_PACK_UPDATED',
    payload: {
      packId,
      patch,
    },
  };
}

function useSticker(
  packId: string,
  stickerId: number,
  time?: number
): UseStickerAction {
  return {
    type: 'stickers/USE_STICKER',
    payload: doUseSticker(packId, stickerId, time),
  };
}
async function doUseSticker(
  packId: string,
  stickerId: number,
  time = Date.now()
): Promise<UseStickerPayloadType> {
  await updateStickerLastUsed(packId, stickerId, time);

  return {
    packId,
    stickerId,
    time,
  };
}

function setStickerManagerTab(
  tab: StickerManagerTabType
): SetStickerManagerTabAction {
  return {
    type: 'stickers/SET_STICKER_MANAGER_TAB',
    payload: tab,
  };
}

function updateStickerPacksPositions(
  orderedPackIds: ReadonlyArray<string>
): AsyncStateThunk<StickerPacksPositionsUpdatedAction> {
  return async (dispatch, getState) => {
    const packs = getPacks(getState());
    const nextPackPositions = new Array<{ id: string; position: number }>();
    orderedPackIds.forEach((id, index) => {
      const nextPosition = index + 1;
      if (packs[id]?.position !== nextPosition) {
        nextPackPositions.push({ id, position: nextPosition });
      }
    });
    await DataWriter.updateStickerPacksPositions(nextPackPositions);

    runStorageServiceUploadJob({ reason: 'updateStickerPacksPositions' });
    dispatch({
      type: 'stickers/STICKER_PACKS_POSITIONS_UPDATED',
      payload: nextPackPositions,
    });
  };
}

function markStickerAsFavorite(
  {
    packId,
    stickerId,
  }: {
    packId: string;
    stickerId: number;
  },
  markAsFavorite: boolean
): AsyncStateThunk<
  AddFavoriteStickerAction | RemoveFavoriteStickerAction | ShowToastActionType
> {
  const logId = `markStickerAsFavorite(${redactPackId(packId)})`;
  const stickerRef: StickerReferenceType = {
    packId,
    stickerId,
  };

  return async (dispatch, getState) => {
    if (markAsFavorite) {
      const favorites = getFavorites(getState());
      if (favorites.length >= MAX_FAVORITE_STICKERS) {
        dispatch(showToast({ toastType: ToastType.StickerFavoritesTooMany }));
        return;
      }

      const favoriteSticker =
        await DataWriter.addFavoriteStickerFromStickerRef(stickerRef);
      if (!favoriteSticker) {
        log.error(
          `${logId}: Failed to mark sticker as favorite because pack is not known or installed`
        );
        return;
      }

      await installFavoriteSticker(favoriteSticker, 'ui');

      if (favoriteSticker.storageNeedsSync) {
        runStorageServiceUploadJob({ reason: 'markStickerAsFavorite(true)' });
      }
      dispatch(showToast({ toastType: ToastType.StickerFavoriteAdded }));
    } else {
      const { deletedAtTimestampMs, storageNeedsSync } =
        (await DataWriter.markFavoriteStickerDeleted(stickerRef)) ?? {};
      if (deletedAtTimestampMs == null) {
        log.warn(`${logId}: Trying to remove nonexistent favorite sticker`);
      }

      await uninstallFavoriteSticker(stickerRef);

      if (storageNeedsSync) {
        runStorageServiceUploadJob({ reason: 'markStickerAsFavorite(false)' });
      }
      dispatch(showToast({ toastType: ToastType.StickerFavoriteRemoved }));
    }
  };
}

function addFavoriteSticker(
  stickerRef: StickerReferenceType
): AddFavoriteStickerAction {
  return {
    type: 'stickers/FAVORITE_STICKER_ADDED',
    payload: stickerRef,
  };
}

function removeFavoriteSticker(
  stickerRef: StickerReferenceType
): RemoveFavoriteStickerAction {
  return {
    type: 'stickers/FAVORITE_STICKER_REMOVED',
    payload: stickerRef,
  };
}

function reloadFavoriteStickers(): AsyncStateThunk<FavoriteStickersReloadedAction> {
  return async dispatch => {
    dispatch({
      type: 'stickers/FAVORITE_STICKERS_RELOADED',
      payload: await getInstalledFavoriteStickersForRedux(),
    });
  };
}

function markStickerPackAsHidden(
  packId: string,
  markAsHidden: boolean
): AsyncStateThunk<
  | AddHiddenStickerPackAction
  | RemoveHiddenStickerPackAction
  | ShowToastActionType
  | UninstallStickerPackFulfilledAction
> {
  const logId = `markPackAsHidden(${redactPackId(packId)})`;
  return async (dispatch, getState) => {
    if (markAsHidden) {
      const packs = getPacks(getState());
      const pack = packs[packId];

      const localHiddenPack = await DataReader.getHiddenStickerPack(packId);
      const packKey =
        localHiddenPack?.packKey ??
        pack?.key ??
        (await DataReader.getKeyFromStickerPack(packId));
      if (!packKey) {
        log.error(`${logId}: Sticker pack key missing`);
        return;
      }

      let hiddenPack: HiddenStickerPackType | null;
      if (localHiddenPack) {
        if (!localHiddenPack.unhiddenAtTimestampMs) {
          log.warn(`${logId}: Trying to hide an already hidden pack`);
          return;
        }

        hiddenPack = {
          ...localHiddenPack,
          packKey,
          unhiddenAtTimestampMs: undefined,
          storageNeedsSync: true,
        };
        await DataWriter.updateHiddenStickerPack(hiddenPack);
      } else {
        hiddenPack = {
          packId,
          packKey,
          unhiddenAtTimestampMs: undefined,
          storageNeedsSync: true,
        };
        await DataWriter.createHiddenStickerPack(hiddenPack);
      }

      // It is important to uninstall after the hidden pack record is added
      // otherwise uninstall may result in deleting the sticker pack too early
      if (pack?.status === 'installed') {
        const { key } = pack;
        const uninstallResult = await doUninstallStickerPack(packId, key, {
          actionSource: 'ui',
        });
        dispatch({
          type: 'stickers/UNINSTALL_STICKER_PACK_FULFILLED',
          payload: uninstallResult,
        });
      }

      dispatch({
        type: 'stickers/HIDDEN_PACK_ADDED',
        payload: packId,
      });

      runStorageServiceUploadJob({ reason: 'markPackAsHidden(true)' });
      dispatch(
        showToast({
          toastType: ToastType.StickerPackHidden,
          parameters: { packId },
        })
      );
    } else {
      const unhideResult = await maybeUnhideStickerPack(packId);

      // If there are no more references, it should be removed
      await maybeDeletePack(packId);

      if (unhideResult?.storageNeedsSync) {
        runStorageServiceUploadJob({ reason: 'markPackAsHidden(false)' });
      }

      dispatch({
        type: 'stickers/HIDDEN_PACK_REMOVED',
        payload: packId,
      });
    }
  };
}

function addHiddenStickerPack(packId: string): AddHiddenStickerPackAction {
  return {
    type: 'stickers/HIDDEN_PACK_ADDED',
    payload: packId,
  };
}

function removeHiddenStickerPack(
  packId: string
): RemoveHiddenStickerPackAction {
  return {
    type: 'stickers/HIDDEN_PACK_REMOVED',
    payload: packId,
  };
}

// Reducer

export function getEmptyState(): StickersStateType {
  return {
    installedPack: null,
    packs: {},
    recentStickers: [],
    favoriteStickers: [],
    blessedPacks: {},
    hiddenPackIds: [],
    stickerManagerTab: 'all',
  };
}

export function reducer(
  state: Readonly<StickersStateType> = getEmptyState(),
  action: Readonly<StickersActionType | EraseStorageServiceStateAction>
): StickersStateType {
  if (action.type === 'stickers/STICKER_PACK_ADDED') {
    const { payload } = action;

    // When going from an ephemeral (previewed) pack to installed state,
    // copy over ephemeral pack props in memory
    const oldPack = state.packs[payload.id];
    const isInstallingPack =
      oldPack !== undefined &&
      payload.attemptedStatus === 'installed' &&
      payload.status === 'pending';
    let newPack: StickerPackDBType;
    if (isInstallingPack) {
      newPack = {
        ...payload,
        stickerCount:
          oldPack.stickerCount !== 0
            ? oldPack.stickerCount
            : payload.stickerCount,
        title: payload.title === '' ? oldPack.title : payload.title,
        author: payload.author === '' ? oldPack.author : payload.author,
        // TODO: Ephemeral stickers are stored at a different path then downloaded stickers
        // so we can't reuse them
        stickers: payload.stickers ?? {},
      };
    } else {
      newPack = {
        ...payload,
        stickers: payload.stickers ?? {},
      };
    }

    return {
      ...state,
      packs: {
        ...state.packs,
        [payload.id]: newPack,
      },
    };
  }

  if (action.type === 'stickers/STICKER_ADDED') {
    const { payload } = action;
    const packToUpdate = state.packs[payload.packId];
    strictAssert(packToUpdate, 'Missing packToUpdate');

    return {
      ...state,
      packs: {
        ...state.packs,
        [packToUpdate.id]: {
          ...packToUpdate,
          stickers: {
            ...packToUpdate.stickers,
            [payload.id]: payload,
          },
        },
      },
    };
  }

  if (action.type === 'stickers/STICKER_PACK_UPDATED') {
    const { payload } = action;
    const packToUpdate = state.packs[payload.packId];
    strictAssert(packToUpdate, 'Missing packToUpdate');

    return {
      ...state,
      packs: {
        ...state.packs,
        [packToUpdate.id]: {
          ...packToUpdate,
          ...payload.patch,
        },
      },
    };
  }

  if (
    action.type === 'stickers/INSTALL_STICKER_PACK_FULFILLED' ||
    action.type === 'stickers/UNINSTALL_STICKER_PACK_FULFILLED'
  ) {
    const { payload } = action;
    const { actionSource, installedAt, packId, status, recentStickers } =
      payload;
    const { packs } = state;
    const existingPack = packs[packId];

    const position = 'position' in payload ? payload.position : undefined;

    // A pack might be deleted as part of the uninstall process
    if (!existingPack) {
      return {
        ...state,
        installedPack:
          state.installedPack === packId ? null : state.installedPack,
        recentStickers,
      };
    }

    const isBlessed = state.blessedPacks[packId];
    const installedPack = actionSource === 'ui' && !isBlessed ? packId : null;

    return {
      ...state,
      installedPack,
      packs: {
        ...packs,
        [packId]: {
          ...existingPack,
          status,
          installedAt,
          position: position ?? existingPack.position,
        },
      },
      recentStickers,
    };
  }

  if (action.type === 'stickers/CLEAR_INSTALLED_STICKER_PACK') {
    return {
      ...state,
      installedPack: null,
    };
  }

  if (action.type === 'stickers/FAVORITE_STICKER_ADDED') {
    const { payload } = action;
    const { packId, stickerId } = payload;
    const { favoriteStickers } = state;

    if (
      favoriteStickers.find(
        item => item.packId === packId && item.stickerId === stickerId
      )
    ) {
      return state;
    }

    return {
      ...state,
      favoriteStickers: [payload, ...favoriteStickers],
    };
  }

  if (action.type === 'stickers/FAVORITE_STICKER_REMOVED') {
    const { payload } = action;
    const { packId, stickerId } = payload;
    const { favoriteStickers } = state;

    const filteredFavorites = reject(
      favoriteStickers,
      item => item.packId === packId && item.stickerId === stickerId
    );

    return {
      ...state,
      favoriteStickers: filteredFavorites,
    };
  }

  if (action.type === 'stickers/FAVORITE_STICKERS_RELOADED') {
    const { payload } = action;
    return {
      ...state,
      favoriteStickers: payload,
    };
  }

  if (action.type === 'stickers/HIDDEN_PACK_ADDED') {
    const { payload: packId } = action;
    const { hiddenPackIds } = state;

    if (hiddenPackIds.find(existingId => existingId === packId)) {
      return state;
    }

    return {
      ...state,
      hiddenPackIds: [packId, ...hiddenPackIds],
    };
  }

  if (action.type === 'stickers/HIDDEN_PACK_REMOVED') {
    const { payload: packId } = action;
    const { hiddenPackIds } = state;

    const filteredHiddenPackIds = reject(
      hiddenPackIds,
      existingId => existingId === packId
    );

    return {
      ...state,
      hiddenPackIds: filteredHiddenPackIds,
    };
  }

  if (action.type === 'stickers/REMOVE_STICKER_PACK') {
    const { payload } = action;

    return {
      ...state,
      packs: omit(state.packs, payload),
    };
  }

  if (action.type === 'stickers/USE_STICKER_FULFILLED') {
    const { payload } = action;
    const { packId, stickerId, time } = payload;
    const { recentStickers, packs } = state;

    const filteredRecents = reject(
      recentStickers,
      item => item.packId === packId && item.stickerId === stickerId
    );
    const pack = packs[packId];
    strictAssert(pack, 'Missing pack');
    const sticker = pack.stickers[stickerId];

    return {
      ...state,
      recentStickers: [payload, ...filteredRecents],
      packs: {
        ...state.packs,
        [packId]: {
          ...pack,
          lastUsed: time,
          stickers: {
            ...pack.stickers,
            [stickerId]: {
              ...sticker,
              lastUsed: time,
            },
          },
        },
      },
    };
  }

  if (action.type === 'stickers/SET_STICKER_MANAGER_TAB') {
    const { payload: stickerManagerTab } = action;

    return {
      ...state,
      stickerManagerTab,
    };
  }

  if (action.type === ERASE_STORAGE_SERVICE) {
    const { packs } = state;

    const entries = Object.entries(packs).map(([id, pack]) => {
      return [
        id,
        omit(pack, [
          'storageID',
          'storageVersion',
          'storageUnknownFields',
          'storageNeedsSync',
        ]),
      ];
    });

    return {
      ...state,
      packs: Object.fromEntries(entries),
    };
  }

  if (action.type === 'stickers/STICKER_PACKS_POSITIONS_UPDATED') {
    const { packs } = state;

    const { payload } = action;
    const packPositionMap = new Map<string, number>();
    for (const packIdPosition of payload) {
      const { id, position } = packIdPosition;
      packPositionMap.set(id, position);
    }

    const entries = Object.entries(packs).map(([id, pack]) => {
      const position = packPositionMap.get(id);
      return [id, position ? { ...pack, position } : pack];
    });
    return {
      ...state,
      packs: Object.fromEntries(entries),
    };
  }

  return state;
}
