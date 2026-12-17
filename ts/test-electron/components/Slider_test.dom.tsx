// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

import { Slider } from '../../components/Slider.dom.tsx';

describe('<Slider>', () => {
  it('uses the track position for clicks after a drag', () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const values: Array<number> = [];

    try {
      flushSync(() => {
        root.render(
          <Slider
            containerStyle={{ position: 'fixed', left: 100, width: 200 }}
            label="Hue"
            value={50}
            onChange={value => values.push(value)}
          />
        );
      });

      const track = container.querySelector('[role="button"]');
      const handle = container.querySelector('[role="slider"]');
      assert.isOk(track);
      assert.isOk(handle);

      const grab = handle.getBoundingClientRect().left + 8;
      handle.dispatchEvent(
        new MouseEvent('mousedown', { bubbles: true, clientX: grab })
      );
      document.dispatchEvent(
        new MouseEvent('mousemove', { clientX: grab + 40 })
      );
      document.dispatchEvent(new MouseEvent('mouseup'));
      // A click on the handle can follow mouseup and should not move it.
      handle.dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: grab + 40 })
      );
      assert.lengthOf(values, 1);

      track.dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: 200 })
      );
      assert.strictEqual(values.at(-1), 50);
      track.dispatchEvent(
        new MouseEvent('click', { bubbles: true, clientX: 300 })
      );
      assert.strictEqual(values.at(-1), 100);
    } finally {
      root.unmount();
      container.remove();
    }
  });
});
