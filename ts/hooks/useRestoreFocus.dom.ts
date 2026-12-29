// Copyright 2021 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useRef, useCallback, useEffect } from 'react';
import { clearTimeoutIfNecessary } from '../util/clearTimeoutIfNecessary.std.ts';

type CallbackType = (toFocus: HTMLElement | null | undefined) => void;

// Restore focus on teardown
export const useRestoreFocus = (): [CallbackType] => {
  const toFocusRef = useRef<HTMLElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const focusLastElementTimeoutRef =
    useRef<ReturnType<typeof setTimeout>>(null);

  // We need to use a callback here because refs aren't necessarily populated on first
  //   render. For example, ModalHost makes a top-level parent div first, and then renders
  //   into it. And the children you pass it don't have access to that root div.
  const setFocusRef = useCallback((toFocus: HTMLElement | null | undefined) => {
    clearTimeoutIfNecessary(focusLastElementTimeoutRef.current);

    if (!toFocus) {
      return;
    }

    // We only want to do this once.
    if (toFocusRef.current) {
      return;
    }
    toFocusRef.current = toFocus;

    // Remember last-focused element, focus this new target element.
    lastFocusedRef.current = document.activeElement as HTMLElement;
    toFocus.focus();
  }, []);

  useEffect(() => {
    return () => {
      // On unmount, returned focus to element focused before we set the focus
      focusLastElementTimeoutRef.current = setTimeout(() => {
        if (lastFocusedRef.current && lastFocusedRef.current.focus) {
          // Restoring focus to an element that scrolled out of view must not
          // scroll it back into view.
          lastFocusedRef.current.focus({ preventScroll: true });
        }
      });
    };
  }, []);

  return [setFocusRef];
};

// Panels are initially rendered outside the DOM, and then added to it. We need to
//   delay our attempts to set focus.
// Just like the above hook, but with a debounce.
export const useDelayedRestoreFocus = (): Array<CallbackType> => {
  const toFocusRef = useRef<HTMLElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);

  const setFocusRef = useCallback((toFocus: HTMLElement | null | undefined) => {
    function setFocus() {
      if (!toFocus) {
        return;
      }

      // We only want to do this once.
      if (toFocusRef.current) {
        return;
      }
      toFocusRef.current = toFocus;

      // Remember last-focused element, focus this new target element.
      lastFocusedRef.current = document.activeElement as HTMLElement;
      toFocus.focus();
    }

    const timeout = setTimeout(setFocus, 250);

    return () => {
      clearTimeout(timeout);
    };
  }, []);

  useEffect(() => {
    return () => {
      // On unmount, returned focus to element focused before we set the focus
      setTimeout(() => {
        if (lastFocusedRef.current && lastFocusedRef.current.focus) {
          lastFocusedRef.current.focus();
        }
      });
    };
  }, []);

  return [setFocusRef];
};
