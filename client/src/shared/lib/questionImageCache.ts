import { nakama } from './nakama';

// Question assets are immutable and public to match participants. A cached
// promise means the browser has decoded the image, not merely fetched bytes.
const images = new Map<string, Promise<string>>();

export function evictQuestionImage(id: string): void { images.delete(id); }

/** The anonymous admin preview receives the asset from its trusted parent. */
export function seedQuestionPreviewImage(id: string, dataUrl: string): boolean {
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(dataUrl) || dataUrl.length > 131100) return false;
  images.set(id, Promise.resolve(dataUrl));
  if (images.size > 24) images.delete(images.keys().next().value!);
  return true;
}

export function preloadQuestionImage(id: string): Promise<string> {
  let pending = images.get(id);
  if (pending) return pending;
  pending = new Promise<string>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('Image readiness timed out')), 8000);
    void nakama.rpc<{ dataUrl: string }>('question_image', { operation: 'read', id }).then(async result => {
      const dataUrl = result.dataUrl;
      if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(dataUrl) || dataUrl.length > 131100) throw new Error('Invalid image');
      const image = new Image();
      if (image.decode) { image.src = dataUrl; await image.decode(); }
      else await new Promise<void>((done, fail) => {
        image.onload = () => done(); image.onerror = () => fail(new Error('Image decode failed')); image.src = dataUrl;
      });
      resolve(dataUrl);
    }, reject).catch(reject).finally(() => window.clearTimeout(timeout));
  }).catch(error => { images.delete(id); throw error; });
  images.set(id, pending);
  if (images.size > 24) images.delete(images.keys().next().value!);
  return pending;
}
