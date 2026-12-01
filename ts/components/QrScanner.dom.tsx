// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useEffectEvent, useRef } from 'react';

import type { ReactNode } from 'react';

import { tw } from '../axo/tw.dom.tsx';
import { findBestMatchingCameraId } from '../calling/findBestMatchingDevice.std.ts';
import { createLogger } from '../logging/log.std.ts';
import { toLogFormat } from '../types/errors.std.ts';
import { requestCameraPermissions } from '../util/callingPermissions.dom.ts';
import {
  QR_CODE_TARGET_RATIO,
  detectQrCode,
} from '../util/detectQrCode.dom.ts';
import { drop } from '../util/drop.std.ts';

const log = createLogger('QrScanner');

const SCAN_INTERVAL_MS = 200;

export type QrScannerProps = Readonly<{
  preferredCameraId: string | undefined;
  onDetect: (value: string) => void;
}>;

export function QrScanner({
  preferredCameraId,
  onDetect,
}: QrScannerProps): ReactNode {
  const videoRef = useRef<HTMLVideoElement>(null);
  const handleDetect = useEffectEvent((value: string) => onDetect(value));

  useEffect(() => {
    let isActive = true;
    let stream: MediaStream | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let lastValue: string | undefined;

    function scan(video: HTMLVideoElement): void {
      if (!isActive) {
        return;
      }
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        try {
          const value = detectQrCode(video);
          if (value !== lastValue) {
            lastValue = value;
            if (value != null) {
              handleDetect(value);
            }
          }
        } catch (error) {
          log.warn('detectQrCode failed', toLogFormat(error));
        }
      }
      if (isActive) {
        timeout = setTimeout(() => scan(video), SCAN_INTERVAL_MS);
      }
    }

    async function start(): Promise<void> {
      try {
        if (!(await requestCameraPermissions({ forCalling: false }))) {
          log.warn('Camera permission not granted');
          return;
        }

        const devices = await navigator.mediaDevices.enumerateDevices();
        const cameraId = findBestMatchingCameraId({
          available: devices.filter(device => device.kind === 'videoinput'),
          preferred: preferredCameraId ?? null,
        });

        const videoConstraints: MediaTrackConstraints = {
          width: { ideal: 1280 },
          height: { ideal: 720 },
        };

        if (cameraId != null) {
          try {
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: { ...videoConstraints, deviceId: { exact: cameraId } },
            });
          } catch (error) {
            log.warn(
              'Unable to start preferred camera, falling back',
              toLogFormat(error)
            );
            stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: videoConstraints,
            });
          }
        }
      } catch (error) {
        log.error('Unable to start camera', toLogFormat(error));
        return;
      }

      if (!stream) {
        log.error('Unable to start camera');
        return;
      }

      const videoEl = videoRef.current;
      if (!isActive || videoEl == null) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }

      videoEl.srcObject = stream;
      try {
        await videoEl.play();
      } catch (error) {
        log.warn('Unable to play camera stream', toLogFormat(error));
        return;
      }
      scan(videoEl);
    }

    drop(start());

    return () => {
      isActive = false;
      clearTimeout(timeout);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, [preferredCameraId]);

  return (
    <div className={tw('relative overflow-hidden curved-18')}>
      <video
        ref={videoRef}
        className={tw(
          'block aspect-square w-lg max-w-full -scale-x-100 object-cover'
        )}
        muted
        playsInline
      />
      <ScanTarget />
    </div>
  );
}

function ScanTarget(): ReactNode {
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 100"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      className={tw('absolute inset-0 m-auto text-primary-oncolor')}
      style={{ height: `${QR_CODE_TARGET_RATIO * 100}%` }}
    >
      {[0, 90, 180, 270].map(degrees => (
        <path
          key={degrees}
          // vertical line, then 8px arc, then horizontal line
          d="M1 20V9a8 8 0 0 1 8-8h11"
          transform={`rotate(${degrees} 50 50)`}
        />
      ))}
    </svg>
  );
}
