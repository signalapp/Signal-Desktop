// Copyright 2023 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { getOSFunctions } from './shared.std.ts';

const OS = getOSFunctions(window.SignalContext.config.osRelease);

export default OS;
