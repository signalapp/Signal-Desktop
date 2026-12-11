// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode, JSX } from 'react';
import { useCallback, useEffect, useId } from 'react';
import classNames from 'classnames';
import { Popover, Tooltip } from 'radix-ui';
import { ThemeType } from '../../../types/Util.std.ts';
import { tw } from '@signalapp/axo/tw';
import { AxoLayer } from '@signalapp/axo/AxoLayer';
import { useFunContext } from '../FunProvider.dom.tsx';

export type FunPopoverPlacement = 'top' | 'top start' | 'bottom';

type SideAndAlign = Readonly<{
  side: Popover.PopoverContentProps['side'];
  align: Popover.PopoverContentProps['align'];
}>;

const SidesAndAligns: Record<FunPopoverPlacement, SideAndAlign> = {
  top: { side: 'top', align: 'center' },
  'top start': { side: 'top', align: 'start' },
  bottom: { side: 'bottom', align: 'center' },
};

export type FunPopoverProps = Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  trigger: ReactNode;
  placement?: FunPopoverPlacement;
  theme?: ThemeType;
  children: ReactNode;
}>;

export function FunPopover(props: FunPopoverProps): JSX.Element {
  const { open } = props;
  const { side, align } = SidesAndAligns[props.placement ?? 'bottom'];
  const triggerId = useId();
  const { onAnyOpenChange } = useFunContext();

  // Also runs when the picker unmounts while open, which Radix doesn't report
  useEffect(() => {
    if (!open) {
      return;
    }
    onAnyOpenChange(true);
    return () => {
      onAnyOpenChange(false);
    };
  }, [open, onAnyOpenChange]);

  const handleInteractOutside = useCallback((event: Event) => {
    const { target } = event;
    if (!(target instanceof Element)) {
      return;
    }
    const match = target.closest(
      [
        // Don't close when quill steals focus
        '.module-composition-input__input',
        // Don't close when clicking tooltip
        '.FunTooltip',
      ].join(', ')
    );
    if (match != null) {
      event.preventDefault();
    }
  }, []);

  const handleEscapeKeyDown = useCallback((event: KeyboardEvent) => {
    // Keep page-level Escape handlers (like the composer's) from also running
    event.stopPropagation();
  }, []);

  return (
    <Popover.Root open={open} onOpenChange={props.onOpenChange} modal>
      <Popover.Trigger id={triggerId} asChild>
        {props.trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <AxoLayer>
          <Tooltip.Provider>
            <Popover.Content
              aria-labelledby={triggerId}
              className={classNames(
                'FunPopover',
                {
                  // oxlint-disable-next-line signal-desktop/enforce-class-name-has-styles
                  'light-theme': props.theme === ThemeType.light,
                  'dark-theme': props.theme === ThemeType.dark,
                },
                tw('legacy-z-index-above-popup')
              )}
              side={side}
              align={align}
              sideOffset={8}
              collisionPadding={12}
              onInteractOutside={handleInteractOutside}
              onEscapeKeyDown={handleEscapeKeyDown}
              onCloseAutoFocus={props.onCloseAutoFocus}
            >
              <div className="FunPopover__Dialog">{props.children}</div>
            </Popover.Content>
          </Tooltip.Provider>
        </AxoLayer>
      </Popover.Portal>
    </Popover.Root>
  );
}
