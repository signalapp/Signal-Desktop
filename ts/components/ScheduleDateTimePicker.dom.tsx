// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { JSX } from 'react';

import { tw } from '@signalapp/axo/tw';
import type { LocalizerType } from '../types/Util.std.ts';

const ROUNDING_MINUTES = 5;
const LOCAL_TIME_ZONE = new Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * Formats a date as `yyyy-MM-dd` using the user's local timezone (matching how
 * `parseScheduledDateTime` interprets the input). Using `toISOString()` here
 * would produce a UTC date, which can be a day off for users near midnight.
 */
function getLocalDateInputValue(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Rounds a timestamp up to the next 5-minute boundary. This keeps scheduled
 * times predictable and avoids sending immediately after scheduling.
 */
export function roundScheduledTimestamp(timestamp: number): number {
  const minutes = timestamp / 1000 / 60;
  const roundedMinutes =
    Math.ceil(minutes / ROUNDING_MINUTES) * ROUNDING_MINUTES;
  return roundedMinutes * 60 * 1000;
}

/**
 * Returns a sensible default date/time for the pickers: roughly an hour from
 * now, rounded up to the next 5 minutes. Using a fixed time (e.g. "10:00")
 * usually produces a time in the past and an immediate validation error.
 */
export function getDefaultScheduleInputValue(date: Date = new Date()): {
  date: string;
  time: string;
} {
  const timestamp = roundScheduledTimestamp(date.getTime() + 60 * 60 * 1000);
  const rounded = new Date(timestamp);
  return {
    date: getLocalDateInputValue(rounded),
    time: `${String(rounded.getHours()).padStart(2, '0')}:${String(
      rounded.getMinutes()
    ).padStart(2, '0')}`,
  };
}

/**
 * Splits a timestamp into the local `date` (`yyyy-MM-dd`) and `time` (`HH:mm`)
 * input values used by the pickers.
 */
export function getScheduleInputValue(timestamp: number): {
  date: string;
  time: string;
} {
  const date = new Date(timestamp);
  return {
    date: getLocalDateInputValue(date),
    time: `${String(date.getHours()).padStart(2, '0')}:${String(
      date.getMinutes()
    ).padStart(2, '0')}`,
  };
}

/**
 * Parses the `date` (`yyyy-MM-dd`) and `time` (`HH:mm`) input values into a
 * timestamp, or `undefined` if they don't form a valid date.
 */
export function parseScheduledDateTime(
  date: string,
  time: string
): number | undefined {
  const timestamp = new Date(`${date}T${time}`).getTime();
  return Number.isNaN(timestamp) ? undefined : timestamp;
}

export type Props = {
  i18n: LocalizerType;
  date: string;
  time: string;
  onDateChange: (date: string) => void;
  onTimeChange: (time: string) => void;
  error: string | null;
};

export function ScheduleDateTimePicker({
  i18n,
  date,
  time,
  onDateChange,
  onTimeChange,
  error,
}: Props): JSX.Element {
  return (
    <div className={tw('flex flex-col gap-3')}>
      <div className={tw('flex items-center gap-3')}>
        <input
          type="date"
          value={date}
          onChange={e => onDateChange(e.target.value)}
          min={getLocalDateInputValue()}
          className={tw('rounded-lg border border-primary px-3 py-2')}
        />
        <input
          type="time"
          value={time}
          onChange={e => onTimeChange(e.target.value)}
          step={300}
          className={tw('rounded-lg border border-primary px-3 py-2')}
        />
      </div>

      <div className={tw('text-secondary')}>
        {i18n('icu:ScheduledMessages__timezone', {
          timezone: LOCAL_TIME_ZONE,
        })}
      </div>

      {error && <div className={tw('text-destructive')}>{error}</div>}
    </div>
  );
}
