// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { app, systemPreferences } from 'electron';
import { exec } from 'node:child_process';
import {
  checkAvailability as checkAvailabilityWindowsUcv,
  requestVerification as requestVerificationWindowsUcv,
} from '@signalapp/windows-ucv';

import { createLogger } from '../../logging/log.std.ts';
import OS from './osMain.node.ts';
import { missingCaseError } from '../missingCaseError.std.ts';
import { toLogFormat } from '../../types/errors.std.ts';

const log = createLogger('promptOSAuthMain');

export type PromptOSAuthReasonType =
  | 'enable-backups'
  | 'link-device'
  | 'plaintext-export'
  | 'view-aep';

export type PromptOSAuthResultType =
  | 'canceled'
  | 'error'
  | 'success'
  | 'unauthorized'
  | 'unsupported';

/**
 * Use an OS API to request the user to authenticate themselves as a security check
 * before viewing sensitive account credentials.
 * Return values: 'success' indicates successful authentication.
 * 'canceled' indicates the user dismissed the prompt.
 * 'unauthorized' indicates authentication is possible, but failed.
 * 'unsupported' indicates the OS is not supported. Authentication can be skipped
 * or user asked to use a fallback method (e.g. using the primary mobile device).
 */
export async function promptOSAuth({
  reason,
  localeString,
}: {
  reason: PromptOSAuthReasonType;
  localeString: string | undefined;
}): Promise<PromptOSAuthResultType> {
  if (OS.isWindows()) {
    return promptOSAuthWindows(localeString ?? '');
  }

  if (OS.isMacOS()) {
    return promptOSAuthMacOS(localeString ?? '');
  }

  if (OS.isLinux()) {
    return promptOSAuthLinux(reason);
  }

  return 'unsupported';
}

async function promptOSAuthMacOS(
  text: string
): Promise<PromptOSAuthResultType> {
  try {
    await systemPreferences.promptTouchID(text);
    return 'success';
  } catch {
    // Electron doesn't expose the reason, and macOS handles failed attempts itself
    return 'canceled';
  }
}

async function promptOSAuthWindows(
  text: string
): Promise<PromptOSAuthResultType> {
  // For Windows a verification device is required for the UserConsentVerifier API.
  const availability = await checkAvailabilityWindowsUcv();
  log.info(`Windows UCV availability=${availability}`);
  if (availability !== 'available') {
    return 'unsupported';
  }

  try {
    const result = await requestVerificationWindowsUcv(text);
    if (result === 'verified') {
      return 'success';
    }
    if (result === 'canceled') {
      return 'canceled';
    }
    return 'unauthorized';
  } catch (error) {
    log.error('Error requesting Windows UCV', toLogFormat(error));
    return 'error';
  }
}

async function promptOSAuthLinux(
  reason: PromptOSAuthReasonType
): Promise<PromptOSAuthResultType> {
  try {
    const isAvailable = await isPromptOSAuthAvailableLinux(reason);
    if (!isAvailable) {
      return 'unsupported';
    }
  } catch (e) {
    log.error(
      'promptOSAuthLinux: error when checking for os auth availability',
      toLogFormat(e)
    );
    return 'error';
  }

  // Avoid string interpolation in exec() command
  let command: string;
  if (reason === 'enable-backups') {
    command =
      'pkcheck -u --process $$ --action-id org.signalapp.enable-backups';
  } else if (reason === 'link-device') {
    command = 'pkcheck -u --process $$ --action-id org.signalapp.link-device';
  } else if (reason === 'plaintext-export') {
    command =
      'pkcheck -u --process $$ --action-id org.signalapp.plaintext-export';
  } else if (reason === 'view-aep') {
    command = 'pkcheck -u --process $$ --action-id org.signalapp.view-aep';
  } else {
    throw missingCaseError(reason);
  }

  return new Promise(resolve => {
    exec(command).on('exit', code => {
      if (code === 0) {
        resolve('success');
      } else if (code === 3) {
        // pkcheck exits with 3 when the user dismisses the dialog
        resolve('canceled');
      } else {
        log.warn(`promptOSAuthLinux: Got code ${code} from call to pkcheck`);
        resolve('error');
      }
    });
  });
}

async function isPromptOSAuthAvailableLinux(
  reason: PromptOSAuthReasonType
): Promise<boolean> {
  const isPkCheckInstalled = await new Promise<boolean>((resolve, _reject) => {
    exec('command -v pkcheck').on('exit', code => {
      resolve(code === 0);
    });
  });
  if (!isPkCheckInstalled) {
    log.warn('isPromptOsAuthAvailable: pkcheck not installed');
    return false;
  }

  // Avoid string interpolation in exec() command
  let actionCommand: string;
  if (reason === 'enable-backups') {
    actionCommand = 'pkaction --action-id org.signalapp.enable-backups';
  } else if (reason === 'link-device') {
    actionCommand = 'pkaction --action-id org.signalapp.link-device';
  } else if (reason === 'plaintext-export') {
    actionCommand = 'pkaction --action-id org.signalapp.plaintext-export';
  } else if (reason === 'view-aep') {
    actionCommand = 'pkaction --action-id org.signalapp.view-aep';
  } else {
    throw missingCaseError(reason);
  }

  const isActionRegistered = await new Promise<boolean>((resolve, _reject) => {
    exec(actionCommand).on('exit', code => {
      resolve(code === 0);
    });
  });

  if (!isActionRegistered) {
    if (!app.isPackaged) {
      log.info(
        'isPromptOsAuthAvailable: action not registered due to non-packaged app'
      );
    } else if (OS.isAppImage()) {
      log.warn(
        'isPromptOsAuthAvailable: action not registered due to AppImage'
      );
    } else {
      throw new Error(
        `isPromptOsAuthAvailable: ${reason} action not registered`
      );
    }
  }

  return isActionRegistered;
}
