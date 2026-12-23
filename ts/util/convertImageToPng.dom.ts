// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

import { IMAGE_PNG } from '../types/MIME.std.ts';
import { canvasToBlob } from './canvasToBlob.dom.ts';

/** Clipboards take PNG everywhere; re-encode anything else (first frame). */
export async function convertImageToPng(image: Blob): Promise<Blob> {
  if (image.type === IMAGE_PNG) {
    return image;
  }
  const bitmap = await createImageBitmap(image);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('convertImageToPng: no 2d context');
    }
    context.drawImage(bitmap, 0, 0);
    return await canvasToBlob(canvas, IMAGE_PNG);
  } finally {
    bitmap.close();
  }
}
