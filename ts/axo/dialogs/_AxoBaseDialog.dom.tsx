// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { memo, useCallback, useMemo, useRef, useState } from 'react';
import type {
  FC,
  FocusEvent,
  ReactNode,
  RefCallback,
  SyntheticEvent,
} from 'react';

export namespace AxoBaseDialog {
  /**
   * <AxoBaseDialog.Host>
   * --------------------------------------------------------------------------
   */

  export type HostProps = Readonly<{
    children: ReactNode;
  }>;

  export const Host: FC<HostProps> = memo(props => {
    const handleScrollEvent = useCallback((event: SyntheticEvent) => {
      // Prevent these events from bubbling up and being prevented by
      // Radix UI's scroll locking.
      event.stopPropagation();
    }, []);

    return (
      <div
        className="axo-dialog-host"
        onWheel={handleScrollEvent}
        onTouchMove={handleScrollEvent}
      >
        <div className="axo-dialog-host-layout">{props.children}</div>
      </div>
    );
  });

  Host.displayName = 'AxoBaseDialog.Host';

  /**
   * useRootOpenState()
   * --------------------------------------------------------------------------
   */

  /**
   * The values a dialog renders with while open, or `true` when a render
   * function only needs to know that it's open.
   */
  export type RootOpenValues = object | true;

  /** Renders `Content` with the values from `open` */
  export type RootOpenRender<T extends RootOpenValues> = (
    openProps: T
  ) => ReactNode;

  export type RootOpenProps<T extends RootOpenValues> = Readonly<{
    /**
     * The controlled open state of the dialog: `false` when closed, or the
     * values to render the open dialog with. Leave it out with a `Trigger`.
     * Must be used in conjunction with `onOpenChange`.
     */
    open?: T | false;
    /**
     * A `Trigger` and `Content`, or a function that renders `Content` with
     * the values from `open`. A render function needs `open`, and keeps
     * getting the last values while the dialog animates out.
     */
    children: ReactNode | RootOpenRender<T>;
  }>;

  export type RootOpenState = Readonly<{
    /** `undefined` when uncontrolled */
    open: boolean | undefined;
    children: ReactNode;
  }>;

  /**
   * Returns the `open` state for Radix and the children to render, keeping
   * the last values from `open` while the dialog animates out.
   */
  export function useRootOpenState<T extends RootOpenValues>(
    props: RootOpenProps<T>
  ): RootOpenState {
    const openProps =
      props.open !== false && props.open != null ? props.open : null;

    // Keeps the last values to render while the dialog animates out
    const [lastOpenProps, setLastOpenProps] = useState(openProps);
    if (openProps != null && openProps !== lastOpenProps) {
      setLastOpenProps(openProps);
    }

    // Radix treats `undefined` as uncontrolled, so a `Trigger` can open it
    const open = props.open == null ? undefined : openProps != null;

    // Radix unmounts closed `Content` itself after its exit animation
    if (typeof props.children !== 'function') {
      return { open, children: props.children };
    }

    const renderProps = openProps ?? lastOpenProps;
    // Never opened, so there are no values to render with yet
    if (renderProps == null) {
      return { open, children: null };
    }
    return { open, children: props.children(renderProps) };
  }

  /**
   * <AxoBaseDialog.Overlay>
   * --------------------------------------------------------------------------
   */

  export const overlayClassName = 'axo-dialog-overlay';

  /**
   * <AxoBaseDialog.Content>
   * --------------------------------------------------------------------------
   */

  export const contentClassName = 'axo-dialog-content';

  /**
   * useContentEscapeBehavior()
   * --------------------------------------------------------------------------
   */

  /**
   * How dangerous the cancel action is considered.
   * - `cancel-is-noop`: Canceling is safe — pressing Escape or clicking outside closes the dialog.
   * - `cancel-is-destructive`: Canceling would lose user state — pressing Escape or clicking outside is disabled.
   */
  export type ContentEscape = 'cancel-is-noop' | 'cancel-is-destructive';

  /**
   * Returns an escape-key handler for `onEscapeKeyDown`.
   * Prevents default when `escape` is `cancel-is-destructive`.
   */
  export function useContentEscapeBehavior(
    escape: ContentEscape
  ): (event: Event) => void {
    return useCallback(
      event => {
        event.stopPropagation();
        if (escape === 'cancel-is-destructive') {
          event.preventDefault();
        }
      },
      [escape]
    );
  }

  /**
   * useTriggerPresenceRef()
   * --------------------------------------------------------------------------
   */

  /**
   * Returns a ref callback for the `Trigger` element that reports whether a
   * trigger is currently mounted.
   */
  export function useTriggerPresenceRef(
    setHasTrigger: (hasTrigger: boolean) => void
  ): RefCallback<HTMLElement> {
    return useCallback(
      node => {
        setHasTrigger(node != null);
        return () => {
          setHasTrigger(false);
        };
      },
      [setHasTrigger]
    );
  }

  /**
   * useContentRestoreFocusBehavior()
   * --------------------------------------------------------------------------
   */

  export type ContentRestoreFocusBehavior = Readonly<{
    dialogContentProps: {
      onFocusCapture: (event: FocusEvent) => void;
      onCloseAutoFocus: (event: Event) => void;
    };
  }>;

  /**
   * Returns `onFocusCapture` and `onCloseAutoFocus` handlers for the dialog
   * content.
   *
   * Radix restores focus to the `Trigger` when the dialog closes, so without
   * one focus would be lost to `document.body`. Instead, this restores focus to
   * whatever was focused before the dialog opened.
   *
   * The previously focused element is the `relatedTarget` of the first focus
   * event inside the dialog. Radix skips `onOpenAutoFocus` when an element
   * inside the dialog has `autoFocus` (which React focuses while committing),
   * but focus still moves into the dialog either way.
   */
  export function useContentRestoreFocusBehavior(
    hasTrigger: boolean
  ): ContentRestoreFocusBehavior {
    const previouslyFocusedRef = useRef<Element | null>(null);

    const onFocusCapture = useCallback((event: FocusEvent) => {
      if (previouslyFocusedRef.current == null) {
        previouslyFocusedRef.current = event.relatedTarget;
      }
    }, []);

    const onCloseAutoFocus = useCallback(
      (event: Event) => {
        const element = previouslyFocusedRef.current;
        previouslyFocusedRef.current = null;
        if (hasTrigger) {
          return;
        }
        event.preventDefault();
        if (element instanceof HTMLElement && element.isConnected) {
          element.focus();
        }
      },
      [hasTrigger]
    );

    return useMemo(() => {
      return { dialogContentProps: { onFocusCapture, onCloseAutoFocus } };
    }, [onFocusCapture, onCloseAutoFocus]);
  }
}
