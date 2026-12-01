// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import jsQR from 'jsqr';

// Size of target bullseye, as fraction of shorter side of video
export const QR_CODE_TARGET_RATIO = 0.45;
// A buffer around the scan target bullseye to include in the scan
const QR_CODE_CROP_PADDING_RATIO = 0.15;
const MAX_CAPTURE_SIZE = 640;

let canvas: OffscreenCanvas | undefined;

function captureCenterSquare(video: HTMLVideoElement): ImageData | undefined {
  const { videoWidth, videoHeight } = video;
  if (videoWidth === 0 || videoHeight === 0) {
    return undefined;
  }

  const cropSize = Math.round(
    Math.min(videoWidth, videoHeight) *
      (QR_CODE_TARGET_RATIO + QR_CODE_CROP_PADDING_RATIO)
  );
  const cropX = Math.round((videoWidth - cropSize) / 2);
  const cropY = Math.round((videoHeight - cropSize) / 2);
  const size = Math.min(cropSize, MAX_CAPTURE_SIZE);

  if (canvas == null) {
    canvas = new window.OffscreenCanvas(size, size);
  }
  if (canvas.width !== size) {
    canvas.width = size;
  }
  if (canvas.height !== size) {
    canvas.height = size;
  }

  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context == null) {
    return undefined;
  }

  context.drawImage(video, cropX, cropY, cropSize, cropSize, 0, 0, size, size);
  return context.getImageData(0, 0, size, size);
}

export function detectQrCode(video: HTMLVideoElement): string | undefined {
  const imageData = captureCenterSquare(video);
  if (imageData == null) {
    return undefined;
  }
  const result = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'dontInvert',
  });
  return result?.data;
}
