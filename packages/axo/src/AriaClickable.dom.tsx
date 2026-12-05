// Copyright 2025 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
} from 'react';
import type { ReactNode, MouseEvent, FC, Ref, CSSProperties } from 'react';
import { mergeRefs } from '@react-aria/utils';
import { computeAccessibleName } from 'dom-accessibility-api';
import { Slot } from 'radix-ui';
import { tw } from './tw.dom.tsx';
import { assert } from './_internal/assert.std.tsx';
import {
  createStrictContext,
  useStrictContext,
} from './_internal/StrictContext.dom.tsx';
import { useAxoEnv } from './_internal/AxoEnv.dom.tsx';
import { concatIds } from './_internal/ids.dom.tsx';
import { forwardExtraPropsForRadix } from './props.dom.tsx';

/**
 * Makes an arbitrary region clickable as a single accessible button, while
 * allowing nested interactive widgets (buttons, links) to remain independently
 * focusable and clickable.
 *
 * The `HiddenTrigger` is an invisible full-area `<button>` that sits below
 * any `SubWidget` children. It propagates hover/press/focus state as
 * `data-hovered`, `data-pressed`, and `data-focused` attributes on `Root`
 * so the containing element can style itself accordingly.
 *
 * @example Anatomy
 * ```tsx
 * <AriaClickable.Root>
 *   <h3>Card Title</h3>
 *   <p>
 *     Lorem ipsum dolor sit amet consectetur adipisicing elit...
 *     <span id="see-more-1">See more</span>
 *     <AriaClickable.HiddenTrigger labelledby="see-more-1" onClick={onOpen} />
 *   </p>
 *   <AriaClickable.SubWidget>
 *     <AxoButton.Root variant="subtle-destructive" size="sm" onClick={onDelete}>Delete</AxoButton.Root>
 *   </AriaClickable.SubWidget>
 * </AriaClickable.Root>
 * ```
 */
export namespace AriaClickable {
  /** @internal */
  type TriggerState = Readonly<{
    hovered: boolean;
    pressed: boolean;
    focused: boolean;
  }>;

  /** @internal */
  const INITIAL_TRIGGER_STATE: TriggerState = {
    hovered: false,
    pressed: false,
    focused: false,
  };

  /** @internal */
  type TriggerStateUpdate = (state: TriggerState) => void;

  /** @internal */
  const TriggerStateUpdateContext =
    createStrictContext<TriggerStateUpdate>('AriaClickable.Root');

  /**
   * <AriaClickable.Root>
   * --------------------------------------------------------------------------
   */

  export type RootProps = Readonly<{
    asChild?: boolean;
    /** Additional CSS classes applied to the container `<div>`. */
    className?: string;
    children: ReactNode;
  }>;

  /**
   * A `position: relative` container that exposes `data-hovered`, `data-pressed`,
   * and `data-focused` attributes driven by the `HiddenTrigger` state.
   */
  export const Root: FC<RootProps> = memo(props => {
    const Comp = props.asChild ? Slot.Root : 'div';
    const [hovered, setHovered] = useState(INITIAL_TRIGGER_STATE.hovered);
    const [pressed, setPressed] = useState(INITIAL_TRIGGER_STATE.pressed);
    const [focused, setFocused] = useState(INITIAL_TRIGGER_STATE.focused);

    const handleTriggerStateUpdate: TriggerStateUpdate = useCallback(state => {
      setHovered(state.hovered);
      setPressed(state.pressed);
      setFocused(state.focused);
    }, []);

    return (
      <TriggerStateUpdateContext.Provider value={handleTriggerStateUpdate}>
        <Comp
          // oxlint-disable-next-line better-tailwindcss/no-restricted-classes
          className={tw('relative!', props.className)}
          // For styling based on the HiddenTrigger state.
          data-hovered={hovered ? true : null}
          data-focused={focused ? true : null}
          data-pressed={pressed ? true : null}
        >
          {props.children}
        </Comp>
      </TriggerStateUpdateContext.Provider>
    );
  });

  Root.displayName = 'AriaClickable.Root';

  /**
   * <AriaClickable.SubWidget>
   * --------------------------------------------------------------------------
   */

  export type SubWidgetProps = Readonly<{
    children: ReactNode;
  }>;

  /**
   * Every nested interactive widget (buttons, links, selects, etc) should be
   * wrapped with <SubWidget> in order to give it the correct styles (z-index).
   */
  export const SubWidget: FC<SubWidgetProps> = memo(props => {
    return (
      <div
        // Here we use `display: contents` so that components don't need to
        // deal with an extra element affecting layout.
        //
        // However, we need to apply `z-index: 20` to all of the children in
        // order to force them above the HiddenTrigger.
        //
        // In order to get `z-index` to work, the child also needs to have a
        // `position` other than `static`.
        //
        // But if that doesn't work (like if you have an absolutely positioned
        // element that is breaking because of the `position: relative`
        // establishing a new containing block) you can set the child back to
        // `position: static` and do either:
        //
        // 1. Add z-index's further down where you need them.
        // 2. Wrap the children with a flex container to get z-index working.
        //
        // [css-position-3: Painting Order and Stacking Contexts]: https://drafts.csswg.org/css-position-3/#stacking
        // [css-flexbox-1: Flex Item Z-Ordering]: https://drafts.csswg.org/css-flexbox-1/#painting
        //
        // oxlint-disable-next-line better-tailwindcss/no-restricted-classes
        className={tw('contents *:relative *:z-20')}
      >
        {props.children}
      </div>
    );
  });

  SubWidget.displayName = 'AriaClickable.SubWidget';

  /**
   * <AriaClickable.DeadArea>
   * --------------------------------------------------------------------------
   */

  export type DeadAreaProps = Readonly<{
    className?: string;
    style?: CSSProperties;
    children: ReactNode;
  }>;

  /**
   * Use this to create an "dead" area around your nested widgets where the
   * pointer won't click the `<HiddenTrigger>`.
   *
   * This is useful when you want to prevent accidental clicks around one or
   * more nested widgets.
   */
  export const DeadArea: FC<DeadAreaProps> = memo(props => {
    const { className, style, children, ...rest } = props;
    return (
      <div
        // oxlint-disable-next-line better-tailwindcss/no-restricted-classes
        className={tw('relative! z-20!', className)}
        style={style}
        {...forwardExtraPropsForRadix(rest)}
      >
        {children}
      </div>
    );
  });

  DeadArea.displayName = 'AriaClickable.DeadArea';

  /**
   * <AriaClickable.HiddenTrigger>
   * --------------------------------------------------------------------------
   */

  export type HiddenTriggerProps = Readonly<{
    /** Ref to the underlying `<button>` element. */
    ref?: Ref<HTMLButtonElement>;

    /** Describe the action to be taken `onClick` */
    label?: string;
    /**
     * This should reference the ID of an element that describes the action that
     * will be taken `onClick`, not the entire clickable root.
     *
     * @example
     * ```tsx
     * <span id="see-more-1">See more</span>
     * <HiddenTrigger labelledby="see-more-1"/>
     * ```
     */
    labelledby?: string;
    /**
     * Reference the elements that describe the clickable root (like a
     * description), so they're read when the trigger is focused.
     */
    describedby?: string;

    disabled?: boolean;

    /** Called when the button is clicked. */
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  }>;

  /**
   * Provides an invisible button that fills the entire area of
   * `<AriaClickable.Root>`
   *
   * Notes:
   * - This cannot be wrapped with any other `position: relative` element.
   * - This should be inserted in the expected focus order, which is likely
   *   before any <AriaClickable.SubWidget>.
   */
  export const HiddenTrigger: FC<HiddenTriggerProps> = memo(props => {
    const { ref, label, labelledby, describedby, disabled, onClick, ...rest } =
      props;

    const env = useAxoEnv();
    const innerRef = useRef<HTMLButtonElement>(null);
    const onTriggerStateUpdate = useStrictContext(TriggerStateUpdateContext);

    const onTriggerStateUpdateRef = useRef(onTriggerStateUpdate);
    useLayoutEffect(() => {
      onTriggerStateUpdateRef.current = onTriggerStateUpdate;
    }, [onTriggerStateUpdate]);

    useLayoutEffect(() => {
      const button = assert(innerRef.current, 'Missing ref');
      let timer: ReturnType<typeof setTimeout>;

      function update() {
        onTriggerStateUpdateRef.current({
          hovered: button.matches(':hover:not(:disabled,[aria-disabled=true])'),
          pressed: button.matches(
            ':active:not(:disabled,[aria-disabled=true])'
          ),
          focused: button.matches(':focus-visible'),
        });
      }

      function delayedUpdate() {
        clearTimeout(timer);
        timer = setTimeout(update, 1);
      }

      update();
      button.addEventListener('pointerenter', update);
      button.addEventListener('pointerleave', update);
      button.addEventListener('pointerdown', update);
      button.addEventListener('pointerup', update);
      button.addEventListener('focus', update);
      button.addEventListener('blur', update);
      // need delay
      button.addEventListener('keydown', delayedUpdate);
      button.addEventListener('keyup', delayedUpdate);

      return () => {
        clearTimeout(timer);
        onTriggerStateUpdateRef.current(INITIAL_TRIGGER_STATE);
        button.removeEventListener('pointerenter', update);
        button.removeEventListener('pointerleave', update);
        button.removeEventListener('pointerdown', update);
        button.removeEventListener('pointerup', update);
        button.removeEventListener('focus', update);
        button.removeEventListener('blur', update);
        // need delay
        button.removeEventListener('keydown', delayedUpdate);
        button.removeEventListener('keyup', delayedUpdate);
      };
    }, []);

    useEffect(() => {
      if (env === 'test') {
        assert(
          computeAccessibleName(assert(innerRef.current)) !== '',
          'AriaClickable.HiddenTrigger child must have an accessible name'
        );
      }
    });

    const handleClick = useCallback(
      (event: MouseEvent<HTMLButtonElement>) => {
        event.stopPropagation();
        if (disabled) {
          event.preventDefault();
          return;
        }
        onClick(event);
      },
      [disabled, onClick]
    );

    // Keep any `aria-describedby` from a parent with `asChild` (like a
    // tooltip trigger)
    const parentProps: Readonly<{ 'aria-describedby'?: string }> = rest;
    const ariaDescribedBy = concatIds(
      describedby,
      parentProps['aria-describedby']
    );

    return (
      <button
        ref={mergeRefs(ref, innerRef)}
        type="button"
        aria-label={label}
        aria-labelledby={labelledby}
        aria-disabled={disabled}
        onClick={handleClick}
        className={tw('absolute inset-0 z-10', 'focus-visible:outline-none')}
        {...forwardExtraPropsForRadix(rest)}
        aria-describedby={ariaDescribedBy ?? undefined}
      />
    );
  });

  HiddenTrigger.displayName = 'AriaClickable.HiddenTrigger';
}
