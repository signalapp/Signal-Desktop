// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, type JSX } from 'react';
import { useSelector } from 'react-redux';
import { UnsupportedOSDialog } from '../../components/UnsupportedOSDialog.dom.tsx';
import { getIntl } from '../selectors/user.std.ts';
import { getExpirationTimestamp } from '../selectors/expiration.dom.ts';
import type { WidthBreakpoint } from '../../components/_util.std.ts';
import OS from '../../util/os/osPreload.dom.ts';

export type PropsType = Readonly<{
  type: 'warning' | 'error';
  containerWidthBreakpoint: WidthBreakpoint;
}>;

export const SmartUnsupportedOSDialog = memo(function SmartUnsupportedOSDialog(
  ownProps: PropsType
): JSX.Element {
  const i18n = useSelector(getIntl);
  const expirationTimestamp = useSelector(getExpirationTimestamp);
  const osName = OS.getName();

  return (
    <UnsupportedOSDialog
      {...ownProps}
      i18n={i18n}
      expirationTimestamp={expirationTimestamp}
      OS={osName}
    />
  );
});
