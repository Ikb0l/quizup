import { requireAdminCapability } from './admin';
import { validateQuestionJpeg } from './profile-policy';
import { decodeData } from './utils';
import { checkRateLimit } from '../rate-limiter';

export function readQuestionImage(value: any): any {
  if (!value) return null;
  if (Array.isArray(value)) value = decodeData(new Uint8Array(value));
  return typeof value === 'string' ? JSON.parse(value) : value;
}

// Hash deduplication makes retries safe and keeps archives small: they store the
// immutable asset ID, never another copy of the image or its original filename.
export function storeQuestionImage(nk: nkruntime.Nakama, userId: string, dataUrl: any): any {
  var image = validateQuestionJpeg(dataUrl);
  var rows: any = nk.sqlQuery(`INSERT INTO question_images(id, content_hash, jpeg, width, height, created_by)
    VALUES ($1, $2, decode($3,'base64'), $4, $5, $6)
    ON CONFLICT(content_hash) DO UPDATE SET content_hash=EXCLUDED.content_hash,last_used_at=now()
    RETURNING id, width, height`, [nk.uuidv4(), nk.sha256Hash(image.dataUrl), image.dataUrl.slice(23), image.width, image.height, userId]);
  return rows[0];
}

export function validateQuestionImage(nk: nkruntime.Nakama, userId: string, value: any): any {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value) || typeof value.alt !== 'string'
    || !value.alt.trim() || value.alt.trim().length > 300) throw new Error('Question image needs a description of 1–300 characters.');
  var asset: any;
  if (value.dataUrl !== undefined) {
    asset = storeQuestionImage(nk, userId, value.dataUrl);
  } else {
    if (typeof value.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value.id)) throw new Error('Invalid question image.');
    var assets: any = nk.sqlQuery('UPDATE question_images SET last_used_at=now() WHERE id=$1 RETURNING id, width, height', [value.id]);
    asset = assets[0];
  }
  if (!asset) throw new Error('Question image is unavailable. Upload it again.');
  if (value.essential !== undefined && typeof value.essential !== 'boolean') throw new Error('Invalid essential image flag');
  return { id: asset.id, width: Number(asset.width), height: Number(asset.height), alt: value.alt.trim(),
    essential: value.essential === true };
}

export function rpcQuestionImage(ctx: nkruntime.Context, logger: nkruntime.Logger, nk: nkruntime.Nakama, payload: string): string {
  if (!ctx.userId) throw new Error('Authentication required');
  if (!payload || payload.length > 140000) throw new Error('Invalid question image request');
  var request = JSON.parse(payload);
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid question image request');
  if (request.operation === 'upload') {
    // Content authors only; players can read known opaque IDs, never enumerate
    // the question bank or obtain answer/explanation data through this endpoint.
    requireAdminCapability(ctx, nk, logger, 'questions.create');
    checkRateLimit(ctx, logger, nk, 'question_image_upload');
    return JSON.stringify({ image: storeQuestionImage(nk, ctx.userId, request.dataUrl) });
  }
  if (request.operation !== 'read' || typeof request.id !== 'string'
    || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(request.id)) throw new Error('Invalid question image request');
  checkRateLimit(ctx, logger, nk, 'question_image_read');
  var rows: any = nk.sqlQuery("SELECT replace(encode(jpeg,'base64'), E'\\n', '') AS data FROM question_images WHERE id=$1", [request.id]);
  if (!rows.length) throw new Error('Question image is unavailable');
  return JSON.stringify({ dataUrl: 'data:image/jpeg;base64,' + rows[0].data });
}
