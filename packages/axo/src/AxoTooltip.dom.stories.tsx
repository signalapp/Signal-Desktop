// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only
import type { JSX, ReactNode } from 'react';
import { useCallback, useState } from 'react';
import type { Meta } from '@storybook/react';
import { action } from '@storybook/addon-actions';
import { AxoTooltip } from './AxoTooltip.dom.tsx';
import { AxoButton } from './AxoButton.dom.tsx';
import { tw } from './tw.dom.tsx';
import { useTimers } from './timers.dom.tsx';
import { AxoScrollArea } from './AxoScrollArea.dom.tsx';
import { AxoDialog } from './dialogs/AxoDialog.dom.tsx';

export default {
  title: 'Axo/AxoTooltip',
} satisfies Meta;

const LONG_TEXT = (
  <>
    Lorem ipsum dolor sit amet, consectetur adipisicing elit. Dolore nesciunt
    eligendi velit doloribus ipsum deleniti eaque voluptatibus, sequi quae
    pariatur nulla ad maiores eos, necessitatibus esse mollitia odio consequatur
    aliquid?
  </>
);

function Row(props: { children: ReactNode }) {
  return <div className={tw('flex flex-wrap gap-2')}>{props.children}</div>;
}

function Stack(props: { children: ReactNode }) {
  return <div className={tw('flex flex-col gap-2')}>{props.children}</div>;
}

type ExampleProps = {
  trigger?: string;
  label?: ReactNode;
  side?: AxoTooltip.Side;
  align?: AxoTooltip.Align;
  keyboardShortcut?: string;
  experimentalTimestamp?: number;
  disabled?: boolean;
};

function SimpleExample(props: ExampleProps) {
  return (
    <AxoTooltip.Root
      __FORCE_OPEN
      label={props.label ?? 'Hello World'}
      side={props.side}
      align={props.align}
      keyboardShortcut={props.keyboardShortcut}
      experimentalTimestamp={props.experimentalTimestamp}
      disabled={props.disabled}
    >
      <AxoButton.Root
        variant="strong-primary"
        size="md"
        onClick={action('onClick')}
      >
        {props.trigger ?? 'Hover Me'}
      </AxoButton.Root>
    </AxoTooltip.Root>
  );
}

function Example(props: ExampleProps) {
  const [boundary, setBoundary] = useState<HTMLElement | null>(null);
  return (
    <AxoTooltip.CollisionBoundary boundary={boundary}>
      <div
        className={tw('size-100 snap-both snap-mandatory overflow-auto border')}
        ref={setBoundary}
      >
        <div className={tw('flex size-250 items-center justify-center')}>
          <div className={tw('snap-center')}>
            <SimpleExample {...props} />
          </div>
        </div>
      </div>
    </AxoTooltip.CollisionBoundary>
  );
}

export function Sides(): JSX.Element {
  return (
    <Stack>
      <Row>
        <Example trigger="Top" side="top" />
        <Example trigger="Bottom" side="bottom" />
        <Example trigger="Inline Start" side="inline-start" />
        <Example trigger="Inline End" side="inline-end" />
      </Row>
      <Row>
        <Example trigger="Top" side="top" label={LONG_TEXT} />
        <Example trigger="Bottom" side="bottom" label={LONG_TEXT} />
        <Example trigger="Inline Start" side="inline-start" label={LONG_TEXT} />
        <Example trigger="Inline End" side="inline-end" label={LONG_TEXT} />
      </Row>
    </Stack>
  );
}

export function Align(): JSX.Element {
  return (
    <Stack>
      <Row>
        <Example trigger="Center" align="center" />
        <Example trigger="Center" align="force-start" />
        <Example trigger="Center" align="force-end" />
      </Row>
      <Row>
        <Example trigger="Center" align="center" label={LONG_TEXT} />
        <Example trigger="Center" align="force-start" label={LONG_TEXT} />
        <Example trigger="Center" align="force-end" label={LONG_TEXT} />
      </Row>
    </Stack>
  );
}

export function Accessories(): JSX.Element {
  return (
    <Stack>
      <Row>
        <Example trigger="None" />
        <Example trigger="Keyboard Shortcut" keyboardShortcut="⌘⇧Y" />
        {/* oxlint-disable-next-line react/purity */}
        <Example trigger="Timestamp" experimentalTimestamp={Date.now()} />
      </Row>
      <Row>
        <Example label={LONG_TEXT} trigger="None" />
        <Example
          label={LONG_TEXT}
          trigger="Keyboard Shortcut"
          keyboardShortcut="⌘⇧Y"
        />
        <Example
          label={LONG_TEXT}
          trigger="Timestamp"
          // oxlint-disable-next-line react/purity
          experimentalTimestamp={Date.now()}
        />
      </Row>
    </Stack>
  );
}

export function InScrollArea(): JSX.Element {
  return (
    <div className={tw('size-100')}>
      <AxoScrollArea.Root scrollbarWidth="thin" orientation="both">
        <AxoScrollArea.Hint edge="top" />
        <AxoScrollArea.Hint edge="bottom" />
        <AxoScrollArea.Hint edge="inline-start" />
        <AxoScrollArea.Hint edge="inline-end" />
        <AxoScrollArea.Viewport>
          <AxoScrollArea.Content>
            <div className={tw('grid w-max grid-cols-3 gap-50 p-50')}>
              {Array.from({ length: 9 }, (_, index) => {
                return <SimpleExample key={index} />;
              })}
            </div>
          </AxoScrollArea.Content>
        </AxoScrollArea.Viewport>
      </AxoScrollArea.Root>
    </div>
  );
}

export function InDialog(): JSX.Element {
  return (
    <AxoDialog.Root open>
      <AxoDialog.Content
        size="md"
        escape="cancel-is-destructive"
        disableMissingAriaDescriptionWarning
      >
        <AxoDialog.Header>
          <AxoDialog.Title>Title</AxoDialog.Title>
          <AxoDialog.Close />
        </AxoDialog.Header>
        <AxoDialog.Body>
          <div className={tw('flex flex-col items-center-safe gap-50 py-50')}>
            {Array.from({ length: 6 }, (_, index) => {
              return <SimpleExample key={index} />;
            })}
          </div>
        </AxoDialog.Body>
        <AxoDialog.Footer>
          <AxoDialog.Actions>
            <AxoDialog.IconAction
              variant="strong-primary"
              symbol="send-fill"
              label="Send message"
              onClick={action('onSave')}
            />
          </AxoDialog.Actions>
        </AxoDialog.Footer>
      </AxoDialog.Content>
    </AxoDialog.Root>
  );
}

export function Disabled(): JSX.Element {
  return <SimpleExample disabled />;
}

export function DisabledWhenIdle(): JSX.Element {
  const [disabled, setDisabled] = useState(false);
  const timers = useTimers();

  const handleMouseMove = useCallback(() => {
    setDisabled(false);
    timers.cancelAll();
    timers.add(3_000, () => setDisabled(true));
  }, [timers]);

  return (
    <Stack>
      <p>
        Hover the button and stop moving the mouse: the tooltip hides after 3
        seconds.
      </p>
      <div onMouseMove={handleMouseMove}>
        <AxoTooltip.Root label="Hides when the mouse stops" disabled={disabled}>
          <AxoButton.Root
            variant="strong-primary"
            size="md"
            onClick={action('onClick')}
          >
            Hover Me
          </AxoButton.Root>
        </AxoTooltip.Root>
      </div>
    </Stack>
  );
}

export function LongText(): ReactNode {
  return (
    <AxoTooltip.Root __FORCE_OPEN label="This person is in your contacts.">
      <AxoButton.Root variant="strong-primary" size="md">
        Hover Me
      </AxoButton.Root>
    </AxoTooltip.Root>
  );
}
