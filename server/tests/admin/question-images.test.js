const test = require('node:test');
const assert = require('node:assert/strict');
const { validateQuestionJpeg } = require('../../build/main/profile-policy.js');
const { rpcQuestionImage, validateQuestionImage, storeQuestionImage } = require('../../build/main/question-images.js');
const jpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAEAAQADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAQG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnYCxmQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH/9k=';
const logger = { warn() {}, error() {}, info() {}, debug() {} };
test('question JPEG boundary rejects external URLs, SVG, oversized and malformed files', () => {
  const image = validateQuestionJpeg(jpeg); assert.equal(image.width, 256); assert.equal(image.height, 256);
  for (const input of ['https://example.com/a.jpg', 'data:image/svg+xml;base64,AAAA', jpeg.slice(0,-10), 'data:image/jpeg;base64,'+'A'.repeat(140000)]) assert.throws(() => validateQuestionJpeg(input));
});
test('only authorized authors can upload and unauthenticated users cannot read', () => {
  const nk = { storageRead: () => [], sqlQuery: () => [] };
  assert.throws(() => rpcQuestionImage({}, logger, nk, JSON.stringify({ operation: 'read', id: '11111111-1111-4111-8111-111111111111' })), /Authentication/);
  assert.throws(() => rpcQuestionImage({ userId: 'player', env: {} }, logger, nk, JSON.stringify({ operation: 'upload', dataUrl: jpeg })), /admin|Admin|permission|Unauthorized|Telegram/);
});
test('imports can recreate portable immutable assets and resolve server-owned dimensions', () => {
  const asset = { id: '11111111-1111-4111-8111-111111111111', width: 256, height: 256 }; let calls = 0;
  const nk = { uuidv4: () => asset.id, sha256Hash: () => 'a'.repeat(64), sqlQuery(sql, params) { calls++; assert.ok(sql.includes('ON CONFLICT(content_hash)')); assert.equal(params[2], jpeg.slice(23)); return [asset]; } };
  assert.deepEqual(storeQuestionImage(nk, 'author', jpeg), asset);
  assert.deepEqual(validateQuestionImage(nk, 'author', { id: 'old-server-id', alt: ' A blue square ', dataUrl: jpeg }), { ...asset, alt: 'A blue square', essential: false });
  assert.equal(calls, 2);
});
