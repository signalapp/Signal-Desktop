// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useMemo, type ReactNode } from 'react';

import { useSelector } from 'react-redux';

import { useLinkedDevicesActions } from '../ducks/linkedDevices.preload.ts';
import { getIntl, getTheme } from '../selectors/user.std.ts';
import { PreferencesLinkedDevicesPage } from '../../components/preferences/linkedDevices/PreferencesLinkedDevicesPage.dom.tsx';
import { getDevices, getWorkflow } from '../selectors/linkedDevices.std.ts';
import { getPreferredCameraId } from '../selectors/items.dom.ts';
import { uploadDebugLogs } from '../../util/uploadDebugLogs.dom.ts';
import { createSupportUrl } from '../../util/createSupportUrl.std.ts';
import { openLinkInWebBrowser } from '../../util/openLinkInWebBrowser.dom.ts';
import { getSelectedLocation } from '../selectors/nav.std.ts';
import { NavTab, SettingsPage } from '../../types/Nav.std.ts';

const viewDebugLog = () => window.IPC.showDebugLog({ mode: 'close' });

export function SmartPreferencesLinkedDevicesPage(): ReactNode {
  const {
    cancelLinking,
    goToQRCodeScanning,
    moveToChoosingTransferMessages,
    refreshDevices,
    removeDevice,
    renameDevice,
    resolveTransferMessagesError,
    sendInfoForLink,
    startLinking,
  } = useLinkedDevicesActions();

  const i18n = useSelector(getIntl);
  const theme = useSelector(getTheme);
  const workflow = useSelector(getWorkflow);
  const devices = useSelector(getDevices);
  const preferredCameraId = useSelector(getPreferredCameraId);
  const location = useSelector(getSelectedLocation);

  const deviceToShow = useMemo(() => {
    if (
      location.tab === NavTab.Settings &&
      location.details.page === SettingsPage.LinkedDevices
    ) {
      return location.details.showDevice;
    }

    return undefined;
  }, [location]);

  const contactSupport = useCallback(
    async ({ shareDebugLog }: { shareDebugLog: boolean }) => {
      let debugLogUrl: string | null = null;
      if (shareDebugLog) {
        debugLogUrl = await uploadDebugLogs();
      }

      const supportURL = createSupportUrl({
        locale: window.SignalContext.getI18nLocale(),
        query: debugLogUrl ? { debugLog: debugLogUrl } : undefined,
      });

      openLinkInWebBrowser(supportURL);
    },
    []
  );

  return (
    <PreferencesLinkedDevicesPage
      cancelLinking={cancelLinking}
      contactSupport={contactSupport}
      devices={devices}
      deviceToShow={deviceToShow}
      goToQRCodeScanning={goToQRCodeScanning}
      i18n={i18n}
      moveToChoosingTransferMessages={moveToChoosingTransferMessages}
      preferredCameraId={preferredCameraId}
      refreshDevices={refreshDevices}
      renameDevice={renameDevice}
      resolveTransferMessagesError={resolveTransferMessagesError}
      removeDevice={removeDevice}
      sendInfoForLink={sendInfoForLink}
      startLinking={startLinking}
      theme={theme}
      workflow={workflow}
      viewDebugLog={viewDebugLog}
    />
  );
}
