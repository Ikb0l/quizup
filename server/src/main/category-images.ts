import { requireAdminCapability } from './admin';
import { validateQuestionJpeg } from './profile-policy';
import { checkRateLimit } from '../rate-limiter';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateCategoryArtworkId(nk: nkruntime.Nakama, value: any): string | null {
  if (value === null || value === '') return null;
  if (typeof value !== 'string' || !UUID.test(value)) throw new Error('Invalid topic image');
  var rows: any = nk.sqlQuery('SELECT id FROM category_images WHERE id=$1', [value]);
  if (!rows.length) throw new Error('Topic image is unavailable. Upload it again.');
  return value;
}

export function storeCategoryImage(nk: nkruntime.Nakama, actor: string, dataUrl: any, name: any): any {
  // Reuse the pixel/metadata validation used for question media, with a square
  // contract so all topic covers and thumbnails share the reviewed crop.
  var image = validateQuestionJpeg(dataUrl);
  if (image.width !== image.height || image.width < 128) throw new Error('Topic artwork must be square and at least 128 × 128 pixels');
  var label = typeof name === 'string' ? name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 120) : '';
  var result: any = nk.sqlQuery(`INSERT INTO category_images(id,content_hash,jpeg,width,height,name,created_by)
    VALUES($1,$2,decode($3,'base64'),$4,$5,$6,$7)
    ON CONFLICT(content_hash) DO UPDATE SET content_hash=EXCLUDED.content_hash
    RETURNING id,width,height,name`, [nk.uuidv4(), nk.sha256Hash(image.dataUrl), image.dataUrl.slice(23), image.width, image.height, label || 'Topic image', actor]);
  return result[0];
}

export function rpcCategoryImage(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  if (!payload || payload.length > 140000) throw new Error('Invalid topic image request');
  var request = JSON.parse(payload);
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid topic image request');
  if (request.operation === 'read') {
    if (typeof request.id !== 'string' || !UUID.test(request.id)) throw new Error('Invalid topic image');
    checkRateLimit(ctx, logger, nk, 'category_image_read');
    var rows: any = nk.sqlQuery("SELECT replace(encode(jpeg,'base64'), E'\\n', '') AS data FROM category_images WHERE id=$1", [request.id]);
    if (!rows.length) throw new Error('Topic image is unavailable');
    return JSON.stringify({ dataUrl: 'data:image/jpeg;base64,' + rows[0].data });
  }
  requireAdminCapability(ctx, nk, logger, 'categories.manage');
  if (request.operation === 'upload') {
    checkRateLimit(ctx, logger, nk, 'category_image_upload');
    return JSON.stringify({ image: storeCategoryImage(nk, ctx.userId, request.dataUrl, request.name) });
  }
  if (request.operation === 'list') {
    checkRateLimit(ctx, logger, nk, 'category_image_list');
    var offset = request.offset === undefined ? 0 : request.offset;
    if (!Number.isInteger(offset) || offset < 0 || offset > 100000) throw new Error('Invalid library page');
    var search = typeof request.search === 'string' ? request.search.trim().slice(0, 100) : '';
    var images: any = nk.sqlQuery(`SELECT i.id,i.name,i.width,i.height,i.created_at,
      (SELECT count(*)::integer FROM categories c WHERE c.artwork_id=i.id) AS uses
      FROM category_images i WHERE $1='' OR strpos(lower(i.name),lower($1))>0
      ORDER BY i.created_at DESC,i.id DESC LIMIT 25 OFFSET $2`, [search, offset]);
    return JSON.stringify({ images: images.slice(0, 24), hasMore: images.length > 24 });
  }
  throw new Error('Unknown topic image operation');
}
