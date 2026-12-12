// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { tw } from '@signalapp/axo/tw';
import type { LocalizerType } from '../types/Util.std.ts';
import { Modal } from './Modal.dom.tsx';
import { AxoButton } from '@signalapp/axo/AxoButton';
import {
  getDefaultScheduleInputValue,
  parseScheduledDateTime,
  roundScheduledTimestamp,
  ScheduleDateTimePicker,
} from './ScheduleDateTimePicker.dom.tsx';

type PresetOption = {
  id: string;
  label: string;
};

/**
 * Computes a preset's timestamp at click time (rather than at render time) so a
 * modal left open for a while can't produce a time in the past.
 */
function getPresetTimestamp(id: string): number | undefined {
  const now = new Date();

  switch (id) {
    case 'later-today': {
      // At least one hour from now, rounded up to the next 5 minutes. This
      // avoids producing a time in the past late in the evening.
      const laterToday = new Date(now.getTime() + 60 * 60 * 1000);
      laterToday.setMinutes(Math.ceil(laterToday.getMinutes() / 5) * 5, 0, 0);
      return laterToday.getTime();
    }
    case 'tomorrow-morning': {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(8, 0, 0, 0);
      return tomorrow.getTime();
    }
    case 'tomorrow-afternoon': {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(12, 0, 0, 0);
      return tomorrow.getTime();
    }
    case 'tomorrow-evening': {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(18, 0, 0, 0);
      return tomorrow.getTime();
    }
    default:
      return undefined;
  }
}

type Props = {
  i18n: LocalizerType;
  onClose: () => void;
  onSchedule: (timestamp: number) => void;
};

export function ScheduleMessageModal({
  i18n,
  onClose,
  onSchedule,
}: Props): JSX.Element {
  const [selectedPreset, setSelectedPreset] = useState<string | null>(null);
  const [defaults] = useState(getDefaultScheduleInputValue);
  const [customDate, setCustomDate] = useState<string>(defaults.date);
  const [customTime, setCustomTime] = useState<string>(defaults.time);
  const [error, setError] = useState<string | null>(null);

  const presetOptions: ReadonlyArray<PresetOption> = useMemo(
    () => [
      {
        id: 'later-today',
        label: i18n('icu:ScheduledMessages__later-today'),
      },
      {
        id: 'tomorrow-morning',
        label: i18n('icu:ScheduledMessages__tomorrow-morning'),
      },
      {
        id: 'tomorrow-afternoon',
        label: i18n('icu:ScheduledMessages__tomorrow-afternoon'),
      },
      {
        id: 'tomorrow-evening',
        label: i18n('icu:ScheduledMessages__tomorrow-evening'),
      },
    ],
    [i18n]
  );

  const handleSchedule = () => {
    if (selectedPreset === 'custom') {
      const timestamp = parseScheduledDateTime(customDate, customTime);
      if (timestamp == null) {
        setError(i18n('icu:ScheduledMessages__invalid-date'));
        return;
      }

      if (timestamp < Date.now() + 60 * 1000) {
        setError(i18n('icu:ScheduledMessages__must-be-future'));
        return;
      }

      onSchedule(roundScheduledTimestamp(timestamp));
      return;
    }

    if (selectedPreset) {
      const preset = presetOptions.find(opt => opt.id === selectedPreset);
      if (!preset) {
        setError(i18n('icu:ScheduledMessages__invalid-selection'));
        return;
      }

      const timestamp = getPresetTimestamp(preset.id);
      if (timestamp == null || timestamp < Date.now() + 60 * 1000) {
        setError(i18n('icu:ScheduledMessages__must-be-future'));
        return;
      }

      onSchedule(timestamp);
      return;
    }

    setError(i18n('icu:ScheduledMessages__select-option'));
  };

  return (
    <Modal
      modalName="ScheduleMessageModal"
      i18n={i18n}
      onClose={onClose}
      title={i18n('icu:ScheduledMessages__title')}
      hasXButton
      hasFooterDivider
      modalFooter={
        <>
          <AxoButton.Root
            variant="strong-secondary"
            size="md"
            onClick={onClose}
          >
            {i18n('icu:cancel')}
          </AxoButton.Root>
          <AxoButton.Root
            variant="strong-primary"
            size="md"
            onClick={handleSchedule}
          >
            {i18n('icu:ScheduledMessages__schedule')}
          </AxoButton.Root>
        </>
      }
    >
      <div className={tw('flex flex-col gap-3')}>
        {presetOptions.map(preset => (
          <label
            key={preset.id}
            className={tw(
              'flex cursor-pointer items-center rounded-lg border p-3',
              selectedPreset === preset.id
                ? tw('border-selected bg-accent-tint')
                : tw('border-primary hover:bg-surface-secondary')
            )}
          >
            <input
              type="radio"
              name="schedule-preset"
              value={preset.id}
              checked={selectedPreset === preset.id}
              onChange={() => {
                setSelectedPreset(preset.id);
                setError(null);
              }}
              className={tw('me-3')}
            />
            <span>{preset.label}</span>
          </label>
        ))}

        <div className={tw('my-4 flex items-center gap-2')}>
          <div className={tw('flex-1 border-t border-primary')} />
          <span className={tw('text-secondary')}>{i18n('icu:or')}</span>
          <div className={tw('flex-1 border-t border-primary')} />
        </div>

        <label
          className={tw(
            'flex cursor-pointer items-center rounded-lg border p-3',
            selectedPreset === 'custom'
              ? tw('border-selected bg-accent-tint')
              : tw('border-primary hover:bg-surface-secondary')
          )}
        >
          <input
            type="radio"
            name="schedule-preset"
            value="custom"
            checked={selectedPreset === 'custom'}
            onChange={() => {
              setSelectedPreset('custom');
              setError(null);
            }}
            className={tw('me-3')}
          />
          <span>{i18n('icu:ScheduledMessages__pick-a-time')}</span>
        </label>

        {selectedPreset === 'custom' && (
          <div className={tw('ps-8')}>
            <ScheduleDateTimePicker
              i18n={i18n}
              date={customDate}
              time={customTime}
              onDateChange={date => {
                setCustomDate(date);
                setError(null);
              }}
              onTimeChange={time => {
                setCustomTime(time);
                setError(null);
              }}
              error={error}
            />
          </div>
        )}

        {selectedPreset !== 'custom' && error && (
          <div className={tw('ps-8 text-destructive')}>{error}</div>
        )}
      </div>
    </Modal>
  );
}
