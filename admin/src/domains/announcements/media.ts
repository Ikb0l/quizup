import { canonicalizeCanvasJpeg, type CropImage } from '../questions/imageProcessing';
export interface AnnouncementCrop { zoom: number; x: number; y: number }
export function announcementCropRectangle(width: number, height: number, crop: AnnouncementCrop) {
  const zoom = Math.max(1, Math.min(3, crop.zoom));
  const w = Math.min(width, height * 16 / 9) / zoom, h = w * 9 / 16;
  return { width: w, height: h, left: (width - w) * Math.max(0, Math.min(1, crop.x)), top: (height - h) * Math.max(0, Math.min(1, crop.y)) };
}
export function paintAnnouncementCrop(canvas: HTMLCanvasElement, image: CropImage, crop: AnnouncementCrop, width: number) {
  const rectangle = announcementCropRectangle(image.width, image.height, crop);
  canvas.width = Math.min(width, Math.floor(rectangle.width)); canvas.height = Math.round(canvas.width * 9 / 16);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Your browser could not prepare this image.');
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(image.source, rectangle.left, rectangle.top, rectangle.width, rectangle.height, 0, 0, canvas.width, canvas.height);
}
export function prepareAnnouncementCrop(image: CropImage, crop: AnnouncementCrop) {
  if (announcementCropRectangle(image.width, image.height, crop).height < 128) throw new Error('Use a larger image or zoom out to keep the image clear.');
  const canvas = document.createElement('canvas');
  for (const width of [1280, 1024, 800, 640]) {
    paintAnnouncementCrop(canvas, image, crop, width);
    for (const quality of [.88, .76, .64, .5]) {
      const dataUrl = canonicalizeCanvasJpeg(canvas.toDataURL('image/jpeg', quality));
      if ((dataUrl.length - 23) * .75 <= 98304) return dataUrl;
    }
  }
  throw new Error('Try a closer crop or a less detailed image.');
}
