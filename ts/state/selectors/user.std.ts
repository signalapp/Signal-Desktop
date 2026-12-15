// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { createSelector } from 'reselect';

import { getIsInFullScreenCall } from './isInFullScreenCall.std.ts';
import { isNightly } from '../../util/version.std.ts';
import { ThemeType } from '../../types/Util.std.ts';

import type { LocalizerType } from '../../types/Util.std.ts';
import type { HourCycleOverride } from '../../types/I18N.std.ts';
import type { AciString, PniString } from '../../types/ServiceId.std.ts';
import type { StateType } from '../reducer.preload.ts';
import type { UserStateType } from '../ducks/user.preload.ts';

export const getUser = (state: StateType): UserStateType => state.user;

export const getHourCycleOverride = createSelector(
  getUser,
  (state: UserStateType): HourCycleOverride => state.hourCycleOverride
);

export const getUserNumber = createSelector(
  getUser,
  (state: UserStateType): string | undefined => state.ourNumber
);

const getUserDeviceId = createSelector(
  getUser,
  (state: UserStateType): number | undefined => state.ourDeviceId
);

export const getRegionCode = createSelector(
  getUser,
  (state: UserStateType): string | undefined => state.regionCode
);

export const getUserConversationId = createSelector(
  getUser,
  (state: UserStateType): string | undefined => state.ourConversationId
);

export const getUserACI = createSelector(
  getUser,
  (state: UserStateType): AciString | undefined => state.ourAci
);

export const getUserPNI = createSelector(
  getUser,
  (state: UserStateType): PniString | undefined => state.ourPni
);

export const getAreWePrimaryDevice = createSelector(
  getUserDeviceId,
  (deviceId: number | undefined): boolean => deviceId === 1
);

export const getIntl = createSelector(
  getUser,
  (state: UserStateType): LocalizerType => state.i18n
);

export const getPlatform = createSelector(
  getUser,
  (state: UserStateType): string => state.platform
);

const getPreferredTheme = createSelector(
  getUser,
  (state: UserStateType): ThemeType => state.theme
);

export const getTheme = createSelector(
  getPreferredTheme,
  getIsInFullScreenCall,
  (theme: ThemeType, inFullScreenCall: boolean): ThemeType => {
    return inFullScreenCall ? ThemeType.dark : theme;
  }
);

export const getVersion = createSelector(
  getUser,
  (state: UserStateType) => state.version
);

/** @testexport */
export const getIsNightly = createSelector(getVersion, isNightly);

export const getIsMainWindowMaximized = createSelector(
  getUser,
  (state: UserStateType): boolean => state.isMainWindowMaximized
);

export const getIsMainWindowFullScreen = createSelector(
  getUser,
  (state: UserStateType): boolean => state.isMainWindowFullScreen
);
