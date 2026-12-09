// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { DAY } from './utils/durations.mts';
import { parseVersion } from './utils/parseVersion.mts';
import { getBuildCreationTimestamp } from './utils/getBuildCreationTimestamp.mts';
import packageJson from '../package.json' with { type: 'json' };

const buildCreation = getBuildCreationTimestamp();

const isNotUpdatable = !parseVersion(packageJson.version).isUpdatable;

// NB: Build expirations are also determined via users' auto-update settings; see
// getExpirationTimestamp
// Must stay in sync with ts/util/buildExpiration.std.ts
const UPDATABLE_BUILD_VALID_DURATION = 60 * DAY;
const NOT_UPDATABLE_BUILD_VALID_DURATION = 30 * DAY;

const validDuration = isNotUpdatable
  ? NOT_UPDATABLE_BUILD_VALID_DURATION
  : UPDATABLE_BUILD_VALID_DURATION;
const buildExpiration = buildCreation + validDuration;

const localProductionPath = join(
  import.meta.dirname,
  '../config/local-production.json'
);

const localProductionConfig = {
  buildCreation,
  buildExpiration,
  ...(isNotUpdatable ? { updatesEnabled: false } : {}),
};

writeFileSync(
  localProductionPath,
  `${JSON.stringify(localProductionConfig)}\n`
);
