// Copyright 2026 Signal Messenger, LLC
// SPDX-License-Identifier: AGPL-3.0-only

export type CanvasToBlobRequestType = Readonly<{
  id: number;
  bitmap: ImageBitmap;
  mimeType: string;
  quality: number | undefined;
}>;

export type CanvasToBlobResponseType = Readonly<
  { id: number; blob: Blob } | { id: number; error: unknown }
>;

globalThis.onmessage = async ({
  data,
}: MessageEvent<CanvasToBlobRequestType>) => {
  const { id, bitmap, mimeType, quality } = data;

  let response: CanvasToBlobResponseType;
  try {
    const canvas = new globalThis.OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('bitmaprenderer');
    if (!context) {
      throw new Error('Failed to load bitmaprenderer context');
    }
    context.transferFromImageBitmap(bitmap);
    const blob = await canvas.convertToBlob({ type: mimeType, quality });
    response = { id, blob };
  } catch (error) {
    response = { id, error };
  }
  globalThis.postMessage(response);
};
