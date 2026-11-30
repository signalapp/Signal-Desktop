// Copyright 2017 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

const INTERVAL = 1000;

type Listener = () => void;
type Unsubscribe = () => void;

const listeners = new Set<Listener>();

export function onTimeTravel(listener: Listener): Unsubscribe {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function startTimeTravelDetector(): void {
  let lastTime = Date.now();
  setInterval(() => {
    const currentTime = Date.now();

    const sinceLastTime = currentTime - lastTime;
    if (sinceLastTime > INTERVAL * 2) {
      for (const listener of listeners) {
        listener();
      }
    }

    lastTime = currentTime;
  }, INTERVAL);
}
