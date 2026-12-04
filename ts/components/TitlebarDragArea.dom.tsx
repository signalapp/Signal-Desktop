// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import type { ReactElement } from 'react';
import { AxoDragRegion } from '@signalapp/axo/AxoDragRegion';

export function TitlebarDragArea(): ReactElement {
  return (
    <AxoDragRegion.Root always>
      <div className="module-title-bar-drag-area" />
    </AxoDragRegion.Root>
  );
}
