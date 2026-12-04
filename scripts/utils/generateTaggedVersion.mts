// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import * as semver from 'semver';

type Options = Readonly<{
  release: string;
  currentVersion: string;
  shortSha: string;
}>;

export function generateTaggedVersion(options: Options): string {
  const { release, currentVersion, shortSha } = options;

  const parsed = semver.parse(currentVersion);
  if (!parsed) {
    throw new Error(`generateTaggedVersion: Invalid version ${currentVersion}`);
  }

  const dateTimeParts = new Intl.DateTimeFormat('en', {
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    month: '2-digit',
    timeZone: 'GMT',
    year: 'numeric',
  }).formatToParts(new Date());
  const dateTimeMap = new Map<string, string>();
  dateTimeParts.forEach(({ type, value }) => {
    dateTimeMap.set(type, value);
  });
  const formattedDate = `${dateTimeMap.get('year')}${dateTimeMap.get(
    'month'
  )}${dateTimeMap.get('day')}.${dateTimeMap.get('hour')}`;

  const formattedVersion = `${parsed.major}.${parsed.minor}.${parsed.patch}`;

  return `${formattedVersion}-${release}.${formattedDate}-${shortSha}`;
}
