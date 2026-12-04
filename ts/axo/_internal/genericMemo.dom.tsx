// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import { memo } from 'react';
import type { ReactNode } from 'react';

/** A memo component that keeps the generic call signature of `C` */
export type GenericMemoComponent<C extends (props: never) => ReactNode> = C & {
  displayName?: string;
};

/** `memo()` for generic components, which `memo()`'s own types turn non-generic */
export const genericMemo = memo as <C extends (props: never) => ReactNode>(
  component: C
) => GenericMemoComponent<C>;
