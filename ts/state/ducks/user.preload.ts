// Copyright 2019 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReadonlyDeep } from 'type-fest';
import { requestManualConnect } from '../../textsecure/WebAPI.preload.ts';
import type {
  HourCycleOverride,
  LocaleMessagesType,
} from '../../types/I18N.std.ts';
import { clearDateTimeFormatterCache } from '../../util/formatTimestamp.dom.ts';
import { setupI18n } from '../../util/setupI18n.dom.tsx';
import type { AsyncStateThunk } from '../types.std.ts';
import type { LocalizerType } from '../../types/Util.std.ts';
import type { MenuOptionsType } from '../../types/menu.std.ts';
import { noopAction, type NoopActionType } from './noop.std.ts';
import type { AciString, PniString } from '../../types/ServiceId.std.ts';
import OS from '../../util/os/osPreload.dom.ts';
import { ThemeType } from '../../types/Util.std.ts';
import type { BoundActionCreatorsMapObject } from '../../hooks/useBoundActions.std.ts';
import { useBoundActions } from '../../hooks/useBoundActions.std.ts';

// State

// oxlint-disable-next-line signal-desktop/enforce-type-alias-readonlydeep
export type UserStateType = Readonly<{
  hourCycleOverride: HourCycleOverride;
  i18n: LocalizerType;
  isMainWindowFullScreen: boolean;
  isMainWindowMaximized: boolean;
  localeMessages: LocaleMessagesType;
  menuOptions: MenuOptionsType;
  osName: 'linux' | 'macos' | 'windows' | undefined;
  ourAci: AciString | undefined;
  ourConversationId: string | undefined;
  ourDeviceId: number | undefined;
  ourNumber: string | undefined;
  ourPni: PniString | undefined;
  platform: string;
  regionCode: string | undefined;
  theme: ThemeType;
  version: string;
}>;

// Actions

type UserChangedActionType = ReadonlyDeep<{
  type: 'USER_CHANGED';
  payload: {
    ourConversationId?: string;
    ourDeviceId?: number;
    ourAci?: AciString;
    ourPni?: PniString;
    ourNumber?: string;
    regionCode?: string;
    theme?: ThemeType;
    isMainWindowMaximized?: boolean;
    isMainWindowFullScreen?: boolean;
    menuOptions?: MenuOptionsType;
  };
}>;

export const ERASE_STORAGE_SERVICE = 'user/ERASE_STORAGE_SERVICE_STATE';
export type EraseStorageServiceStateAction = ReadonlyDeep<{
  type: typeof ERASE_STORAGE_SERVICE;
}>;

type HourCycleOverrideChangedActionType = ReadonlyDeep<{
  type: 'user/HOUR_CYCLE_OVERRIDE_CHANGED';
  payload: { hourCycleOverride: HourCycleOverride };
}>;

export type UserActionType = ReadonlyDeep<
  | UserChangedActionType
  | EraseStorageServiceStateAction
  | HourCycleOverrideChangedActionType
>;

// Action Creators

export const actions = {
  eraseStorageServiceState,
  setHourCycleOverride,
  userChanged,
  manualReconnect,
};

export const useUserActions = (): BoundActionCreatorsMapObject<
  typeof actions
> => useBoundActions(actions);

function eraseStorageServiceState(): EraseStorageServiceStateAction {
  return {
    type: ERASE_STORAGE_SERVICE,
  };
}

function userChanged(attributes: {
  ourConversationId?: string;
  ourDeviceId?: number;
  ourNumber?: string;
  ourAci?: AciString;
  ourPni?: PniString;
  regionCode?: string;
  theme?: ThemeType;
  isMainWindowMaximized?: boolean;
  isMainWindowFullScreen?: boolean;
  menuOptions?: MenuOptionsType;
}): UserChangedActionType {
  return {
    type: 'USER_CHANGED',
    payload: attributes,
  };
}

function setHourCycleOverride(
  hourCycleOverride: HourCycleOverride
): AsyncStateThunk<HourCycleOverrideChangedActionType> {
  return async dispatch => {
    await window.SignalContext.Settings.hourCycleOverride.setValue(
      hourCycleOverride
    );
    window.SignalContext.setHourCycleOverride(hourCycleOverride);
    clearDateTimeFormatterCache();
    dispatch({
      type: 'user/HOUR_CYCLE_OVERRIDE_CHANGED',
      payload: { hourCycleOverride },
    });
  };
}

function manualReconnect(): NoopActionType {
  requestManualConnect();

  return noopAction('manualReconnect');
}

const intlNotSetup = () => {
  throw new Error('i18n not yet set up');
};

// Reducer

export function getEmptyState(): UserStateType {
  let osName: 'windows' | 'macos' | 'linux' | undefined;

  if (OS.isWindows()) {
    osName = 'windows';
  } else if (OS.isMacOS()) {
    osName = 'macos';
  } else if (OS.isLinux()) {
    osName = 'linux';
  }

  return {
    hourCycleOverride: null,
    i18n: Object.assign(intlNotSetup, {
      getLocale: intlNotSetup,
      getIntl: intlNotSetup,
      getLocaleMessages: intlNotSetup,
      getLocaleDirection: intlNotSetup,
      getHourCyclePreference: intlNotSetup,
      trackUsage: intlNotSetup,
      stopTrackingUsage: intlNotSetup,
    }),
    isMainWindowMaximized: false,
    isMainWindowFullScreen: false,
    localeMessages: {},
    menuOptions: {
      development: false,
      devTools: false,
      includeSetup: false,
      isNightly: false,
      isProduction: true,
      platform: 'unknown',
    },
    osName,
    ourAci: undefined,
    ourConversationId: 'missing',
    ourDeviceId: 0,
    ourNumber: 'missing',
    ourPni: undefined,
    platform: 'missing',
    regionCode: 'missing',
    theme: ThemeType.light,
    version: '0.0.0',
  };
}

export function reducer(
  state: Readonly<UserStateType> = getEmptyState(),
  action: Readonly<UserActionType>
): UserStateType {
  if (!state) {
    return getEmptyState();
  }

  if (action.type === 'USER_CHANGED') {
    const { payload } = action;

    return {
      ...state,
      ...payload,
    };
  }

  if (action.type === 'user/HOUR_CYCLE_OVERRIDE_CHANGED') {
    return {
      ...state,
      hourCycleOverride: action.payload.hourCycleOverride,
      // A new i18n object re-renders every component that formats times
      i18n: setupI18n(state.i18n.getLocale(), state.localeMessages),
    };
  }

  return state;
}
