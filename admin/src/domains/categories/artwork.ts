import adminNakama from '../../lib/nakama';
import { canonicalizeCanvasJpeg, type CropImage } from '../questions/imageProcessing';

export interface Artwork { id: string; name: string; width: number; height: number; uses?: number }
export interface Crop { zoom: number; x: number; y: number }

export function cropRectangle(width: number, height: number, crop: Crop) {
  const size = Math.min(width, height) / Math.max(1, Math.min(3, crop.zoom));
  return { size, left: (width - size) * Math.max(0, Math.min(1, crop.x)), top: (height - size) * Math.max(0, Math.min(1, crop.y)) };
}

export function paintCrop(canvas: HTMLCanvasElement, image: CropImage, crop: Crop, edge: number) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser could not prepare this image.');
  canvas.width = edge; canvas.height = edge;
  const { size, left, top } = cropRectangle(image.width, image.height, crop);
  context.fillStyle = '#fff'; context.fillRect(0, 0, edge, edge);
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(image.source, left, top, size, size, 0, 0, edge, edge);
}

export function prepareArtwork(image: CropImage, crop: Crop): string {
  if (Math.min(image.width, image.height) < 128) throw new Error('Use an image at least 128 × 128 pixels.');
  const canvas = document.createElement('canvas');
  const sourceEdge = cropRectangle(image.width, image.height, crop).size;
  if (sourceEdge < 128) throw new Error('Zoom out to keep at least 128 × 128 pixels in the crop.');
  for (const edge of [960, 768, 640, 512]) {
    paintCrop(canvas, image, crop, Math.min(edge, Math.floor(sourceEdge)));
    for (const quality of [.88, .76, .64, .5]) {
      const dataUrl = canonicalizeCanvasJpeg(canvas.toDataURL('image/jpeg', quality));
      if ((dataUrl.length - 23) * .75 <= 98304) return dataUrl;
    }
  }
  throw new Error('This image is too detailed to optimize. Try a closer crop or another image.');
}

export async function uploadArtwork(dataUrl: string, name: string) {
  return (await adminNakama.rpc<{ image: Artwork }>('category_image', { operation: 'upload', dataUrl, name })).image;
}
export async function readArtwork(id: string) {
  const result = await adminNakama.rpc<{ dataUrl: string }>('category_image', { operation: 'read', id });
  if (typeof result.dataUrl !== 'string' || result.dataUrl.length > 131100 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(result.dataUrl)) throw new Error('Invalid topic image');
  return result.dataUrl;
}
