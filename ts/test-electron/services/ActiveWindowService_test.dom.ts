// Copyright 2020 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { assert } from 'chai';
import * as sinon from 'sinon';

import {
  getActiveWindowService,
  type WindowFocusListener,
} from '../../services/ActiveWindowService.std.ts';

describe('ActiveWindowService', () => {
  const fakeIpcEvent = {};

  beforeEach(function (this: Mocha.Context) {
    this.clock = sinon.useFakeTimers({
      now: 1000,
      toFake: ['setTimeout', 'clearTimeout', 'Date'],
    });
  });

  afterEach(function (this: Mocha.Context) {
    this.clock.restore();
  });

  function createFakeDocument() {
    return document.createElement('div');
  }

  function createFakeIpc() {
    const listeners = new Set<WindowFocusListener>();
    return {
      on(_channel: 'set-window-focus', listener: WindowFocusListener): void {
        listeners.add(listener);
      },
      emit(_channel: 'set-window-focus', event: unknown, isFocused: unknown) {
        for (const listener of listeners) {
          listener(event, isFocused);
        }
      },
    };
  }

  it('is inactive at the start', () => {
    const service = getActiveWindowService(
      createFakeDocument(),
      createFakeIpc()
    );

    assert.isFalse(service.isActive());
  });

  it('becomes active after focusing', () => {
    const fakeIpc = createFakeIpc();
    const service = getActiveWindowService(createFakeDocument(), fakeIpc);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

    assert.isTrue(service.isActive());
  });

  it('becomes inactive after 15 seconds without interaction', function (this: Mocha.Context) {
    const fakeIpc = createFakeIpc();
    const service = getActiveWindowService(createFakeDocument(), fakeIpc);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

    this.clock.tick(5000);
    assert.isTrue(service.isActive());

    this.clock.tick(9999);
    assert.isTrue(service.isActive());

    this.clock.tick(1);
    assert.isFalse(service.isActive());
  });

  ['click', 'keydown', 'mousedown', 'mousemove', 'touchstart', 'wheel'].forEach(
    (eventName: string) => {
      if (eventName === 'wheel') {
        it('stays active for a second after a wheel event, even if unfocused', function (this: Mocha.Context) {
          const fakeDocument = createFakeDocument();
          const fakeIpc = createFakeIpc();
          const service = getActiveWindowService(fakeDocument, fakeIpc);

          fakeIpc.emit('set-window-focus', fakeIpcEvent, false);
          this.clock.tick(1);
          fakeDocument.dispatchEvent(new Event(eventName));
          assert.isTrue(service.isActive());
          this.clock.tick(1001);
          assert.isFalse(service.isActive());
        });
      } else {
        it(`is inactive even in the face of ${eventName} events if unfocused`, () => {
          const fakeDocument = createFakeDocument();
          const fakeIpc = createFakeIpc();
          const service = getActiveWindowService(fakeDocument, fakeIpc);

          fakeIpc.emit('set-window-focus', fakeIpcEvent, false);

          fakeDocument.dispatchEvent(new Event(eventName));
          assert.isFalse(service.isActive());
        });
      }

      it(`stays active if focused and receiving ${eventName} events`, function (this: Mocha.Context) {
        const fakeDocument = createFakeDocument();
        const fakeIpc = createFakeIpc();
        const service = getActiveWindowService(fakeDocument, fakeIpc);

        fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

        fakeDocument.dispatchEvent(new Event(eventName));
        assert.isTrue(service.isActive());

        this.clock.tick(8000);
        fakeDocument.dispatchEvent(new Event(eventName));
        assert.isTrue(service.isActive());

        this.clock.tick(8000);
        fakeDocument.dispatchEvent(new Event(eventName));
        assert.isTrue(service.isActive());
      });
    }
  );

  it('is inactive immediately after a blur event, despite any previous events', () => {
    const fakeDocument = createFakeDocument();
    const fakeIpc = createFakeIpc();
    const service = getActiveWindowService(fakeDocument, fakeIpc);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

    fakeDocument.dispatchEvent(new Event('click'));
    // Important to also test a non-focusing event
    fakeDocument.dispatchEvent(new Event('wheel'));
    fakeIpc.emit('set-window-focus', fakeIpcEvent, false);

    assert.isFalse(service.isActive());
  });

  it('calls callbacks when going from unfocused to focused', () => {
    const fakeIpc = createFakeIpc();
    const service = getActiveWindowService(createFakeDocument(), fakeIpc);

    const callback = sinon.stub();
    service.registerForActive(callback);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

    sinon.assert.calledOnce(callback);
  });

  it('calls callbacks when receiving a click event after being focused', function (this: Mocha.Context) {
    const fakeDocument = createFakeDocument();
    const fakeIpc = createFakeIpc();
    const service = getActiveWindowService(fakeDocument, fakeIpc);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

    this.clock.tick(20000);

    const callback = sinon.stub();
    service.registerForActive(callback);

    fakeDocument.dispatchEvent(new Event('click'));

    sinon.assert.calledOnce(callback);
  });

  it('only calls callbacks every 5 seconds; it is throttled', function (this: Mocha.Context) {
    const fakeIpc = createFakeIpc();
    const service = getActiveWindowService(createFakeDocument(), fakeIpc);

    const callback = sinon.stub();
    service.registerForActive(callback);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);
    fakeIpc.emit('set-window-focus', fakeIpcEvent, false);
    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);
    fakeIpc.emit('set-window-focus', fakeIpcEvent, false);
    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);
    fakeIpc.emit('set-window-focus', fakeIpcEvent, false);

    sinon.assert.calledOnce(callback);

    this.clock.tick(15000);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

    sinon.assert.calledTwice(callback);
  });

  it('can remove callbacks', () => {
    const fakeDocument = createFakeDocument();
    const fakeIpc = createFakeIpc();
    const service = getActiveWindowService(fakeDocument, fakeIpc);

    const callback = sinon.stub();
    service.registerForActive(callback);
    service.unregisterForActive(callback);

    fakeIpc.emit('set-window-focus', fakeIpcEvent, true);

    sinon.assert.notCalled(callback);
  });
});
