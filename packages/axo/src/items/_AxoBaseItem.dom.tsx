// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type {
  FC,
  MouseEvent,
  ReactNode,
  Ref,
  RefCallback,
  RefObject,
} from 'react';
import {
  memo,
  useState,
  useLayoutEffect,
  useMemo,
  useCallback,
  useId,
  useRef,
} from 'react';
import { mergeRefs } from '@react-aria/utils';
import { Slot } from 'radix-ui';
import {
  createStrictContext,
  useStrictContext,
} from '../_internal/StrictContext.dom.tsx';
import { css } from '../_internal/css.dom.tsx';
import { tw } from '../tw.dom.tsx';
import { AriaClickable } from '../AriaClickable.dom.tsx';
import { concatIds } from '../_internal/ids.dom.tsx';
import { forwardExtraPropsForRadix } from '../props.dom.tsx';
import { AxoIconButton } from '../AxoIconButton.dom.tsx';
import { AxoSymbol } from '../AxoSymbol.dom.tsx';
import { AxoButton } from '../AxoButton.dom.tsx';
import { AxoCheckbox } from '../AxoCheckbox.dom.tsx';
import { AxoAvatar } from '../AxoAvatar.dom.tsx';
import { variants } from '../_internal/variants.dom.tsx';
import { assert } from '../_internal/assert.std.tsx';
import type { AxoTokens } from '../AxoTokens.std.ts';

/**
 * @example Anatomy
 * ```tsx
 * <AxoBaseItem.Group>
 *   <AxoBaseItem.Root>
 *     <AxoBaseItem.Leading>
 *       <AxoBaseItem.Icon />
 *     </AxoBaseItem.Leading>
 *     <AxoBaseItem.Content>
 *       <AxoBaseItem.Label />
 *       <AxoBaseItem.Value />
 *       <AxoBaseItem.Description />
 *       <AxoBaseItem.HiddenTrigger />
 *       <AxoBaseItem.Accessory>
 *         <AxoBaseItem.Action />
 *         <AxoBaseItem.IconAction />
 *         <AxoSelect.Root />
 *         <AxoSwitch.Root />
 *       </AxoBaseItem.Accessory>
 *       <AxoBaseItem.Trailing>
 *         <AxoBaseItem.Arrow />
 *       </AxoBaseItem.Trailing>
 *     </AxoBaseItem.Content>
 *   </AxoBaseItem.Root>
 * </AxoBaseItem.Group>
 * ```
 */
export namespace AxoBaseItem {
  function useItemsLayoutSwap(ref: RefObject<Element | null>) {
    const observerRef = useRef<ResizeObserver | null>(null);

    const [items] = useState(() => new Set<Element>());
    const itemsRef = useRef(items);

    const register: RefCallback<Element> = useCallback(maybeElement => {
      const element = assert(maybeElement);

      itemsRef.current.add(element);
      observerRef.current?.observe(element);

      return () => {
        itemsRef.current.delete(element);
        observerRef.current?.unobserve(element);
      };
    }, []);

    useLayoutEffect(() => {
      const group = assert(ref.current, 'Missing ref');

      const observer = new ResizeObserver(entries => {
        const invalidated = new Set<Element>();

        for (const entry of entries) {
          if (entry.target === group) {
            for (const item of itemsRef.current) {
              invalidated.add(item);
            }
            break;
          }

          invalidated.add(entry.target);
        }

        for (const item of invalidated) {
          item.classList.remove('axo-item-root-stacked');

          if (item.clientWidth > group.clientWidth) {
            item.classList.add('axo-item-root-stacked');
          }
        }
      });

      observer.observe(group);

      for (const item of itemsRef.current) {
        observer.observe(item);
      }

      observerRef.current = observer;

      return () => {
        observer.disconnect();
        observerRef.current = null;
      };
    }, [ref]);

    return register;
  }

  /**
   * <AxoBaseItem.Group>
   * --------------------------------------------------------------------------
   */

  export type Spacing = 'md' | 'sm';

  type GroupContextType = Readonly<{
    register: RefCallback<HTMLDivElement>;
  }>;

  const GroupContext =
    createStrictContext<GroupContextType>('AxoBaseItem.Group');

  const Spacings = variants<Spacing>('AxoBaseItem.Spacing', {
    md: css('axo-item-group-md'),
    sm: css('axo-item-group-sm'),
  });

  export type GroupProps = Readonly<{
    ref?: Ref<HTMLDivElement>;
    spacing: Spacing;
    children: ReactNode;
  }>;

  export const Group: FC<GroupProps> = memo(props => {
    const { ref, spacing, children, ...rest } = props;
    const innerRef = useRef<HTMLDivElement>(null);

    const register = useItemsLayoutSwap(innerRef);

    const context = useMemo((): GroupContextType => {
      return { register };
    }, [register]);

    return (
      <GroupContext value={context}>
        <div
          ref={mergeRefs(ref, innerRef)}
          className={css('axo-item-group', Spacings.get(spacing))}
          {...forwardExtraPropsForRadix(rest)}
        >
          {children}
        </div>
      </GroupContext>
    );
  });

  Group.displayName = 'AxoBaseItem.Group';

  /**
   * <AxoBaseItem.Root>
   * --------------------------------------------------------------------------
   */

  export type Variant = 'secondary' | 'destructive';

  const Variants = variants<Variant>('AxoBaseItem.Variant', {
    secondary: css('axo-item-root-secondary'),
    destructive: css('axo-item-root-destructive'),
  });

  /**
   * Collects the elements (values and descriptions) that should describe the
   * item's focusable control, so screen reader users hear them when they
   * focus the control and not just when they're reading the list item.
   */
  function useDescribedBy(): [string | null, RefCallback<HTMLElement>] {
    const [elements, setElements] = useState<ReadonlySet<HTMLElement>>(
      () => new Set()
    );

    const register: RefCallback<HTMLElement> = useCallback(maybeElement => {
      const element = assert(maybeElement, 'Missing element');
      setElements(prev => new Set(prev).add(element));
      return () => {
        setElements(prev => {
          const next = new Set(prev);
          next.delete(element);
          return next;
        });
      };
    }, []);

    const describedby = useMemo(() => {
      if (elements.size === 0) {
        return null;
      }
      // Sorted in DOM order, since elements can be registered in any order.
      // Values and descriptions are never nested in each other.
      return Array.from(elements)
        .sort((a, b) => {
          const position = a.compareDocumentPosition(b);
          return position === Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1;
        })
        .map(element => element.id)
        .join(' ');
    }, [elements]);

    return [describedby, register];
  }

  /** @internal */
  type RootContextType = Readonly<{
    disabled: boolean;
    /** Space separated ids of the item's values and descriptions */
    describedby: string | null;
    registerDescription: RefCallback<HTMLElement>;
  }>;

  /** @internal */
  const RootContext = createStrictContext<RootContextType>('AxoBaseItem.Root');

  export type RootProps = Readonly<{
    ref?: Ref<HTMLDivElement>;
    /**
     * Render the root as the child element (e.g. a `<button>`), whose children
     * are wrapped in the item's inner element.
     */
    asChild?: boolean;
    variant?: Variant;
    /**
     * Dims the contents of the item and disables its `HiddenTrigger`.
     * Accessories (switches, selects, button) must be disabled separately.
     * With `asChild`, this is also forwarded to the child element.
     */
    disabled?: boolean;

    /**
     * Forces the item to use a stacked layout regardless of available space.
     */
    forceStackedLayout?: boolean;
    children: ReactNode;
  }>;

  export const Root: FC<RootProps> = memo(props => {
    const {
      ref,
      asChild = false,
      variant = 'secondary',
      disabled = false,
      children,
      forceStackedLayout = false,
      ...rest
    } = props;
    const groupContext = useStrictContext(GroupContext);
    const [describedby, registerDescription] = useDescribedBy();

    const context = useMemo((): RootContextType => {
      return { disabled, describedby, registerDescription };
    }, [disabled, describedby, registerDescription]);

    const Comp = asChild ? Slot.Root : 'div';

    const renderInner = useCallback(
      (child: ReactNode) => {
        return (
          <div
            className={css(
              'axo-item-root-inner',
              disabled && 'axo-item-root-disabled',
              Variants.get(variant)
            )}
          >
            {child}
          </div>
        );
      },
      [disabled, variant]
    );

    return (
      <RootContext value={context}>
        <AriaClickable.Root asChild>
          <Comp
            ref={mergeRefs(ref, groupContext.register)}
            className={css(
              'axo-item-root',
              tw('group'),
              forceStackedLayout && 'axo-item-root-force-stacked'
            )}
            {...(asChild ? { disabled } : null)}
            {...forwardExtraPropsForRadix(rest)}
          >
            {asChild ? (
              <Slot.Slottable child={children}>{renderInner}</Slot.Slottable>
            ) : (
              renderInner(children)
            )}
          </Comp>
        </AriaClickable.Root>
      </RootContext>
    );
  });

  Root.displayName = 'AxoBaseItem.Root';

  /**
   * <AxoBaseItem.Leading>
   * --------------------------------------------------------------------------
   */

  export type LeadingProps = Readonly<{
    centerToFullHeight?: boolean;
    children: ReactNode;
  }>;

  export const Leading: FC<LeadingProps> = memo(props => {
    return (
      <div
        className="axo-item-leading"
        style={{ maxHeight: props.centerToFullHeight ? 'none' : undefined }}
      >
        {props.children}
      </div>
    );
  });

  Leading.displayName = 'AxoBaseItem.Leading';

  /**
   * <AxoBaseItem.Icon>
   * --------------------------------------------------------------------------
   */

  export type IconProps = Readonly<{
    symbol: AxoSymbol.Name;
  }>;

  export const Icon: FC<IconProps> = memo(props => {
    return (
      <span className="axo-item-icon">
        <AxoSymbol.Icon size={18} symbol={props.symbol} label={null} />
      </span>
    );
  });

  Icon.displayName = 'AxoBaseItem.Icon';

  /**
   * <AxoBaseItem.Checkbox>
   * --------------------------------------------------------------------------
   */

  export type CheckboxProps = Readonly<{
    id?: string;
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    disabled?: boolean;
    required?: boolean;
  }>;

  export const Checkbox: FC<CheckboxProps> = memo(props => {
    return (
      <AxoCheckbox.Root
        id={props.id}
        variant="square"
        checked={props.checked}
        onCheckedChange={props.onCheckedChange}
      />
    );
  });

  Checkbox.displayName = 'AxoBaseItem.Checkbox';

  /**
   * <AxoBaseItem.IconAvatar>
   * --------------------------------------------------------------------------
   */

  export type IconAvatarSize = 32 | 36 | 38 | 48;

  export type IconAvatarProps = Readonly<{
    size: IconAvatarSize;
    symbol: AxoSymbol.Name;
    color?: AxoTokens.Avatar.ColorName | null;
  }>;

  export const IconAvatar: FC<IconAvatarProps> = memo(props => {
    return (
      <AxoAvatar.Root size={props.size}>
        <AxoAvatar.Content label={null}>
          <AxoAvatar.Icon symbol={props.symbol} color={props.color} />
        </AxoAvatar.Content>
      </AxoAvatar.Root>
    );
  });

  IconAvatar.displayName = 'AxoBaseItem.IconAvatar';

  /**
   * <AxoBaseItem.Content>
   * --------------------------------------------------------------------------
   */

  export type ContentProps = Readonly<{
    children: ReactNode;
  }>;

  export const Content: FC<ContentProps> = memo(props => {
    return <div className="axo-item-content">{props.children}</div>;
  });

  Content.displayName = 'AxoBaseItem.Content';

  /**
   * <AxoBaseItem.Label>
   * --------------------------------------------------------------------------
   */

  export type LabelProps = Readonly<{
    ref?: Ref<HTMLDivElement>;
    truncate?: boolean;
    children: ReactNode;
  }>;

  export const Label: FC<LabelProps> = memo(props => {
    const { ref, truncate, children, ...rest } = props;
    return (
      <div
        ref={ref}
        className={css('axo-item-label', truncate && tw('truncate'))}
        {...forwardExtraPropsForRadix(rest)}
      >
        <div className="axo-item-label-inner">{children}</div>
      </div>
    );
  });

  Label.displayName = 'AxoBaseItem.Label';

  /**
   * <AxoBaseItem.Value>
   * --------------------------------------------------------------------------
   */

  export type ValueProps = Readonly<{
    ref?: Ref<HTMLDivElement>;
    children: ReactNode;
  }>;

  export const Value: FC<ValueProps> = memo(props => {
    const { ref, children, ...rest } = props;
    const { registerDescription } = useStrictContext(RootContext);
    const fallbackId = useId();
    const mergedRef = useMemo(() => {
      return mergeRefs<HTMLDivElement>(ref, registerDescription);
    }, [ref, registerDescription]);
    return (
      <div
        ref={mergedRef}
        id={fallbackId}
        className="axo-item-value"
        {...forwardExtraPropsForRadix(rest)}
      >
        {children}
      </div>
    );
  });

  Value.displayName = 'AxoBaseItem.Value';

  /**
   * <AxoBaseItem.Description>
   * --------------------------------------------------------------------------
   */

  export type DescriptionProps = Readonly<{
    ref?: Ref<HTMLDivElement>;
    truncate?: boolean;
    children: ReactNode;
  }>;

  export const Description: FC<DescriptionProps> = memo(props => {
    const { ref, truncate, children, ...rest } = props;
    const { registerDescription } = useStrictContext(RootContext);
    const fallbackId = useId();
    const mergedRef = useMemo(() => {
      return mergeRefs<HTMLDivElement>(ref, registerDescription);
    }, [ref, registerDescription]);
    return (
      <div
        ref={mergedRef}
        id={fallbackId}
        className={css('axo-item-description', truncate && tw('truncate'))}
        {...forwardExtraPropsForRadix(rest)}
      >
        {children}
      </div>
    );
  });

  Description.displayName = 'AxoBaseItem.Description';

  /**
   * <AxoBaseItem.Trigger>
   * --------------------------------------------------------------------------
   */

  export type HiddenTriggerProps = Readonly<{
    ref?: Ref<HTMLButtonElement>;
    label?: string;
    labelledby?: string;
    onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  }>;

  /**
   * Labelled by `label` or `labelledby`, and described by the item's values
   * and descriptions.
   */
  export const HiddenTrigger: FC<HiddenTriggerProps> = memo(props => {
    const { disabled, describedby } = useStrictContext(RootContext);
    const { ref, label, labelledby, onClick, ...rest } = props;
    return (
      <AriaClickable.HiddenTrigger
        ref={ref}
        label={label}
        labelledby={labelledby}
        describedby={describedby ?? undefined}
        disabled={disabled}
        onClick={onClick}
        {...forwardExtraPropsForRadix(rest)}
      />
    );
  });

  HiddenTrigger.displayName = 'AxoBaseItem.HiddenTrigger';

  /**
   * <AxoBaseItem.DescribedBy>
   * --------------------------------------------------------------------------
   */

  export type DescribedByProps = Readonly<{
    /**
     * A focusable control (like a switch) that forwards extra props to its
     * element.
     */
    children: ReactNode;
  }>;

  /**
   * Adds the item's values and descriptions to the `aria-describedby` of a
   * focusable control that isn't a `HiddenTrigger` (like a switch).
   */
  export const DescribedBy: FC<DescribedByProps> = memo(props => {
    const { children, ...rest } = props;
    const { describedby } = useStrictContext(RootContext);
    // Keep any `aria-describedby` from a parent with `asChild` (like a
    // tooltip trigger)
    const parentProps: Readonly<{ 'aria-describedby'?: string }> = rest;
    const merged = concatIds(describedby, parentProps['aria-describedby']);
    return (
      <Slot.Root
        {...forwardExtraPropsForRadix(rest)}
        aria-describedby={merged ?? undefined}
      >
        {children}
      </Slot.Root>
    );
  });

  DescribedBy.displayName = 'AxoBaseItem.DescribedBy';

  /**
   * <AxoBaseItem.Accessory>
   * --------------------------------------------------------------------------
   */

  export type AccessoryProps = Readonly<{
    centerToFullHeight?: boolean;
    children: ReactNode;
  }>;

  export const Accessory: FC<AccessoryProps> = memo(props => {
    return (
      <div
        className="axo-item-accessory"
        style={{ maxHeight: props.centerToFullHeight ? 'none' : undefined }}
      >
        {/* Above the `HiddenTrigger` so they can be clicked */}
        <AriaClickable.SubWidget>{props.children}</AriaClickable.SubWidget>
      </div>
    );
  });

  Accessory.displayName = 'AxoBaseItem.Accessory';

  /**
   * <AxoBaseItem.Action>
   * --------------------------------------------------------------------------
   */

  export type ActionVariant =
    | 'subtle-secondary'
    | 'strong-affirmative'
    | 'subtle-destructive';

  export type ActionProps = Readonly<{
    ref?: Ref<HTMLButtonElement | null>;
    variant: ActionVariant;
    symbol?: AxoSymbol.Name;
    pending?: boolean;
    onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
    children: ReactNode;
  }>;

  export const Action: FC<ActionProps> = memo(props => {
    const { ref, variant, symbol, pending, onClick, children, ...rest } = props;
    return (
      <AxoButton.Root
        ref={ref}
        variant={variant}
        size="md"
        symbol={symbol}
        pending={pending}
        onClick={onClick}
        {...forwardExtraPropsForRadix(rest)}
      >
        {children}
      </AxoButton.Root>
    );
  });

  Action.displayName = 'AxoBaseItem.Action';

  /**
   * <AxoBaseItem.IconAction>
   * --------------------------------------------------------------------------
   */

  export type IconActionVariant =
    | 'implied-secondary'
    | 'subtle-affirmative'
    | 'subtle-destructive';

  export type IconActionProps = Readonly<{
    ref?: Ref<HTMLButtonElement | null>;
    variant: IconActionVariant;
    label: string;
    symbol: AxoSymbol.Name;
    disabled?: boolean;
    pending?: boolean;
    tooltip?: AxoIconButton.RootProps['tooltip'];
    onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  }>;

  export const IconAction: FC<IconActionProps> = memo(props => {
    const {
      ref,
      variant,
      label,
      symbol,
      onClick,
      disabled,
      pending,
      tooltip,
      ...rest
    } = props;
    return (
      <AxoIconButton.Root
        ref={ref}
        variant={variant}
        size="md"
        label={label}
        symbol={symbol}
        disabled={disabled}
        pending={pending}
        onClick={onClick}
        tooltip={tooltip}
        {...forwardExtraPropsForRadix(rest)}
      />
    );
  });

  IconAction.displayName = 'AxoBaseItem.IconAction';

  /**
   * <AxoBaseItem.Trailing>
   * --------------------------------------------------------------------------
   */

  export type TrailingProps = Readonly<{
    children: ReactNode;
  }>;

  export const Trailing: FC<TrailingProps> = memo(props => {
    return <div className="axo-item-trailing">{props.children}</div>;
  });

  Trailing.displayName = 'AxoBaseItem.Trailing';

  /**
   * <AxoBaseItem.Arrow>
   * --------------------------------------------------------------------------
   */

  export type ArrowKind = 'next' | 'external-link';

  const ArrowKinds = variants<ArrowKind, AxoSymbol.Name>(
    'AxoBaseItem.ArrowKind',
    {
      next: 'chevron-[end]',
      'external-link': 'open',
    }
  );

  export type ArrowProps = Readonly<{
    kind?: ArrowKind;
  }>;

  export const Arrow: FC<ArrowProps> = memo(props => {
    const { kind = 'next' } = props;
    return (
      <div className="axo-item-arrow">
        <AxoSymbol.InlineGlyph label={null} symbol={ArrowKinds.get(kind)} />
      </div>
    );
  });

  Arrow.displayName = 'AxoBaseItem.Arrow';
}
