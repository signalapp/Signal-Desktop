// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useState, type JSX } from 'react';

import type { LocalizerType } from '../types/Util.std.ts';
import { formatFileSize } from '../util/formatFileSize.std.ts';
import { roundFractionForProgressBar } from '../util/numbers.std.ts';
import { ProgressBar } from './ProgressBar.dom.tsx';
import { Button, ButtonSize, ButtonVariant } from './Button.dom.tsx';
import { BackupMediaDownloadCancelConfirmationDialog } from './BackupMediaDownloadCancelConfirmationDialog.dom.tsx';

export type PropsType = Readonly<{
  i18n: LocalizerType;
  completedBytes: number;
  totalBytes: number;
  isPaused: boolean;
  isPausedForCall: boolean;
  handleCancel: VoidFunction;
  handleResume: VoidFunction;
  handlePause: VoidFunction;
}>;

export function BackupMediaDownloadProgressSettings({
  i18n,
  completedBytes,
  totalBytes,
  isPaused,
  isPausedForCall,
  handleCancel,
  handleResume,
  handlePause,
}: PropsType): JSX.Element | null {
  const [isShowingCancelConfirmation, setIsShowingCancelConfirmation] =
    useState(false);
  const isRTL = i18n.getLocaleDirection() === 'rtl';
  if (totalBytes <= 0) {
    return null;
  }

  const fractionComplete = roundFractionForProgressBar(
    completedBytes / totalBytes
  );

  const isCompleted = fractionComplete === 1;

  if (isCompleted) {
    return null;
  }

  const progressHint = i18n(
    'icu:BackupMediaDownloadProgressSettings__progressbar-hint',
    {
      currentSize: formatFileSize(completedBytes),
      totalSize: formatFileSize(totalBytes),
      fractionComplete,
    }
  );

  let title: string;
  let description: string;
  let actionButton: JSX.Element | undefined;

  if (isPaused) {
    title = i18n('icu:BackupMediaDownloadProgressSettings__paused--title');
    description = i18n(
      'icu:BackupMediaDownloadProgressSettings__paused--description',
      {
        resumeButtonText: i18n(
          'icu:BackupMediaDownloadProgressSettings__button-resume'
        ),
      }
    );
    actionButton = (
      <Button
        onClick={handleResume}
        variant={ButtonVariant.Secondary}
        size={ButtonSize.Small}
      >
        {i18n('icu:BackupMediaDownloadProgressSettings__button-resume')}
      </Button>
    );
  } else if (isPausedForCall) {
    // Downloads resume on their own after the call, so there's no button
    title = i18n('icu:BackupMediaDownloadProgressSettings__paused--title');
    description = i18n(
      'icu:BackupMediaDownloadProgressSettings__paused-for-call--description'
    );
  } else {
    title = i18n('icu:BackupMediaDownloadProgressSettings__title-in-progress');
    description = progressHint;
    actionButton = (
      <Button
        onClick={handlePause}
        variant={ButtonVariant.Secondary}
        size={ButtonSize.Small}
      >
        {i18n('icu:BackupMediaDownloadProgressSettings__button-pause')}
      </Button>
    );
  }

  return (
    <div className="BackupMediaDownloadProgressSettings">
      <div className="BackupMediaDownloadProgressSettings__content">
        <div>{title}</div>
        <div>
          <ProgressBar fractionComplete={fractionComplete} isRTL={isRTL} />
        </div>
        <div className="BackupMediaDownloadProgressSettings__description">
          {description}
        </div>
      </div>
      <div className="BackupMediaDownloadProgressSettings__buttons">
        {actionButton}
        <Button
          onClick={() => setIsShowingCancelConfirmation(true)}
          variant={ButtonVariant.SecondaryDestructive}
          size={ButtonSize.Small}
        >
          {i18n('icu:cancel')}
        </Button>
      </div>
      {isShowingCancelConfirmation ? (
        <BackupMediaDownloadCancelConfirmationDialog
          i18n={i18n}
          handleConfirmCancel={handleCancel}
          handleDialogClose={() => setIsShowingCancelConfirmation(false)}
        />
      ) : null}
    </div>
  );
}
