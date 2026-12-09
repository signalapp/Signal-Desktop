// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import {
  memo,
  createRef,
  useState,
  useEffect,
  useCallback,
  useMemo,
  type JSX,
} from 'react';
import { isEqual, partition } from 'lodash';
import { Collapsible } from 'radix-ui';

import {
  StickerManagerPackRow,
  type StickerManagerPackRowControlType,
} from './StickerManagerPackRow.dom.tsx';
import { StickerPreviewModal } from './StickerPreviewModal.dom.tsx';
import type { LocalizerType } from '../../types/Util.std.ts';
import type {
  StickerPackType,
  StickerType,
} from '../../state/ducks/stickers.preload.ts';
import type { ShowToastAction } from '../../state/ducks/toast.dom.ts';
import type {
  StickerManagerTabType,
  StickerReferenceType,
} from '../../types/Stickers.preload.ts';
import { tw } from '@signalapp/axo/tw';
import { AxoButton } from '@signalapp/axo/AxoButton';
import { ListBox, useDragAndDrop } from 'react-aria-components';
import { AxoConfirmDialog } from '@signalapp/axo/AxoConfirmDialog';
import { AxoSymbol } from '@signalapp/axo/AxoSymbol';

export type OwnProps = {
  readonly blessedPacks: ReadonlyArray<StickerPackType>;
  readonly closeStickerPackPreview: () => unknown;
  readonly downloadStickerPack: (
    packId: string,
    packKey: string,
    options: { actionSource: 'ui' }
  ) => unknown;
  readonly favoriteStickers: ReadonlyArray<StickerType>;
  readonly hideStickerPack: (packId: string) => void;
  readonly hiddenPacks: ReadonlyArray<StickerPackType>;
  readonly i18n: LocalizerType;
  readonly installStickerPack: (
    packId: string,
    packKey: string,
    options: { actionSource: 'ui' }
  ) => unknown;
  readonly installedPacks: ReadonlyArray<StickerPackType>;
  readonly isFavoriteStickersEnabled: boolean;
  readonly isHidingStickerPacksEnabled: boolean;
  readonly markStickerAsFavorite: (
    stickerRef: StickerReferenceType,
    markAsFavorite: boolean
  ) => void;
  readonly knownPacks?: ReadonlyArray<StickerPackType>;
  readonly receivedPacks: ReadonlyArray<StickerPackType>;
  readonly tab: StickerManagerTabType;
  readonly setTab: (value: StickerManagerTabType) => void;
  readonly showToast: ShowToastAction;
  readonly unhideStickerPack: (packId: string) => void;
  readonly uninstallStickerPack: (
    packId: string,
    packKey: string,
    options: { actionSource: 'ui' }
  ) => unknown;
  readonly updateStickerPacksPositions: (
    orderedPackids: ReadonlyArray<string>
  ) => void;
};

export type Props = OwnProps;

export const StickerManager = memo(function StickerManagerInner({
  blessedPacks,
  closeStickerPackPreview,
  downloadStickerPack,
  favoriteStickers,
  hideStickerPack,
  hiddenPacks,
  i18n,
  installStickerPack,
  installedPacks,
  isFavoriteStickersEnabled,
  isHidingStickerPacksEnabled,
  knownPacks,
  markStickerAsFavorite,
  receivedPacks,
  tab,
  setTab,
  showToast,
  unhideStickerPack,
  uninstallStickerPack,
  updateStickerPacksPositions,
}: Props) {
  const focusRef = createRef<HTMLDivElement>();
  const [isHiddenPacksListOpen, setIsHiddenPacksListOpen] =
    useState<boolean>(false);
  const [packIdToHide, setPackIdToHide] = useState<string | null>(null);
  const [packIdToPreview, setPackIdToPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!knownPacks) {
      return;
    }
    knownPacks.forEach(pack => {
      downloadStickerPack(pack.id, pack.key, { actionSource: 'ui' });
    });

    // When this component is created, it's initially not part of the DOM, and then it's
    //   added off-screen and animated in. This ensures that the focus takes.
    setTimeout(() => {
      if (focusRef.current) {
        focusRef.current.focus();
      }
    });
    // We only want to attempt downloads on initial load
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const promptHidePack = useCallback(
    (packId: string) => {
      setPackIdToHide(packId);
    },
    [setPackIdToHide]
  );

  const clearPackIdToHide = useCallback(() => {
    setPackIdToHide(null);
  }, [setPackIdToHide]);

  const confirmHidePack = useCallback(() => {
    if (packIdToHide) {
      hideStickerPack(packIdToHide);
    }
    clearPackIdToHide();
  }, [clearPackIdToHide, hideStickerPack, packIdToHide]);

  const clearPackToPreview = useCallback(() => {
    setPackIdToPreview(null);
  }, [setPackIdToPreview]);

  const previewPack = useCallback((packId: string) => {
    setPackIdToPreview(packId);
  }, []);

  const renderStickerPackRow = useCallback(
    ({
      pack,
      controlType,
      isInstallEnabled = true,
      isHideEnabled,
      isUnhideEnabled,
    }: {
      pack: StickerPackType;
      controlType: StickerManagerPackRowControlType;
      isInstallEnabled?: boolean;
      isHideEnabled?: boolean;
      isUnhideEnabled?: boolean;
    }): JSX.Element => (
      <StickerManagerPackRow
        controlType={controlType}
        key={pack.id}
        i18n={i18n}
        isInstallEnabled={isInstallEnabled}
        pack={pack}
        onClickPreview={previewPack}
        hideStickerPack={
          isHideEnabled && isHidingStickerPacksEnabled
            ? promptHidePack
            : undefined
        }
        unhideStickerPack={
          isUnhideEnabled && isHidingStickerPacksEnabled
            ? unhideStickerPack
            : undefined
        }
        installStickerPack={installStickerPack}
        uninstallStickerPack={uninstallStickerPack}
      />
    ),
    [
      i18n,
      installStickerPack,
      isHidingStickerPacksEnabled,
      previewPack,
      promptHidePack,
      unhideStickerPack,
      uninstallStickerPack,
    ]
  );

  const setTabAll = useCallback(() => setTab('all'), [setTab]);

  const allPacks = useMemo(() => {
    const packsMap = new Map<string, StickerPackType>();
    const packsList = [
      ...blessedPacks,
      ...hiddenPacks,
      ...installedPacks,
      ...(knownPacks ?? []),
      ...receivedPacks,
    ];
    packsList.forEach(pack => {
      if (packsMap.get(pack.id)) {
        return;
      }

      packsMap.set(pack.id, pack);
    });
    return packsMap;
  }, [blessedPacks, hiddenPacks, installedPacks, knownPacks, receivedPacks]);

  const [installedPacksReordered, setInstalledPacksReordered] =
    useState(installedPacks);

  useEffect(() => {
    setInstalledPacksReordered(installedPacks);
  }, [installedPacks]);

  const { dragAndDropHooks } = useDragAndDrop({
    getItems: () => {
      return installedPacks.map(pack => {
        return { 'signal-sticker-pack-id': pack.id };
      });
    },
    getAllowedDropOperations() {
      return ['move'];
    },
    acceptedDragTypes: ['signal-sticker-pack-id'],
    getDropOperation: () => 'move',
    onDragEnd: () => {
      if (!hasPacksOrderChanged(installedPacks, installedPacksReordered)) {
        return;
      }

      updateStickerPacksPositions(installedPacksReordered.map(pack => pack.id));
    },
    onReorder: event => {
      const target = event.target.key as string;
      const moving = event.keys as Set<string>;
      const position = event.target.dropPosition;

      if (position !== 'before' && position !== 'after') {
        return;
      }

      setInstalledPacksReordered(prevPacks => {
        return movePacks(prevPacks, target, moving, position);
      });
    },
    renderDropIndicator: () => {
      return <div className={tw('-my-px h-0.5 rounded-full bg-inverted')} />;
    },
  });

  const packToPreview = useMemo(() => {
    return packIdToPreview ? allPacks.get(packIdToPreview) : undefined;
  }, [allPacks, packIdToPreview]);

  return (
    <div
      className={tw('m-auto max-w-152 px-4 py-0 focus-visible:axo-focus-ring')}
      data-testid="StickerManager"
      tabIndex={-1}
      ref={focusRef}
    >
      {packIdToHide ? (
        <HidePackDialog
          i18n={i18n}
          onCancel={clearPackIdToHide}
          onConfirm={confirmHidePack}
        />
      ) : null}
      {packIdToPreview ? (
        <StickerPreviewModal
          closeStickerPackPreview={closeStickerPackPreview}
          downloadStickerPack={downloadStickerPack}
          favoriteStickers={favoriteStickers}
          i18n={i18n}
          installStickerPack={installStickerPack}
          isFavoriteStickersEnabled={isFavoriteStickersEnabled}
          markStickerAsFavorite={markStickerAsFavorite}
          onClose={clearPackToPreview}
          pack={packToPreview}
          uninstallStickerPack={uninstallStickerPack}
          showToast={showToast}
        />
      ) : null}
      {tab === 'all' && (
        <>
          <h2
            className={tw(
              'mx-2 my-1 type-body-medium font-semibold text-primary'
            )}
          >
            {i18n('icu:stickers--StickerManager--BlessedPacks')}
          </h2>
          {blessedPacks.length > 0 ? (
            <ListBox
              aria-label={i18n(
                'icu:stickers--StickerManagerBlessedPacksList--Label'
              )}
              data-testid="StickerManagerBlessedPacks"
              items={blessedPacks}
            >
              {pack =>
                renderStickerPackRow({ pack, controlType: 'install-button' })
              }
            </ListBox>
          ) : (
            <p className={tw('mx-2 mb-1 type-body-small text-secondary')}>
              {i18n('icu:stickers--StickerManager--BlessedPacks--Empty')}
            </p>
          )}
          <div className={tw('mb-4')} />

          {receivedPacks.length > 0 && (
            <>
              <h2
                className={tw(
                  'mx-2 mt-2 mb-0.5 type-body-medium font-semibold text-primary'
                )}
              >
                {i18n('icu:stickers--StickerManager--ReceivedPacks2')}
              </h2>
              <p className={tw('mx-2 mb-1 type-body-small text-secondary')}>
                {i18n('icu:stickers--StickerManager--ReceivedPacksDescription')}
              </p>
              <ListBox
                aria-label={i18n(
                  'icu:stickers--StickerManagerReceivedPacksList--Label'
                )}
                data-testid="StickerManagerReceivedPacks"
                items={receivedPacks}
              >
                {pack =>
                  renderStickerPackRow({
                    pack,
                    controlType: 'install-button',
                    isHideEnabled: true,
                  })
                }
              </ListBox>
            </>
          )}

          {isHidingStickerPacksEnabled && hiddenPacks.length > 0 && (
            <Collapsible.Root
              className={tw('mb-4')}
              open={isHiddenPacksListOpen}
              onOpenChange={setIsHiddenPacksListOpen}
            >
              <Collapsible.Trigger className={tw('flex w-full items-center')}>
                <h2
                  className={tw(
                    'mx-2 mt-2 mb-0.5',
                    'grow text-start type-body-medium font-semibold text-primary'
                  )}
                >
                  {i18n('icu:stickers--StickerManager--HiddenPacks')}
                </h2>
                <div className={tw('pe-4')}>
                  {isHiddenPacksListOpen ? (
                    <AxoSymbol.Icon
                      size={20}
                      symbol="chevron-up"
                      label={i18n(
                        'icu:stickers--StickerManager--HideHiddenPacks'
                      )}
                    />
                  ) : (
                    <AxoSymbol.Icon
                      size={20}
                      symbol="chevron-down"
                      label={i18n(
                        'icu:stickers--StickerManager--ShowHiddenPacks'
                      )}
                    />
                  )}
                </div>
              </Collapsible.Trigger>
              <Collapsible.Content>
                <ListBox
                  aria-label={i18n('icu:stickers--StickerManager--HiddenPacks')}
                  data-testid="StickerManagerHiddenPacks"
                  items={hiddenPacks}
                >
                  {pack =>
                    renderStickerPackRow({
                      pack,
                      controlType: 'none',
                      isInstallEnabled: false,
                      isUnhideEnabled: true,
                    })
                  }
                </ListBox>
              </Collapsible.Content>
            </Collapsible.Root>
          )}
        </>
      )}
      {tab === 'my-stickers' &&
        (installedPacks.length > 0 ? (
          <ListBox
            aria-label={i18n(
              'icu:stickers--StickerManagerInstalledPacksList--Label'
            )}
            data-testid="StickerManagerInstalledPacks"
            items={installedPacksReordered}
            dragAndDropHooks={dragAndDropHooks}
            autoFocus
            selectionMode="single"
            selectionBehavior="replace"
            disallowEmptySelection
          >
            {pack => renderStickerPackRow({ pack, controlType: 'drag-handle' })}
          </ListBox>
        ) : (
          <MyStickersEmpty i18n={i18n} setTabAll={setTabAll} />
        ))}
    </div>
  );
});

function HidePackDialog({
  i18n,
  onCancel: handleCancel,
  onConfirm: handleHide,
}: {
  i18n: LocalizerType;
  onCancel: VoidFunction;
  onConfirm: VoidFunction;
}): JSX.Element | null {
  return (
    <AxoConfirmDialog.Root
      open
      onOpenChange={handleCancel}
      title={i18n('icu:stickers--StickerManagerHidePackDialog--Title')}
      description={i18n('icu:stickers--StickerManagerHidePackDialog--Body-2')}
      escape="cancel-is-noop"
    >
      <AxoConfirmDialog.Cancel />
      <AxoConfirmDialog.Action
        variant="subtle-destructive"
        onClick={handleHide}
      >
        {i18n('icu:stickers--StickerManagerHidePackDialog--Hide')}
      </AxoConfirmDialog.Action>
    </AxoConfirmDialog.Root>
  );
}

function MyStickersEmpty(props: {
  i18n: LocalizerType;
  setTabAll: () => void;
}): JSX.Element {
  const { i18n, setTabAll } = props;

  return (
    <div
      className={tw('m-auto grid min-h-screen place-items-center text-center')}
    >
      <div className={tw('max-w-60')}>
        <div className={tw('mb-4 type-body-medium text-secondary')}>
          {i18n('icu:stickers--StickerManager--MyStickers--None')}
        </div>
        <div>
          <AxoButton.Root
            variant="strong-secondary"
            size="md"
            onClick={setTabAll}
          >
            {i18n('icu:stickers--StickerManager--AddStickers')}
          </AxoButton.Root>
        </div>
      </div>
    </div>
  );
}

function movePacks(
  packs: ReadonlyArray<StickerPackType>,
  target: string,
  moving: Set<string>,
  position: 'before' | 'after'
): ReadonlyArray<StickerPackType> {
  const [toSplice, toInsert] = partition(packs, pack => {
    return !moving.has(pack.id);
  });

  const targetIndex = toSplice.findIndex(pack => {
    return pack.id === target;
  });

  if (targetIndex === -1) {
    return packs;
  }

  const spliceIndex = position === 'before' ? targetIndex : targetIndex + 1;

  return toSplice.toSpliced(spliceIndex, 0, ...toInsert);
}

function hasPacksOrderChanged(
  packs: ReadonlyArray<StickerPackType>,
  packsReordered: ReadonlyArray<StickerPackType>
): boolean {
  const a = packs.map(pack => pack.id);
  const b = packsReordered.map(pack => pack.id);
  return !isEqual(a, b);
}
