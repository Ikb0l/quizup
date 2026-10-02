export type ProfileImageSlot = 'avatar' | 'cover';
export interface CropImage { source: CanvasImageSource; width: number; height: number; close: () => void }

export function inputImageDimensions(buffer: ArrayBuffer): { width: number; height: number } {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer);
  if (bytes.length < 24) throw new Error('imageType');
  if (bytes[0] === 137 && bytes[1] === 80 && bytes[2] === 78 && bytes[3] === 71 && bytes[12] === 73 && bytes[13] === 72 && bytes[14] === 68 && bytes[15] === 82) return { width: view.getUint32(16), height: view.getUint32(20) };
  if (bytes[0] === 255 && bytes[1] === 216) {
    let p = 2;
    while (p + 9 < bytes.length) {
      if (bytes[p++] !== 255) throw new Error('imageType');
      while (bytes[p] === 255) p++;
      const marker = bytes[p++];
      if (marker === 218 || marker === 217) break;
      const length = view.getUint16(p);
      if (length < 2 || p + length > bytes.length) throw new Error('imageType');
      if (marker === 192 || marker === 194) return { width: view.getUint16(p + 5), height: view.getUint16(p + 3) };
      p += length;
    }
  }
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
    const kind = String.fromCharCode(...bytes.slice(12, 16));
    if (kind === 'VP8X' && bytes.length >= 30) return { width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16), height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16) };
    if (kind === 'VP8 ' && bytes.length >= 30 && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) return { width: view.getUint16(26, true) & 16383, height: view.getUint16(28, true) & 16383 };
    if (kind === 'VP8L' && bytes.length >= 25 && bytes[20] === 47) return { width: 1 + bytes[21] + ((bytes[22] & 63) << 8), height: 1 + (bytes[22] >> 6) + (bytes[23] << 2) + ((bytes[24] & 15) << 10) };
  }
  throw new Error('imageType');
}

export async function readCropImage(file: File): Promise<CropImage> {
  if (file.size > 8 * 1024 * 1024) throw new Error('imageSize');
  const dimensions = inputImageDimensions(await file.arrayBuffer());
  if (dimensions.width < 32 || dimensions.height < 32 || dimensions.width > 12000 || dimensions.height > 12000 || dimensions.width * dimensions.height > 20000000) throw new Error('imageDimensions');
  if (typeof createImageBitmap === 'function') {
    try {
      const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: image, width: image.width, height: image.height, close: () => image.close() };
    } catch { /* Safari's supported image decoders also work through an HTML image. */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch { URL.revokeObjectURL(url); throw new Error('imageType'); }
}

export function drawProfileCrop(canvas: HTMLCanvasElement, image: CropImage, zoom: number, panX: number, panY: number) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('imageType');
  const scale = Math.max(canvas.width / image.width, canvas.height / image.height) * Math.max(1, Math.min(3, zoom));
  const width = image.width * scale, height = image.height * scale;
  context.fillStyle = '#f4efe5'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(image.source, -(width - canvas.width) / 2 + Math.max(-1, Math.min(1, panX)) * (width - canvas.width) / 2, -(height - canvas.height) / 2 + Math.max(-1, Math.min(1, panY)) * (height - canvas.height) / 2, width, height);
}

/** Canvas is sRGB, but some browsers still attach an ICC segment. Store only its pixels. */
export function canonicalizeCanvasJpeg(dataUrl: string): string {
  if (!dataUrl.startsWith('data:image/jpeg;base64,')) throw new Error('imageType');
  const raw = atob(dataUrl.slice(23));
  if (raw.charCodeAt(0) !== 255 || raw.charCodeAt(1) !== 216) throw new Error('imageType');
  const segments = [raw.slice(0, 2)];
  let position = 2;
  while (position + 3 < raw.length) {
    const start = position;
    if (raw.charCodeAt(position++) !== 255) throw new Error('imageType');
    while (raw.charCodeAt(position) === 255) position++;
    const marker = raw.charCodeAt(position++);
    const length = (raw.charCodeAt(position) << 8) | raw.charCodeAt(position + 1);
    if (length < 2 || position + length > raw.length) throw new Error('imageType');
    if (marker === 218) {
      segments.push(raw.slice(start));
      return 'data:image/jpeg;base64,' + btoa(segments.join(''));
    }
    position += length;
    // Exclude EXIF, ICC, other application metadata and comments. Keep JFIF and codec tables.
    if (!(marker >= 225 && marker <= 239) && marker !== 254) segments.push(raw.slice(start, position));
  }
  throw new Error('imageType');
}

export function exportProfileCrop(image: CropImage, slot: ProfileImageSlot, zoom: number, panX: number, panY: number) {
  const canvas = document.createElement('canvas');
  const maxBytes = slot === 'avatar' ? 32768 : 98304;
  // Keep the same portrait composition at every quality/size; noisy photos can
  // shrink without becoming a different crop or exceeding the upload budget.
  const sizes = slot === 'avatar' ? [[256, 256]] : [[720, 1080], [600, 900], [480, 720]];
  for (const [width, height] of sizes) {
    canvas.width = width; canvas.height = height;
    drawProfileCrop(canvas, image, zoom, panX, panY);
    for (const quality of [.88, .8, .7, .6, .5, .4, .3]) {
      const value = canonicalizeCanvasJpeg(canvas.toDataURL('image/jpeg', quality));
      if ((value.length - 23) * .75 <= maxBytes) return value;
    }
  }
  throw new Error('imageSize');
}
