// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useId, useState } from 'react';

import type { ReactNode } from 'react';
import type { ThunkActionDispatch } from 'redux-thunk';

import { I18n } from '../../I18n.dom.tsx';

import { tw } from '@signalapp/axo/tw';
import {
  formatDateLong,
  formatDayForLinkedDeviceNotification,
  formatTimeForLinkedDeviceNotification,
} from '../../../util/formatTimestamp.dom.ts';
import { AxoItem } from '@signalapp/axo/AxoItem';
import { AxoButton } from '@signalapp/axo/AxoButton';
import { AxoContactList } from '@signalapp/axo/AxoContactList';
import { AxoDialog } from '@signalapp/axo/AxoDialog';
import { AxoDropdownMenu } from '@signalapp/axo/AxoDropdownMenu';
import { AxoList } from '@signalapp/axo/AxoList';
import { AxoPanel } from '@signalapp/axo/AxoPanel';
import { AxoSymbol } from '@signalapp/axo/AxoSymbol';
import { AxoTextField } from '@signalapp/axo/AxoTextField';
import {
  LinkDeviceWorkflowStage,
  LinkedDeviceCapabilities,
} from '../../../types/LinkedDevices.std.ts';
import { ProgressBar } from '../../ProgressBar.dom.tsx';
import { missingCaseError } from '../../../util/missingCaseError.std.ts';
import { fromBase64 } from '../../../Bytes.std.ts';
import { AxoAlertDialog } from '@signalapp/axo/AxoAlertDialog';
import { createLogger } from '../../../logging/log.std.ts';
import { AxoCheckbox } from '@signalapp/axo/AxoCheckbox';
import { openLinkInWebBrowser } from '../../../util/openLinkInWebBrowser.dom.ts';
import { LINKED_DEVICES_URL } from '../../../types/support.std.ts';
import { QrScanner } from '../../QrScanner.dom.tsx';
import { linkDeviceRoute } from '../../../util/signalRoutes.std.ts';
import { Environment, getEnvironment } from '../../../environment.std.ts';
import { drop } from '../../../util/drop.std.ts';

import type { LocalizerType } from '../../../types/I18N.std.ts';
import type { ActionCreator } from '../../../state/types.std.ts';
import type {
  ChoosingTransferMessagesStage,
  LinkDeviceWorkflow,
  ScanningQRCodeStage,
  TransferringMessagesStage,
} from '../../../types/LinkedDevices.std.ts';
import type { ThemeType } from '../../../types/Util.std.ts';
import type {
  cancelLinking as doCancelLinking,
  moveToChoosingTransferMessages as doMoveToChoosingTransferMessages,
  refreshDevices as doRefreshDevices,
  removeDevice as doRemoveDevice,
  renameDevice as doRenameDevice,
  resolveTransferMessagesError as doResolveTransferMessagesError,
  sendInfoForLink as doSendInfoForLink,
  startLinking as doStartLinking,
  goToQRCodeScanning as doGoToQRCodeScanning,
} from '../../../state/ducks/linkedDevices.preload.ts';
import type { LinkedDevice } from '../../../sql/Interface.std.ts';
import type { DeviceToShow } from '../../../types/Nav.std.ts';

const log = createLogger('PreferencesLinkedDevicesPage');

const DEVICE_NAME_MAX_BYTES = 225;
const DEVICE_NAME_MAX_GRAPHEMES = 50;

export type Props = Readonly<{
  cancelLinking: ActionCreator<typeof doCancelLinking>;
  contactSupport: (options: { shareDebugLog: boolean }) => Promise<void>;
  devices: ReadonlyArray<LinkedDevice> | undefined;
  deviceToShow: DeviceToShow | undefined;
  goToQRCodeScanning: ActionCreator<typeof doGoToQRCodeScanning>;
  i18n: LocalizerType;
  moveToChoosingTransferMessages: ActionCreator<
    typeof doMoveToChoosingTransferMessages
  >;
  preferredCameraId: string | undefined;
  refreshDevices: ActionCreator<typeof doRefreshDevices>;
  removeDevice: ActionCreator<typeof doRemoveDevice>;
  renameDevice: ActionCreator<typeof doRenameDevice>;
  resolveTransferMessagesError: ThunkActionDispatch<
    typeof doResolveTransferMessagesError
  >;
  sendInfoForLink: ActionCreator<typeof doSendInfoForLink>;
  startLinking: ActionCreator<typeof doStartLinking>;
  theme: ThemeType;
  viewDebugLog: () => void;
  workflow: LinkDeviceWorkflow | undefined;
}>;

type DeviceInfo = { id: number; name: string | null };

export function PreferencesLinkedDevicesPage({
  cancelLinking,
  contactSupport,
  devices,
  deviceToShow,
  goToQRCodeScanning,
  i18n,
  moveToChoosingTransferMessages,
  preferredCameraId,
  refreshDevices,
  removeDevice,
  renameDevice,
  resolveTransferMessagesError,
  sendInfoForLink,
  startLinking,
  theme,
  viewDebugLog,
  workflow,
}: Props): ReactNode {
  const [shouldShowLearnMoreDialog, setShouldShowLearnMoreDialog] =
    useState(false);
  const [shouldShowEditDeviceNameDialog, setShouldShowEditDeviceNameDialog] =
    useState<DeviceInfo | undefined>(undefined);
  const [
    shouldShowConfirmingUnlinkDialog,
    setShouldShowConfirmingUnlinkDialog,
  ] = useState<DeviceInfo | undefined>(undefined);
  const [missingDevice, setMissingDevice] = useState<DeviceToShow | undefined>(
    undefined
  );

  const disabled = Boolean(workflow);
  let pending = false;

  useEffect(() => {
    let canceled = false;
    // Refresh once, and then check
    refreshDevices(refreshedDevices => {
      if (
        !canceled &&
        deviceToShow &&
        !refreshedDevices.some(
          device =>
            device.id === deviceToShow.deviceId &&
            device.createdAt === deviceToShow.createdAt
        )
      ) {
        setMissingDevice(deviceToShow);
      }
    });
    return () => {
      canceled = true;
    };
  }, [deviceToShow, refreshDevices]);

  let workflowDialog: ReactNode | undefined;
  if (workflow) {
    const { stage } = workflow;

    if (stage === LinkDeviceWorkflowStage.ConfirmingWithOS) {
      // no dialog; OS should be showing it
      pending = true;
    } else if (stage === LinkDeviceWorkflowStage.ScanningQRCode) {
      workflowDialog = (
        <ScanQRCodeDialog
          i18n={i18n}
          cancelLinking={cancelLinking}
          sendInfoForLink={sendInfoForLink}
          moveToChoosingTransferMessages={moveToChoosingTransferMessages}
          preferredCameraId={preferredCameraId}
          workflow={workflow}
        />
      );
    } else if (stage === LinkDeviceWorkflowStage.ChoosingTransferMessages) {
      workflowDialog = (
        <ChooseTransferMessagesDialog
          i18n={i18n}
          workflow={workflow}
          cancelLinking={cancelLinking}
          sendInfoForLink={sendInfoForLink}
        />
      );
    } else if (stage === LinkDeviceWorkflowStage.SendingProvisioningMessage) {
      if (workflow.willTransferMessages) {
        workflowDialog = (
          <TransferringMessagesProgressDialog
            cancelLinking={cancelLinking}
            i18n={i18n}
          />
        );
      } else {
        workflowDialog = (
          <LinkingDeviceProgressDialog
            cancelLinking={cancelLinking}
            i18n={i18n}
          />
        );
        pending = true;
      }
    } else if (stage === LinkDeviceWorkflowStage.WaitingForLinkComplete) {
      if (workflow.transferMessagesData) {
        workflowDialog = (
          <TransferringMessagesProgressDialog
            cancelLinking={cancelLinking}
            i18n={i18n}
          />
        );
      } else {
        workflowDialog = (
          <LinkingDeviceProgressDialog
            cancelLinking={cancelLinking}
            i18n={i18n}
          />
        );
        pending = true;
      }
    } else if (stage === LinkDeviceWorkflowStage.TransferringMessages) {
      const { error } = workflow;

      if (error) {
        if (error === 'not-enough-space') {
          workflowDialog = (
            <NotEnoughSpaceErrorDialog
              i18n={i18n}
              resolveTransferMessagesError={resolveTransferMessagesError}
              workflow={workflow}
            />
          );
        } else if (error === 'failed-to-make-backup') {
          workflowDialog = (
            <FailedToMakeBackupErrorDialog
              i18n={i18n}
              resolveTransferMessagesError={resolveTransferMessagesError}
              workflow={workflow}
              contactSupport={contactSupport}
              viewDebugLog={viewDebugLog}
            />
          );
        } else if (error === 'failed-to-upload') {
          workflowDialog = (
            <FailedToUploadErrorDialog
              resolveTransferMessagesError={resolveTransferMessagesError}
              workflow={workflow}
              i18n={i18n}
            />
          );
        } else {
          throw missingCaseError(error);
        }
      } else {
        workflowDialog = (
          <TransferringMessagesProgressDialog
            cancelLinking={cancelLinking}
            i18n={i18n}
          />
        );
      }
    } else if (stage === LinkDeviceWorkflowStage.Error) {
      workflowDialog = (
        <GenericErrorDialog
          contactSupport={contactSupport}
          goToQRCodeScanning={goToQRCodeScanning}
          i18n={i18n}
          viewDebugLog={viewDebugLog}
        />
      );
    } else {
      throw missingCaseError(stage);
    }
  }

  const pageContents = (
    <>
      <AxoList.Group>
        <AxoList.Body>
          <div className={tw('flex flex-col items-center p-5')}>
            <img src={`images/linked-devices--${theme}.svg`} alt="" />
            <div className={tw('mt-3 mb-4 max-w-78')}>
              <I18n
                i18n={i18n}
                id="icu:Preferences--LinkedDevices--description"
                components={{
                  learnMore: parts => {
                    return (
                      <button
                        className={tw('text-accent')}
                        type="button"
                        onClick={() => setShouldShowLearnMoreDialog(true)}
                      >
                        {parts}
                      </button>
                    );
                  },
                }}
              />
            </div>
            <AxoButton.Root
              variant="strong-primary"
              width="fit"
              size="lg"
              disabled={disabled}
              pending={pending}
              onClick={() => startLinking()}
            >
              {i18n('icu:Preferences--LinkedDevices--button')}
            </AxoButton.Root>
          </div>
        </AxoList.Body>
      </AxoList.Group>
      {devices && devices.length > 0 ? (
        <>
          <div className={tw('h-4')} />
          <AxoList.Root>
            <AxoList.Header>
              <AxoList.Label>
                {i18n('icu:Preferences--LinkedDevices--DeviceList--title')}
              </AxoList.Label>
            </AxoList.Header>
            <AxoList.Group>
              <AxoList.Root>
                <AxoList.Body>
                  <AxoItem.Group spacing="sm">
                    {devices.map(device => (
                      <AxoContactList.Item
                        key={device.id}
                        avatar={
                          <AxoSymbol.Icon
                            size={18}
                            symbol="device-phone-laptop"
                            label={null}
                          />
                        }
                        title={
                          device.name ||
                          i18n(
                            'icu:Preferences--LinkedDevices--DeviceList--defaultName'
                          )
                        }
                        description={
                          <div>
                            {device.createdAt ? (
                              <div>
                                {i18n(
                                  'icu:Preferences--LinkedDevices--DeviceList--createdAt',
                                  {
                                    date: formatDateLong(device.createdAt),
                                  }
                                )}
                              </div>
                            ) : undefined}
                            <div>
                              {i18n(
                                'icu:Preferences--LinkedDevices--DeviceList--lastSeenAt',
                                {
                                  date: formatDateLong(device.lastSeenAt),
                                }
                              )}
                            </div>
                          </div>
                        }
                        allowDescriptionOverflow
                        accessory={
                          <AxoDropdownMenu.Root>
                            <AxoDropdownMenu.Trigger>
                              <AxoButton.Root
                                variant="implied-secondary"
                                size="md"
                              >
                                <AxoSymbol.Icon
                                  symbol="more"
                                  size={20}
                                  label={i18n(
                                    'icu:Preferences--LinkedDevices--DeviceList--openMenu'
                                  )}
                                />
                              </AxoButton.Root>
                            </AxoDropdownMenu.Trigger>
                            <AxoDropdownMenu.Content>
                              <AxoDropdownMenu.Item
                                symbol="pencil"
                                onSelect={() => {
                                  setShouldShowEditDeviceNameDialog({
                                    id: device.id,
                                    name: device.name,
                                  });
                                }}
                              >
                                {i18n(
                                  'icu:Preferences--LinkedDevices--DeviceList--Menu--rename'
                                )}
                              </AxoDropdownMenu.Item>
                              <AxoDropdownMenu.Item
                                variant="destructive"
                                symbol="link-broken"
                                onSelect={() => {
                                  setShouldShowConfirmingUnlinkDialog({
                                    id: device.id,
                                    name: device.name,
                                  });
                                }}
                              >
                                {i18n(
                                  'icu:Preferences--LinkedDevices--DeviceList--Menu--unlink'
                                )}
                              </AxoDropdownMenu.Item>
                            </AxoDropdownMenu.Content>
                          </AxoDropdownMenu.Root>
                        }
                      />
                    ))}
                  </AxoItem.Group>
                </AxoList.Body>
              </AxoList.Root>
            </AxoList.Group>
            <AxoList.Footer>
              <AxoList.FooterDescription>
                <div className={tw('text-center')}>
                  <AxoSymbol.InlineGlyph symbol="lock" label={null} />{' '}
                  {i18n('icu:Preferences--LinkedDevices--DeviceList--footer')}
                </div>
              </AxoList.FooterDescription>
            </AxoList.Footer>
          </AxoList.Root>
        </>
      ) : undefined}
    </>
  );

  return (
    <>
      <AxoPanel.Root>
        <AxoPanel.Header>
          <AxoPanel.Label>
            {i18n('icu:Preferences--LinkedDevices--title')}
          </AxoPanel.Label>
        </AxoPanel.Header>
        <AxoPanel.Content>{pageContents}</AxoPanel.Content>
      </AxoPanel.Root>
      {workflowDialog}
      <LearnMoreDialog
        i18n={i18n}
        isOpen={shouldShowLearnMoreDialog}
        setClosed={() => setShouldShowLearnMoreDialog(false)}
        theme={theme}
      />
      <EditDeviceNameDialog
        device={shouldShowEditDeviceNameDialog ?? null}
        i18n={i18n}
        renameDevice={renameDevice}
        setClosed={() => setShouldShowEditDeviceNameDialog(undefined)}
      />
      <ConfirmUnlinkDialog
        device={shouldShowConfirmingUnlinkDialog ?? null}
        i18n={i18n}
        removeDevice={removeDevice}
        setClosed={() => setShouldShowConfirmingUnlinkDialog(undefined)}
      />
      <DeviceMissingDialog
        device={missingDevice === deviceToShow ? missingDevice : undefined}
        i18n={i18n}
        setClosed={() => {
          setMissingDevice(undefined);
        }}
      />
    </>
  );
}

function ScanQRCodeDialog({
  i18n,
  cancelLinking,
  moveToChoosingTransferMessages,
  preferredCameraId,
  sendInfoForLink,
  workflow,
}: {
  i18n: LocalizerType;
  cancelLinking: ActionCreator<typeof doCancelLinking>;
  moveToChoosingTransferMessages: ActionCreator<
    typeof doMoveToChoosingTransferMessages
  >;
  preferredCameraId: string | undefined;
  sendInfoForLink: ActionCreator<typeof doSendInfoForLink>;
  workflow: ScanningQRCodeStage;
}): ReactNode {
  const [debugUrl, setDebugURL] = useState('');
  const [shouldShowQRCodeErrorDialog, setShouldShowQRCodeErrorDialog] =
    useState(false);

  const processURL = useCallback(
    (targetURL: string) => {
      const result = linkDeviceRoute.fromUrl(targetURL);
      if (result == null) {
        log.warn('ScanQRCodeDialog: Not a valid link device URL');
        setShouldShowQRCodeErrorDialog(true);
        return;
      }

      const { uuid, pubKey } = result.args;
      const capabilities = result.args.capabilities.filter(item => {
        return (
          item === LinkedDeviceCapabilities.backup5 ||
          item === LinkedDeviceCapabilities.nopni ||
          item === LinkedDeviceCapabilities.nopni2
        );
      });
      const candidateDeviceInfo = {
        address: uuid,
        publicKey: fromBase64(pubKey),
        capabilities,
      };

      // If client doesn't support backups, then we don't show choice UI to user
      if (!capabilities.includes(LinkedDeviceCapabilities.backup5)) {
        sendInfoForLink({
          willTransferMessages: false,
          candidateDeviceInfo,
          workflow,
        });

        return;
      }

      moveToChoosingTransferMessages({
        candidateDeviceInfo,
        workflow,
      });
    },
    [
      moveToChoosingTransferMessages,
      sendInfoForLink,
      setShouldShowQRCodeErrorDialog,
      workflow,
    ]
  );

  return (
    <AxoDialog.Root
      open
      onOpenChange={open => {
        if (!open) {
          cancelLinking();
        }
      }}
    >
      <AxoDialog.Content size="fit" escape="cancel-is-destructive">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:Preferences--LinkedDevices--ScanQRCodeDialog--title')}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.StaticBody>
          <AxoDialog.Description>
            <p className={tw('mb-5 text-center')}>
              {i18n(
                'icu:Preferences--LinkedDevices--ScanQRCodeDialog--description'
              )}
            </p>
          </AxoDialog.Description>
          <QrScanner
            preferredCameraId={preferredCameraId}
            onDetect={value => {
              if (!shouldShowQRCodeErrorDialog) {
                processURL(value);
              }
            }}
          />
          {getEnvironment() === Environment.Development && (
            <form
              className={tw('mt-3')}
              onSubmit={event => {
                event.preventDefault();
                processURL(debugUrl);
              }}
            >
              <AxoTextField.Root
                maxBytes={512}
                maxGraphemes={512}
                onValueChange={setDebugURL}
                value={debugUrl}
              >
                <AxoTextField.Input placeholder="sgnl://linkdevice?…" />
              </AxoTextField.Root>
            </form>
          )}
          <AxoAlertDialog.Root
            open={shouldShowQRCodeErrorDialog}
            onOpenChange={open => {
              if (!open) {
                setShouldShowQRCodeErrorDialog(false);
              }
            }}
          >
            <AxoAlertDialog.Content escape="cancel-is-noop">
              <AxoAlertDialog.Body>
                <AxoAlertDialog.Title>
                  {i18n(
                    'icu:Preferences--LinkedDevices--ScanQRCodeDialog--ErrorDialog--title'
                  )}
                </AxoAlertDialog.Title>
                <AxoAlertDialog.Description>
                  {i18n(
                    'icu:Preferences--LinkedDevices--ScanQRCodeDialog--ErrorDialog--description'
                  )}
                </AxoAlertDialog.Description>
              </AxoAlertDialog.Body>
              <AxoAlertDialog.Footer>
                <AxoAlertDialog.Action
                  variant="subtle-secondary"
                  onClick={cancelLinking}
                >
                  {i18n('icu:cancel')}
                </AxoAlertDialog.Action>

                <AxoAlertDialog.Action
                  variant="strong-primary"
                  onClick={() => setShouldShowQRCodeErrorDialog(false)}
                >
                  {i18n(
                    'icu:Preferences--LinkedDevices--ScanQRCodeDialog--ErrorDialog--retry-button'
                  )}
                </AxoAlertDialog.Action>
              </AxoAlertDialog.Footer>
            </AxoAlertDialog.Content>
          </AxoAlertDialog.Root>
        </AxoDialog.StaticBody>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function GenericErrorDialog({
  contactSupport,
  goToQRCodeScanning,
  i18n,
  viewDebugLog,
}: {
  contactSupport: (options: { shareDebugLog: boolean }) => Promise<void>;
  goToQRCodeScanning: ActionCreator<typeof doGoToQRCodeScanning>;
  i18n: LocalizerType;
  viewDebugLog: () => void;
}): ReactNode {
  const [shouldShowContactSupportDialog, setShouldShowContactSupportDialog] =
    useState(false);

  return (
    <>
      <AxoDialog.Root
        open
        onOpenChange={isOpen => {
          if (!isOpen) {
            goToQRCodeScanning();
          }
        }}
      >
        <AxoDialog.Content size="sm" escape="cancel-is-noop">
          <AxoDialog.Header>
            <AxoDialog.Title>
              {i18n(
                'icu:Preferences--LinkedDevices--GenericErrorDialog--title'
              )}
            </AxoDialog.Title>
          </AxoDialog.Header>
          <AxoDialog.Body>
            <AxoDialog.Description>
              <div className={tw('mb-2')}>
                {i18n(
                  'icu:Preferences--LinkedDevices--GenericErrorDialog--description'
                )}
              </div>
            </AxoDialog.Description>
          </AxoDialog.Body>
          <AxoDialog.Footer>
            <AxoDialog.Actions width="fill" forceAlwaysBreakToSeparateLines>
              <AxoDialog.Action
                variant="strong-primary"
                onClick={() => goToQRCodeScanning()}
              >
                {i18n(
                  'icu:Preferences--LinkedDevices--GenericErrorDialog--retry'
                )}
              </AxoDialog.Action>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={() => {
                  openLinkInWebBrowser(LINKED_DEVICES_URL);
                }}
              >
                {i18n(
                  'icu:Preferences--LinkedDevices--GenericErrorDialog--learn-more'
                )}
              </AxoDialog.Action>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={() => setShouldShowContactSupportDialog(true)}
              >
                {i18n(
                  'icu:Preferences--LinkedDevices--GenericErrorDialog--contact-support'
                )}
              </AxoDialog.Action>
            </AxoDialog.Actions>
          </AxoDialog.Footer>
        </AxoDialog.Content>
      </AxoDialog.Root>
      <ContactSupportDialog
        contactSupport={contactSupport}
        i18n={i18n}
        open={shouldShowContactSupportDialog}
        setClosed={() => setShouldShowContactSupportDialog(false)}
        viewDebugLog={viewDebugLog}
      />
    </>
  );
}
function useResolveTransferMessagesError(
  resolveTransferMessagesError: ThunkActionDispatch<
    typeof doResolveTransferMessagesError
  >,
  workflow: TransferringMessagesStage
): {
  resolving: 'continue' | 'relink' | undefined;
  resolve: (resolution: 'continue' | 'relink') => void;
} {
  const [resolving, setResolving] = useState<'continue' | 'relink'>();

  const resolve = useCallback(
    (resolution: 'continue' | 'relink') => {
      if (resolving) {
        return;
      }
      setResolving(resolution);
      drop(
        // oxlint-disable-next-line promise/prefer-await-to-then
        resolveTransferMessagesError({ resolution, workflow }).finally(() =>
          setResolving(undefined)
        )
      );
    },
    [resolveTransferMessagesError, resolving, workflow]
  );

  return { resolving, resolve };
}
function NotEnoughSpaceErrorDialog({
  i18n,
  resolveTransferMessagesError,
  workflow,
}: {
  i18n: LocalizerType;
  resolveTransferMessagesError: ThunkActionDispatch<
    typeof doResolveTransferMessagesError
  >;
  workflow: TransferringMessagesStage;
}): ReactNode {
  const { resolving, resolve } = useResolveTransferMessagesError(
    resolveTransferMessagesError,
    workflow
  );

  return (
    <AxoDialog.Root
      open
      onOpenChange={open => {
        if (!open) {
          resolve('relink');
        }
      }}
    >
      <AxoDialog.Content size="sm" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n(
              'icu:Preferences--LinkedDevices--NotEnoughSpaceDialog--title'
            )}
          </AxoDialog.Title>
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            <div className={tw('mb-2')}>
              {i18n(
                'icu:Preferences--LinkedDevices--NotEnoughSpaceDialog--description'
              )}
            </div>
          </AxoDialog.Description>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions width="fill" forceAlwaysBreakToSeparateLines>
            <AxoDialog.Action
              variant="strong-primary"
              pending={resolving === 'relink'}
              disabled={Boolean(resolving)}
              onClick={() => resolve('relink')}
            >
              {i18n('icu:ok')}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}
function FailedToMakeBackupErrorDialog({
  contactSupport,
  i18n,
  resolveTransferMessagesError,
  viewDebugLog,
  workflow,
}: {
  contactSupport: (options: { shareDebugLog: boolean }) => Promise<void>;
  i18n: LocalizerType;
  resolveTransferMessagesError: ThunkActionDispatch<
    typeof doResolveTransferMessagesError
  >;
  viewDebugLog: () => void;
  workflow: TransferringMessagesStage;
}): ReactNode {
  const [shouldShowContactSupportDialog, setShouldShowContactSupportDialog] =
    useState(false);
  const { resolving, resolve } = useResolveTransferMessagesError(
    resolveTransferMessagesError,
    workflow
  );

  return (
    <>
      <AxoDialog.Root
        open
        onOpenChange={isOpen => {
          if (!isOpen) {
            resolve('continue');
          }
        }}
      >
        <AxoDialog.Content size="sm" escape="cancel-is-noop">
          <AxoDialog.Header>
            <AxoDialog.Title>
              {i18n(
                'icu:Preferences--LinkedDevices--FailedToMakeBackupDialog--title'
              )}
            </AxoDialog.Title>
          </AxoDialog.Header>
          <AxoDialog.Body>
            <AxoDialog.Description>
              <div className={tw('mb-2')}>
                {i18n(
                  'icu:Preferences--LinkedDevices--FailedToMakeBackupDialog--description'
                )}
              </div>
            </AxoDialog.Description>
          </AxoDialog.Body>
          <AxoDialog.Footer>
            <AxoDialog.Actions width="fill" forceAlwaysBreakToSeparateLines>
              <AxoDialog.Action
                variant="strong-primary"
                pending={resolving === 'continue'}
                disabled={Boolean(resolving)}
                onClick={() => resolve('continue')}
              >
                {i18n(
                  'icu:Preferences--LinkedDevices--FailedToMakeBackupDialog--continue'
                )}
              </AxoDialog.Action>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={() => {
                  openLinkInWebBrowser(LINKED_DEVICES_URL);
                }}
              >
                {i18n(
                  'icu:Preferences--LinkedDevices--FailedToMakeBackupDialog--learn-more'
                )}
              </AxoDialog.Action>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={() => setShouldShowContactSupportDialog(true)}
              >
                {i18n(
                  'icu:Preferences--LinkedDevices--FailedToMakeBackupDialog--contact-support'
                )}
              </AxoDialog.Action>
            </AxoDialog.Actions>
          </AxoDialog.Footer>
        </AxoDialog.Content>
      </AxoDialog.Root>
      <ContactSupportDialog
        contactSupport={contactSupport}
        i18n={i18n}
        open={shouldShowContactSupportDialog}
        setClosed={() => setShouldShowContactSupportDialog(false)}
        viewDebugLog={viewDebugLog}
      />
    </>
  );
}
function FailedToUploadErrorDialog({
  i18n,
  resolveTransferMessagesError,
  workflow,
}: {
  i18n: LocalizerType;
  resolveTransferMessagesError: ThunkActionDispatch<
    typeof doResolveTransferMessagesError
  >;
  workflow: TransferringMessagesStage;
}): ReactNode {
  const { resolving, resolve } = useResolveTransferMessagesError(
    resolveTransferMessagesError,
    workflow
  );

  return (
    <AxoDialog.Root
      open
      onOpenChange={isOpen => {
        if (!isOpen) {
          resolve('relink');
        }
      }}
    >
      <AxoDialog.Content size="sm" escape="cancel-is-destructive">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n('icu:Preferences--LinkedDevices--FailedToUploadError--title')}
          </AxoDialog.Title>
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            <div className={tw('mb-2')}>
              {i18n(
                'icu:Preferences--LinkedDevices--FailedToUploadError--description'
              )}
            </div>
          </AxoDialog.Description>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions width="fill" forceAlwaysBreakToSeparateLines>
            <AxoDialog.Action
              variant="strong-primary"
              pending={resolving === 'relink'}
              disabled={Boolean(resolving)}
              onClick={() => resolve('relink')}
            >
              {i18n(
                'icu:Preferences--LinkedDevices--FailedToUploadError--retry'
              )}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="subtle-secondary"
              pending={resolving === 'continue'}
              disabled={Boolean(resolving)}
              onClick={() => resolve('continue')}
            >
              {i18n(
                'icu:Preferences--LinkedDevices--FailedToUploadError--continue-no-transfer'
              )}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

/** @testexport */
export function ContactSupportDialog({
  contactSupport,
  i18n,
  open,
  setClosed,
  viewDebugLog,
}: {
  i18n: LocalizerType;
  contactSupport: (options: { shareDebugLog: boolean }) => Promise<void>;
  open: boolean;
  setClosed: () => void;
  viewDebugLog: () => void;
}): ReactNode {
  const debugLogCheckboxId = useId();
  const [shareDebugLog, setShareDebugLog] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

  return (
    <AxoDialog.Root
      open={open}
      onOpenChange={newOpen => {
        if (!newOpen) {
          setClosed();
        }
      }}
    >
      <AxoDialog.Content size="md" escape="cancel-is-noop">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n(
              'icu:Preferences--LinkedDevices--ContactSupportDialog--title'
            )}
          </AxoDialog.Title>
        </AxoDialog.Header>
        <AxoDialog.Body>
          <AxoDialog.Description>
            {i18n(
              'icu:Preferences--LinkedDevices--ContactSupportDialog--description'
            )}
          </AxoDialog.Description>
          <div className={tw('mt-5 mb-7 flex items-center')}>
            <div className={tw('me-2')}>
              <AxoCheckbox.Root
                checked={shareDebugLog}
                id={debugLogCheckboxId}
                onCheckedChange={checked => setShareDebugLog(checked)}
                variant="round"
              />
            </div>
            <label htmlFor={debugLogCheckboxId} className={tw('grow')}>
              {i18n(
                'icu:Preferences--LinkedDevices--ContactSupportDialog--include-log-checkbox'
              )}
            </label>
            <div>
              <AxoButton.Root
                variant="subtle-secondary"
                size="md"
                onClick={() => viewDebugLog()}
              >
                {i18n(
                  'icu:Preferences--LinkedDevices--ContactSupportDialog--view'
                )}
              </AxoButton.Root>
            </div>
          </div>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.Action
              variant="subtle-secondary"
              onClick={() => setClosed()}
            >
              {i18n(
                'icu:Preferences--LinkedDevices--ContactSupportDialog--no-thanks'
              )}
            </AxoDialog.Action>
            <AxoDialog.Action
              variant="strong-primary"
              pending={isSharing}
              onClick={async () => {
                setIsSharing(true);
                await contactSupport({ shareDebugLog });
                setIsSharing(false);
              }}
            >
              <AxoSymbol.InlineGlyph symbol="open" label={null} />{' '}
              {i18n(
                'icu:Preferences--LinkedDevices--ContactSupportDialog--contact-support'
              )}
            </AxoDialog.Action>
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function ChooseTransferMessagesDialog({
  cancelLinking,
  i18n,
  sendInfoForLink,
  workflow,
}: {
  cancelLinking: ActionCreator<typeof doCancelLinking>;
  i18n: LocalizerType;
  sendInfoForLink: ActionCreator<typeof doSendInfoForLink>;
  workflow: ChoosingTransferMessagesStage;
}): ReactNode {
  return (
    <AxoDialog.Root
      open
      onOpenChange={open => {
        if (!open) {
          cancelLinking();
        }
      }}
    >
      <AxoDialog.Content size="md" escape="cancel-is-destructive">
        <AxoDialog.Header>
          <AxoDialog.Title>
            {i18n(
              'icu:Preferences--LinkedDevices--ChooseTransferMessageDialog--title'
            )}
          </AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <div className={tw('h-4')} />
          <AxoContactList.Root>
            <AxoContactList.Item
              key="transfer-messages"
              avatar={
                <div
                  className={tw(
                    'flex size-9 flex-col items-center justify-center rounded-full',
                    'bg-accent-tint text-(--axo-color-legacy-official-chat-badge-text)'
                  )}
                >
                  <AxoSymbol.Icon
                    size={18}
                    symbol="message-check"
                    label={null}
                  />
                </div>
              }
              title={i18n(
                'icu:Preferences--LinkedDevices--ChooseTransferMessageDialog--linkNSync--title'
              )}
              description={
                <div>
                  {i18n(
                    'icu:Preferences--LinkedDevices--ChooseTransferMessageDialog--linkNSync--description'
                  )}
                </div>
              }
              allowDescriptionOverflow
              onClick={() => {
                sendInfoForLink({
                  willTransferMessages: true,
                  candidateDeviceInfo: workflow.candidateDeviceInfo,
                  workflow,
                });
              }}
            />
          </AxoContactList.Root>
          <div className={tw('h-4')} />
          <AxoContactList.Root>
            <AxoContactList.Item
              key="do-not-transfer"
              avatar={
                <div
                  className={tw(
                    'flex size-9 flex-col items-center justify-center rounded-full',
                    'bg-accent-tint text-(--axo-color-legacy-official-chat-badge-text)'
                  )}
                >
                  <AxoSymbol.Icon
                    size={18}
                    symbol="message-check"
                    label={null}
                  />
                </div>
              }
              title={i18n(
                'icu:Preferences--LinkedDevices--ChooseTransferMessageDialog--doNotTransfer--title'
              )}
              description={
                <div>
                  {i18n(
                    'icu:Preferences--LinkedDevices--ChooseTransferMessageDialog--doNotTransfer--description'
                  )}
                </div>
              }
              allowDescriptionOverflow
              onClick={() => {
                sendInfoForLink({
                  willTransferMessages: false,
                  candidateDeviceInfo: workflow.candidateDeviceInfo,
                  workflow,
                });
              }}
            />
          </AxoContactList.Root>
        </AxoDialog.Body>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

// TODO: it might be a good idea to pop a confirmation dialog if the user clicks cancel here
function TransferringMessagesProgressDialog({
  cancelLinking,
  i18n,
}: {
  cancelLinking: ActionCreator<typeof doCancelLinking>;
  i18n: LocalizerType;
}): ReactNode {
  return (
    <AxoDialog.Root
      open
      onOpenChange={isOpen => {
        if (!isOpen) {
          cancelLinking();
        }
      }}
    >
      <AxoDialog.Content size="md" escape="cancel-is-destructive">
        <AxoDialog.Body>
          <div className={tw('text-center')}>
            <AxoDialog.Title>
              <div className={tw('mb-9 type-title-small')}>
                {i18n(
                  'icu:Preferences--LinkedDevices--TransferringMessagesDialog--title'
                )}
              </div>
            </AxoDialog.Title>
            <div className={tw('mt-6 mb-8')}>
              <div className={tw('mx-auto mb-4 w-82.5')}>
                <ProgressBar
                  fractionComplete={null}
                  isRTL={i18n.getLocaleDirection() === 'rtl'}
                />
              </div>
              <AxoDialog.Description>
                <p className={tw('type-body-small text-secondary')}>
                  {i18n(
                    'icu:Preferences--LinkedDevices--TransferringMessagesDialog--do-not-close'
                  )}
                </p>
              </AxoDialog.Description>
            </div>
          </div>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <div className={tw('mx-auto')}>
            <AxoDialog.Actions>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={cancelLinking}
              >
                {i18n('icu:cancel')}
              </AxoDialog.Action>
            </AxoDialog.Actions>
          </div>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function LinkingDeviceProgressDialog({
  cancelLinking,
  i18n,
}: {
  cancelLinking: ActionCreator<typeof doCancelLinking>;
  i18n: LocalizerType;
}): ReactNode {
  const [shouldShowProgress, setShouldShowProgress] = useState(false);

  useEffect(() => {
    setTimeout(() => {
      setShouldShowProgress(true);
    }, 300);
  }, [setShouldShowProgress]);

  return (
    <AxoDialog.Root
      open
      onOpenChange={isOpen => {
        if (!isOpen) {
          cancelLinking();
        }
      }}
    >
      <AxoDialog.Content size="md" escape="cancel-is-destructive">
        <AxoDialog.Body>
          <div className={tw('text-center')}>
            <AxoDialog.Title>
              <div className={tw('mb-9 type-title-small')}>
                {i18n(
                  'icu:Preferences--LinkedDevices--LinkingDeviceDialog--title'
                )}
              </div>
            </AxoDialog.Title>
            <div className={tw('mt-6 mb-8')}>
              {shouldShowProgress && (
                <div className={tw('mx-auto mb-4 w-82.5')}>
                  <ProgressBar
                    fractionComplete={null}
                    isRTL={i18n.getLocaleDirection() === 'rtl'}
                  />
                </div>
              )}
              <AxoDialog.Description>
                <p className={tw('type-body-small text-secondary')}>
                  {i18n(
                    'icu:Preferences--LinkedDevices--LinkingDeviceDialog--progress'
                  )}
                </p>
              </AxoDialog.Description>
            </div>
          </div>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <div className={tw('mx-auto')}>
            <AxoDialog.Actions>
              <AxoDialog.Action
                variant="subtle-secondary"
                onClick={cancelLinking}
              >
                {i18n('icu:cancel')}
              </AxoDialog.Action>
            </AxoDialog.Actions>
          </div>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function EditDeviceNameDialog({
  i18n,
  device,
  setClosed,
  renameDevice,
}: {
  i18n: LocalizerType;
  device: DeviceInfo | null;
  setClosed: () => unknown;
  renameDevice: ActionCreator<typeof doRenameDevice>;
}): ReactNode {
  const [shouldShowErrorDialog, setShouldShowErrorDialog] = useState(false);

  return (
    <>
      <AxoDialog.Root
        open={device ?? false}
        onOpenChange={newIsOpen => {
          if (!newIsOpen) {
            setClosed();
          }
        }}
      >
        {openDevice => (
          <AxoDialog.Content size="md" escape="cancel-is-noop">
            <EditDeviceNameForm
              i18n={i18n}
              device={openDevice}
              setClosed={setClosed}
              renameDevice={renameDevice}
              onError={() => setShouldShowErrorDialog(true)}
            />
          </AxoDialog.Content>
        )}
      </AxoDialog.Root>
      <AxoAlertDialog.Root
        open={shouldShowErrorDialog}
        onOpenChange={open => {
          if (!open) {
            setShouldShowErrorDialog(false);
          }
        }}
      >
        <AxoAlertDialog.Content escape="cancel-is-noop">
          <AxoAlertDialog.Body>
            <AxoAlertDialog.Title>
              {i18n(
                'icu:Preferences--LinkedDevices--EditDeviceNameDialog--ErrorDialog--title'
              )}
            </AxoAlertDialog.Title>
            <AxoAlertDialog.Description>
              {i18n(
                'icu:Preferences--LinkedDevices--EditDeviceNameDialog--ErrorDialog--description'
              )}
            </AxoAlertDialog.Description>
          </AxoAlertDialog.Body>
          <AxoAlertDialog.Footer>
            <AxoAlertDialog.Action
              variant="strong-primary"
              onClick={() => setShouldShowErrorDialog(false)}
            >
              {i18n('icu:ok')}
            </AxoAlertDialog.Action>
          </AxoAlertDialog.Footer>
        </AxoAlertDialog.Content>
      </AxoAlertDialog.Root>
    </>
  );
}

type EditDeviceNameFormProps = Readonly<{
  i18n: LocalizerType;
  device: DeviceInfo;
  setClosed: () => unknown;
  renameDevice: ActionCreator<typeof doRenameDevice>;
  onError: () => void;
}>;

/** Unmounts with the dialog's content, so each opening starts fresh */
function EditDeviceNameForm(props: EditDeviceNameFormProps): ReactNode {
  const [pending, setPending] = useState(false);
  const [name, setName] = useState(
    props.device.name ??
      props.i18n('icu:Preferences--LinkedDevices--DeviceList--defaultName')
  );
  const disabled = name === props.device.name || !name;

  return (
    <>
      <AxoDialog.Header>
        <AxoDialog.Title>
          {props.i18n(
            'icu:Preferences--LinkedDevices--EditDeviceNameDialog--title'
          )}
        </AxoDialog.Title>
        <AxoDialog.Close />
      </AxoDialog.Header>
      <AxoDialog.Body>
        <div className={tw('mt-3 mb-8')}>
          <AxoTextField.Root
            maxBytes={DEVICE_NAME_MAX_BYTES}
            maxGraphemes={DEVICE_NAME_MAX_GRAPHEMES}
            onValueChange={newName => setName(newName)}
            value={name}
          >
            <AxoTextField.Input
              autoFocus
              autoComplete="new-password"
              placeholder={props.i18n(
                'icu:StandaloneRegistration--CreatePIN--confirming--placeholder'
              )}
            />
          </AxoTextField.Root>
        </div>
      </AxoDialog.Body>
      <AxoDialog.Footer>
        <AxoDialog.Actions>
          <AxoDialog.Action
            disabled={pending}
            variant="subtle-secondary"
            onClick={props.setClosed}
          >
            {props.i18n('icu:cancel')}
          </AxoDialog.Action>
          <AxoDialog.Action
            disabled={disabled}
            pending={pending}
            variant="strong-primary"
            onClick={() => {
              if (name.length === 0) {
                throw new Error('EditDeviceNameDialog: name was not provided!');
              }

              const onComplete = (status: 'error' | 'success') => {
                if (status === 'success') {
                  props.setClosed();
                } else if (status === 'error') {
                  setPending(false);
                  props.onError();
                } else {
                  throw missingCaseError(status);
                }
              };

              props.renameDevice({ id: props.device.id, name, onComplete });
              setPending(true);
            }}
          >
            {props.i18n('icu:done')}
          </AxoDialog.Action>
        </AxoDialog.Actions>
      </AxoDialog.Footer>
    </>
  );
}

function ConfirmUnlinkDialog({
  device,
  i18n,
  removeDevice,
  setClosed,
}: {
  device: DeviceInfo | null;
  i18n: LocalizerType;
  removeDevice: ActionCreator<typeof doRemoveDevice>;
  setClosed: () => unknown;
}): ReactNode {
  const [pending, setPending] = useState(false);
  const [shouldShowErrorDialog, setShouldShowErrorDialog] = useState(false);

  return (
    <>
      <AxoDialog.Root
        open={device ?? false}
        onOpenChange={newIsOpen => {
          if (!newIsOpen) {
            setClosed();
          }
        }}
      >
        {openDevice => (
          <AxoDialog.Content size="sm" escape="cancel-is-noop">
            <AxoDialog.Header>
              <AxoDialog.Title>
                {i18n(
                  'icu:Preferences--LinkedDevices--ConfirmUnlinkDialog--title',
                  {
                    name:
                      openDevice.name ??
                      i18n(
                        'icu:Preferences--LinkedDevices--DeviceList--defaultName'
                      ),
                  }
                )}
              </AxoDialog.Title>
            </AxoDialog.Header>
            <AxoDialog.Body>
              {i18n(
                'icu:Preferences--LinkedDevices--ConfirmUnlinkDialog--description'
              )}
            </AxoDialog.Body>
            <AxoDialog.Footer>
              <AxoDialog.Actions width="fill">
                <AxoDialog.Action
                  disabled={pending}
                  variant="subtle-secondary"
                  onClick={setClosed}
                >
                  {i18n('icu:cancel')}
                </AxoDialog.Action>
                <AxoDialog.Action
                  variant="subtle-destructive"
                  pending={pending}
                  onClick={() => {
                    const onComplete = (status: 'error' | 'success') => {
                      setPending(false);

                      if (status === 'success') {
                        setClosed();
                      } else if (status === 'error') {
                        setShouldShowErrorDialog(true);
                      } else {
                        throw missingCaseError(status);
                      }
                    };

                    removeDevice({
                      id: openDevice.id,
                      name: openDevice.name,
                      onComplete,
                    });
                    setPending(true);
                  }}
                >
                  {i18n(
                    'icu:Preferences--LinkedDevices--ConfirmUnlinkDialog--unlinkButton'
                  )}
                </AxoDialog.Action>
              </AxoDialog.Actions>
            </AxoDialog.Footer>
          </AxoDialog.Content>
        )}
      </AxoDialog.Root>
      <AxoAlertDialog.Root
        open={shouldShowErrorDialog}
        onOpenChange={open => {
          if (!open) {
            setShouldShowErrorDialog(false);
          }
        }}
      >
        <AxoAlertDialog.Content escape="cancel-is-noop">
          <AxoAlertDialog.Body>
            <AxoAlertDialog.Title>
              {i18n(
                'icu:Preferences--LinkedDevices--ConfirmUnlinkDialog--ErrorDialog--title'
              )}
            </AxoAlertDialog.Title>
            <AxoAlertDialog.Description>
              {i18n(
                'icu:Preferences--LinkedDevices--ConfirmUnlinkDialog--ErrorDialog--description'
              )}
            </AxoAlertDialog.Description>
          </AxoAlertDialog.Body>
          <AxoAlertDialog.Footer>
            <AxoAlertDialog.Action
              variant="strong-primary"
              onClick={() => setShouldShowErrorDialog(false)}
            >
              {i18n('icu:ok')}
            </AxoAlertDialog.Action>
          </AxoAlertDialog.Footer>
        </AxoAlertDialog.Content>
      </AxoAlertDialog.Root>
    </>
  );
}

function LearnMoreDialog({
  i18n,
  isOpen,
  setClosed,
  theme,
}: {
  i18n: LocalizerType;
  isOpen: boolean;
  setClosed: () => unknown;
  theme: ThemeType;
}): ReactNode {
  return (
    <AxoDialog.Root
      open={isOpen}
      onOpenChange={newIsOpen => {
        if (!newIsOpen) {
          setClosed();
        }
      }}
    >
      <AxoDialog.Content size="md" escape="cancel-is-noop">
        <AxoDialog.Header floating>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <div className={tw('flex flex-col items-center')}>
            <img src={`images/linked-devices--about--${theme}.svg`} alt="" />
            <div className={tw('mb-6 type-title-medium text-primary')}>
              {i18n('icu:Preferences--LinkedDevices--LearnMoreDialog--title')}
            </div>
            <div className={tw('text-primary')}>
              <div className={tw('mb-6 flex')}>
                <div>
                  <AxoSymbol.Icon size={20} symbol="lock" label={null} />
                </div>
                <div className={tw('ms-3.5')}>
                  {i18n(
                    'icu:Preferences--LinkedDevices--LearnMoreDialog--bullet1'
                  )}
                </div>
              </div>
              <div className={tw('mb-6 flex')}>
                <div>
                  <AxoSymbol.Icon size={20} symbol="message" label={null} />
                </div>
                <div className={tw('ms-3.5')}>
                  {i18n(
                    'icu:Preferences--LinkedDevices--LearnMoreDialog--bullet2'
                  )}
                </div>
              </div>
              <div className={tw('flex')}>
                <div>
                  <AxoSymbol.Icon size={20} symbol="download" label={null} />
                </div>
                <div className={tw('ms-3.5')}>
                  <I18n
                    i18n={i18n}
                    id="icu:Preferences--LinkedDevices--LearnMoreDialog--bullet3"
                    components={{
                      linkToSignal: parts => {
                        return (
                          <a
                            className={tw('no-underline')}
                            href="https://signal.org/download"
                          >
                            {parts}
                          </a>
                        );
                      },
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </AxoDialog.Body>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

function DeviceMissingDialog({
  i18n,
  device,
  setClosed,
}: {
  i18n: LocalizerType;
  device: DeviceToShow | undefined;
  setClosed: () => unknown;
}): ReactNode {
  return (
    <AxoAlertDialog.Root
      open={device ?? false}
      onOpenChange={newIsOpen => {
        if (!newIsOpen) {
          setClosed();
        }
      }}
    >
      {({ createdAt }) => (
        <AxoAlertDialog.Content escape="cancel-is-noop">
          <AxoAlertDialog.Body>
            <AxoAlertDialog.Title>
              {i18n(
                'icu:notification--YouLinkedDevice--DeviceMissingDialog--title'
              )}
            </AxoAlertDialog.Title>
            <AxoAlertDialog.Description>
              {i18n(
                'icu:notification--YouLinkedDevice--DeviceMissingDialog--description',
                {
                  day: formatDayForLinkedDeviceNotification(createdAt),
                  time: formatTimeForLinkedDeviceNotification(createdAt),
                }
              )}
            </AxoAlertDialog.Description>
          </AxoAlertDialog.Body>
          <AxoAlertDialog.Footer>
            <AxoAlertDialog.Action variant="strong-primary" onClick={setClosed}>
              {i18n('icu:ok')}
            </AxoAlertDialog.Action>
          </AxoAlertDialog.Footer>
        </AxoAlertDialog.Content>
      )}
    </AxoAlertDialog.Root>
  );
}
