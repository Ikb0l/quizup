import { canonicalizeCanvasJpeg, readCropImage } from '../components/profile/imageProcessing';

/** Decode a bounded input, resize its pixels and discard all source metadata. */
export async function prepareCommunityImage(file: File): Promise<string> {
  const source = await readCropImage(file);
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('imageType');
    for (const edge of [1280, 1024, 800, 640]) {
      const scale = Math.min(1, edge / Math.max(source.width, source.height));
      canvas.width = Math.round(source.width * scale); canvas.height = Math.round(source.height * scale);
      if (canvas.width < 32 || canvas.height < 32) throw new Error('imageDimensions');
      context.fillStyle = '#faf7f0'; context.fillRect(0, 0, canvas.width, canvas.height);
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
      context.drawImage(source.source, 0, 0, canvas.width, canvas.height);
      for (const quality of [.88, .76, .64, .5]) {
        const data = canonicalizeCanvasJpeg(canvas.toDataURL('image/jpeg', quality));
        if ((data.length - 23) * .75 <= 196608) return data;
      }
    }
    throw new Error('imageSize');
  } finally { source.close(); }
}
