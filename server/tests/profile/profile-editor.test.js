const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { rpcGetProfileEditor, rpcGetProfileMedia, rpcUpdateProfile } = require('../../build/main/profile.js');
const { parseProfileMediaRef, profilePublicFields, validateProfileJpeg, PROFILE_AVATAR_BYTES } = require('../../build/main/profile-policy.js');
const { readProfileOverrides, resolveAvatarUrl } = require('../../build/main/utils.js');

const owner = '11111111-1111-4111-8111-111111111111';
const viewer = '22222222-2222-4222-8222-222222222222';
const oldRevision = '33333333-3333-4333-8333-333333333333';
const oldAvatar = `profile-media:${owner}:avatar:${oldRevision}`;
const oldCover = `profile-media:${owner}:cover:${oldRevision}`;
const requestId = 'profile-editor-request-0001';
const logger = { info() {}, warn() {}, error() {}, debug() {} };
const clone = value => structuredClone(value);
// A real 256px canvas image exported by the production crop encoder (671 bytes).
const avatarJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAQDAwMDAgQDAwMEBAQFBgoGBgUFBgwICQcKDgwPDg4MDQ0PERYTDxAVEQ0NExoTFRcYGRkZDxIbHRsYHRYYGRj/2wBDAQQEBAYFBgsGBgsYEA0QGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBj/wAARCAEAAQADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFgEBAQEAAAAAAAAAAAAAAAAAAAQG/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AnYCxmQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAH/9k=';

function fixture({ existing = true } = {}) {
  let account = { userId: owner, username: 'stable-login', displayName: 'Saved Name', avatarUrl: oldAvatar };
  let objects = new Map();
  const rates = new Map();
  const calls = { reads: [], atomic: [], commits: 0, uuids: 0, sql: [] };
  const key = row => `${row.userId}:${row.collection}:${row.key}`;
  const put = (collection, itemKey, value, version = 'v4') => objects.set(key({ userId: owner, collection, key: itemKey }), { userId: owner, collection, key: itemKey, value: clone(value), version });
  put('player_data', 'telegram', { firstName: 'Telegram', lastName: 'Name', photoUrl: 'https://example.com/telegram.jpg', telegramId: 'private-id' });
  if (existing) {
    put('player_data', 'profile_overrides', { revision: 4, displayName: 'Saved Name', avatarUrl: oldAvatar, avatarMode: 'custom', customCoverUrl: oldCover, bio: 'Saved biography', countryCode: 'UZ' });
    put('profile_media', 'avatar', { slot: 'avatar', revision: oldRevision, dataUrl: avatarJpeg, width: 256, height: 256 });
    put('profile_media', 'cover', { slot: 'cover', revision: oldRevision, dataUrl: 'previous cover image', width: 960, height: 320 });
  } else account = { userId: owner, username: 'stable-login', displayName: '' };
  const f = { calls, beforeCommit: null, failure: null, unavailable: false };
  const nk = {
    sha256Hash: value => crypto.createHash('sha256').update(value).digest('hex'),
    uuidv4: () => { calls.uuids++; return crypto.randomUUID(); },
    accountGetId: userId => { assert.equal(userId, owner); return { user: clone(account) }; },
    storageRead(requests) {
      calls.reads.push(...clone(requests));
      return requests.flatMap(row => { const value = (row.collection === 'rate_limits' ? rates : objects).get(key(row)); return value ? [clone(value)] : []; });
    },
    // Profile persistence must go through multiUpdate; independent writes are only rate counters.
    storageWrite(rows) {
      for (const row of rows) { assert.equal(row.collection, 'rate_limits'); rates.set(key(row), clone(row)); }
      return [];
    },
    storageList: () => ({ objects: [] }),
    storageDelete: rows => { for (const row of rows) { assert.equal(row.collection, 'rate_limits'); rates.delete(key(row)); } },
    multiUpdate(accounts, writes, deletes, wallets, ledger) {
      calls.atomic.push(clone({ accounts, writes, deletes, wallets, ledger }));
      f.beforeCommit?.();
      if (f.failure) throw Error(f.failure);
      // Validate every CAS before staging any mutation, as Nakama's atomic command promises.
      for (const row of writes) {
        const prior = objects.get(key(row));
        if ((row.version === '*' && prior) || (row.version && row.version !== '*' && prior?.version !== row.version)) throw Error('Storage write rejected: version conflict');
      }
      const nextObjects = clone(objects);
      let nextAccount = clone(account);
      for (const update of accounts) { assert.equal(update.userId, owner); nextAccount = { ...nextAccount, ...clone(update) }; }
      for (const row of writes) nextObjects.set(key(row), { ...clone(row), version: `committed-${calls.commits + 1}` });
      for (const row of deletes) nextObjects.delete(key(row));
      objects = nextObjects; account = nextAccount; calls.commits++;
      return {};
    },
    sqlQuery(sql, args) {
      calls.sql.push({ sql, args });
      assert.deepEqual(args, [viewer, owner]);
      assert.match(sql, /disable_time/);
      assert.match(sql, /b\.user_id=\$1::uuid AND b\.blocked_user_id=u\.id/);
      assert.match(sql, /b\.user_id=u\.id AND b\.blocked_user_id=\$1::uuid/);
      return f.unavailable ? [] : [{ id: owner }];
    },
  };
  return Object.assign(f, {
    nk, put,
    snapshot: () => ({ account: clone(account), objects: clone(objects) }),
    value: (collection, itemKey) => clone(objects.get(key({ userId: owner, collection, key: itemKey }))?.value),
    remove: (collection, itemKey) => objects.delete(key({ userId: owner, collection, key: itemKey })),
    edit: fields => JSON.parse(rpcUpdateProfile({ userId: owner }, logger, nk, JSON.stringify(fields))),
    editor: () => JSON.parse(rpcGetProfileEditor({ userId: owner }, logger, nk, '{}')),
    media: ref => JSON.parse(rpcGetProfileMedia({ userId: viewer }, logger, nk, JSON.stringify({ ref }))),
  });
}

const modern = fields => ({ expectedRevision: 4, requestId, ...fields });
const uploadedEdit = () => modern({ displayName: '  Oʻtkir\t Karimov  ', bio: '  Learning\r\nTogether\u0007  ', countryCode: 'GB', avatar: { kind: 'upload', dataUrl: avatarJpeg }, cover: { kind: 'none' } });

test('profile editor endpoints require authentication and reject malformed request envelopes before reads', () => {
  for (const rpc of [rpcGetProfileEditor, rpcGetProfileMedia, rpcUpdateProfile]) {
    const f = fixture();
    assert.throws(() => rpc({}, logger, f.nk, '{}'), /Authentication required/);
    for (const payload of ['{', '[]', 'null', 'true', '42', '"profile"']) assert.throws(() => rpc({ userId: owner }, logger, f.nk, payload), /PROFILE_INVALID_REQUEST/);
    assert.deepEqual(f.calls.reads, []);
    assert.deepEqual(f.calls.atomic, []);
  }
  const f = fixture();
  assert.throws(() => f.edit({ userId: viewer, displayName: 'Different owner' }), /PROFILE_INVALID_REQUEST/);
  assert.equal(f.calls.reads.length, 0);
});

test('modern edits validate revision, request identity, names, biography, country and image choices before persistence', () => {
  const cases = [
    [{ bio: 'Hi' }, /PROFILE_STALE/],
    [{ bio: 'Hi', requestId }, /PROFILE_STALE/],
    [{ bio: 'Hi', expectedRevision: 4 }, /PROFILE_STALE/],
    [modern({ expectedRevision: 3, bio: 'Hi' }), /PROFILE_STALE/],
    [modern({ expectedRevision: 4.5, bio: 'Hi' }), /PROFILE_STALE/],
    [modern({ expectedRevision: '4', bio: 'Hi' }), /PROFILE_STALE/],
    [modern({ requestId: 'short', bio: 'Hi' }), /PROFILE_INVALID_REQUEST/],
    [modern({ requestId: 123, bio: 'Hi' }), /PROFILE_INVALID_REQUEST/],
    ...[null, '', 'x', 'x'.repeat(51), '\u200b'].map(displayName => [modern({ displayName }), /Display name/]),
    ...[null, 12, 'x'.repeat(161), 'one\ntwo\nthree\nfour'].map(bio => [modern({ bio }), /PROFILE_BIO_INVALID/]),
    ...['uz', 'ZZ', '', 12].map(countryCode => [modern({ countryCode }), /PROFILE_COUNTRY_INVALID/]),
    [modern({ avatar: { kind: 'preset', id: 'missing' } }), /PROFILE_IMAGE_INVALID/],
    [modern({ cover: { kind: 'preset', id: 'owl' } }), /PROFILE_IMAGE_INVALID/],
    [modern({ avatar: null }), /PROFILE_IMAGE_INVALID/],
    [modern({ avatar: { kind: 'none', id: 'owl' } }), /PROFILE_IMAGE_INVALID/],
    [modern({ avatar: { kind: 'telegram', extra: true } }), /PROFILE_IMAGE_INVALID/],
    [modern({ avatar: { kind: 'none' }, avatarUrl: '' }), /PROFILE_INVALID_REQUEST/],
    [modern({ avatar: { kind: 'upload', dataUrl: 'not an image' } }), /PROFILE_IMAGE_INVALID/],
    [{ avatarUrl: 'http://example.com/avatar.jpg' }, /PROFILE_AVATAR_INVALID/],
    [{ avatarUrl: {} }, /PROFILE_AVATAR_INVALID/],
  ];
  for (const [fields, error] of cases) {
    const f = fixture(), before = f.snapshot();
    assert.throws(() => f.edit(fields), error);
    assert.equal(f.calls.atomic.length, 0);
    assert.deepEqual(f.snapshot(), before);
  }
});

test('a first editor read returns canonical Telegram defaults without creating profile state', () => {
  const f = fixture({ existing: false }), before = f.snapshot();
  const result = f.editor();
  assert.equal(result.revision, 0);
  assert.equal(result.displayName, 'Telegram Name');
  assert.equal(result.avatarUrl, 'https://example.com/telegram.jpg');
  assert.equal(result.avatarMode, 'telegram');
  assert.equal(result.bio, ''); assert.equal(result.countryCode, null); assert.equal(result.customCoverUrl, '');
  assert.deepEqual(result.presets, ['owl', 'fox', 'planet', 'mountain']);
  assert.doesNotMatch(JSON.stringify(result), /private-id|lastRequest/);
  assert.deepEqual(f.snapshot(), before);
});

test('an override storage failure fails the editor load instead of returning editable default identity', () => {
  const f = fixture(), read = f.nk.storageRead, before = f.snapshot();
  f.nk.storageRead = requests => {
    if (requests.some(row => row.collection === 'player_data' && row.key === 'profile_overrides')) throw Error('profile storage unavailable');
    return read(requests);
  };
  assert.throws(() => f.editor(), /profile storage unavailable/);
  assert.deepEqual(f.snapshot(), before);
  assert.equal(f.calls.atomic.length, 0);
});

test('legacy name-only overrides retain Telegram avatar mode while an explicit empty avatar stays removed', () => {
  const f = fixture();
  f.put('player_data', 'profile_overrides', { displayName: 'Legacy Name', revision: 1 });
  assert.equal(f.editor().avatarMode, 'telegram');
  f.put('player_data', 'profile_overrides', { displayName: 'Legacy Name', revision: 2, avatarUrl: '' });
  assert.equal(f.editor().avatarMode, 'none');
  assert.equal(f.editor().avatarUrl, '');
});

test('one atomic command saves normalized account fields, revisioned private media, override CAS and cover removal', () => {
  const f = fixture(), result = f.edit(uploadedEdit());
  assert.equal(result.success, true); assert.equal(result.revision, 5);
  assert.equal(result.displayName, 'Oʻtkir Karimov');
  assert.equal(result.bio, 'Learning\nTogether'); assert.equal(result.countryCode, 'GB');
  assert.equal(result.avatarMode, 'custom'); assert.equal(result.customCoverUrl, '');
  const ref = parseProfileMediaRef(result.avatarUrl);
  assert.equal(ref.userId, owner); assert.equal(ref.slot, 'avatar'); assert.notEqual(ref.revision, oldRevision);
  assert.equal(f.calls.atomic.length, 1); assert.equal(f.calls.commits, 1);
  const command = f.calls.atomic[0];
  assert.deepEqual(command.accounts, [{ userId: owner, displayName: 'Oʻtkir Karimov', avatarUrl: result.avatarUrl }]);
  assert.deepEqual(command.wallets, []); assert.equal(command.ledger, false);
  const overrides = command.writes.find(row => row.key === 'profile_overrides');
  assert.equal(overrides.version, 'v4'); assert.equal(overrides.permissionRead, 1); assert.equal(overrides.permissionWrite, 0);
  const media = command.writes.find(row => row.collection === 'profile_media');
  assert.equal(media.permissionRead, 0); assert.equal(media.permissionWrite, 0);
  assert.equal(media.value.dataUrl, avatarJpeg); assert.equal(media.value.revision, ref.revision);
  assert.deepEqual(command.deletes, [{ collection: 'profile_media', key: 'cover', userId: owner }]);
  assert.equal(f.value('profile_media', 'cover'), undefined);
  assert.equal(f.snapshot().account.username, 'stable-login');
  assert.equal(f.editor().avatarUrl, result.avatarUrl);
});

test('the first profile save uses create-only CAS and later partial edits retain the saved custom identity', () => {
  const f = fixture({ existing: false });
  const result = f.edit({ expectedRevision: 0, requestId, avatar: { kind: 'preset', id: 'owl' }, displayName: 'First Name' });
  assert.equal(f.calls.atomic[0].writes[0].version, '*');
  assert.equal(result.revision, 1); assert.equal(result.avatarUrl, '/art/avatars/owl.svg');
  const updated = f.edit({ expectedRevision: 1, requestId: 'profile-editor-request-0002', bio: 'New biography' });
  assert.equal(updated.revision, 2); assert.equal(updated.displayName, 'First Name'); assert.equal(updated.avatarUrl, result.avatarUrl);
  assert.equal(resolveAvatarUrl({ avatarUrl: 'https://example.com/stale.jpg' }, { photoUrl: 'https://example.com/new-telegram.jpg' }, readProfileOverrides(f.nk, owner, logger)), result.avatarUrl);
});

test('concurrent profile CAS rejection leaves account and both media slots unchanged', () => {
  const f = fixture(), before = f.snapshot();
  const winner = { ...f.value('player_data', 'profile_overrides'), revision: 5, bio: 'Saved by another editor' };
  f.beforeCommit = () => f.put('player_data', 'profile_overrides', winner, 'concurrent-version');
  assert.throws(() => f.edit(uploadedEdit()), /PROFILE_STALE/);
  assert.equal(f.calls.atomic.length, 1); assert.equal(f.calls.commits, 0);
  assert.deepEqual(f.snapshot().account, before.account);
  assert.deepEqual(f.value('profile_media', 'avatar'), before.objects.get(`${owner}:profile_media:avatar`).value);
  assert.deepEqual(f.value('profile_media', 'cover'), before.objects.get(`${owner}:profile_media:cover`).value);
  assert.deepEqual(f.value('player_data', 'profile_overrides'), winner);
});

test('a failed atomic save exposes a retryable error without partial account, override or media effects', () => {
  const f = fixture(), before = f.snapshot();
  f.failure = 'database unavailable';
  assert.throws(() => f.edit(uploadedEdit()), /PROFILE_SAVE_FAILED/);
  assert.equal(f.calls.commits, 0); assert.deepEqual(f.snapshot(), before);
  f.failure = null;
  assert.equal(f.edit(uploadedEdit()).revision, 5);
  assert.equal(f.calls.commits, 1);
});

test('an exact request replay returns the original revision and media while changed request reuse is rejected', () => {
  const f = fixture(), fields = uploadedEdit(), first = f.edit(fields), saved = f.snapshot();
  assert.deepEqual(f.edit(fields), first);
  assert.equal(f.calls.atomic.length, 1); assert.equal(f.calls.uuids, 1);
  assert.throws(() => f.edit({ ...fields, displayName: 'Changed after retry' }), /PROFILE_REQUEST_REUSED/);
  assert.deepEqual(f.snapshot(), saved); assert.equal(f.calls.atomic.length, 1);
});

test('explicit avatar and cover removal survives editor reload and Telegram canonical identity fallbacks', () => {
  const f = fixture();
  const result = f.edit(modern({ avatar: { kind: 'none' }, cover: { kind: 'none' }, bio: '', countryCode: null }));
  assert.equal(result.avatarUrl, ''); assert.equal(result.avatarMode, 'none'); assert.equal(result.customCoverUrl, '');
  assert.equal(result.bio, ''); assert.equal(result.countryCode, null);
  assert.equal(f.snapshot().account.avatarUrl, '');
  assert.equal(f.value('profile_media', 'avatar'), undefined); assert.equal(f.value('profile_media', 'cover'), undefined);
  const canonical = readProfileOverrides(f.nk, owner, logger);
  assert.equal(canonical.avatarUrl, '');
  assert.equal(resolveAvatarUrl({ avatarUrl: 'https://example.com/stale-account.jpg' }, { photoUrl: 'https://example.com/new-telegram.jpg' }, canonical), '');
  assert.equal(f.editor().avatarUrl, '');
  assert.throws(() => f.media(oldAvatar), /PROFILE_MEDIA_UNAVAILABLE/);
  assert.throws(() => f.media(oldCover), /PROFILE_MEDIA_UNAVAILABLE/);
});

test('legacy HTTPS avatar edits and explicit removal remain canonical and invalidate uploaded media', () => {
  const f = fixture();
  const saved = f.edit({ avatarUrl: '  https://example.com/updated.jpg  ' });
  assert.equal(saved.avatarUrl, 'https://example.com/updated.jpg'); assert.equal(saved.avatarMode, 'custom');
  assert.equal(f.value('profile_media', 'avatar'), undefined);
  assert.equal(f.edit({ avatarUrl: '' }).avatarMode, 'none');
  assert.equal(resolveAvatarUrl({ avatarUrl: oldAvatar }, { photo_url: 'https://example.com/new.jpg' }, readProfileOverrides(f.nk, owner, logger)), '');
});

test('returning to Telegram removes the custom override and follows refreshed Telegram photos', () => {
  const f = fixture(), result = f.edit(modern({ avatar: { kind: 'telegram' } }));
  assert.equal(result.avatarUrl, 'https://example.com/telegram.jpg'); assert.equal(result.avatarMode, 'telegram');
  assert.equal(Object.hasOwn(f.value('player_data', 'profile_overrides'), 'avatarUrl'), false);
  assert.equal(f.value('profile_media', 'avatar'), undefined);
  assert.equal(resolveAvatarUrl({ avatarUrl: oldAvatar }, { photo_url: 'https://example.com/refreshed.jpg' }, readProfileOverrides(f.nk, owner, logger)), 'https://example.com/refreshed.jpg');
});

test('media reads return only the current revision and make the previous image unavailable after replacement', () => {
  const f = fixture();
  assert.deepEqual(f.media(oldAvatar), { ref: oldAvatar, dataUrl: avatarJpeg, width: 256, height: 256 });
  const updated = f.edit(uploadedEdit());
  assert.throws(() => f.media(oldAvatar), /PROFILE_MEDIA_UNAVAILABLE/);
  assert.deepEqual(f.media(updated.avatarUrl), { ref: updated.avatarUrl, dataUrl: avatarJpeg, width: 256, height: 256 });
  f.put('profile_media', 'avatar', { ...f.value('profile_media', 'avatar'), slot: 'cover' });
  assert.throws(() => f.media(updated.avatarUrl), /PROFILE_MEDIA_UNAVAILABLE/);
});

test('unavailable accounts or a block in either direction deny media before the private image is read', () => {
  for (const reason of ['viewer blocked owner', 'owner blocked viewer', 'disabled account', 'deleted account']) {
    const f = fixture(); f.unavailable = true;
    assert.throws(() => f.media(oldAvatar), /PROFILE_MEDIA_UNAVAILABLE/, reason);
    assert.equal(f.calls.sql.length, 1);
    assert.equal(f.calls.reads.some(row => row.collection === 'profile_media'), false);
  }
  const f = fixture();
  f.nk.sqlQuery = () => { throw Error('visibility lookup unavailable'); };
  assert.throws(() => f.media(oldAvatar), /visibility lookup unavailable/);
  assert.equal(f.calls.reads.some(row => row.collection === 'profile_media'), false);
});

test('media references and public fields exclude malformed references and internal save metadata', () => {
  assert.deepEqual(parseProfileMediaRef(oldAvatar), { userId: owner, slot: 'avatar', revision: oldRevision });
  for (const ref of [null, {}, '', '/avatar.jpg', `profile-media:${owner}:other:${oldRevision}`, `profile-media:${owner}:avatar:missing`, oldAvatar + ':extra']) {
    assert.equal(parseProfileMediaRef(ref), null);
    const f = fixture();
    assert.throws(() => f.media(ref), /PROFILE_MEDIA_UNAVAILABLE/);
    assert.equal(f.calls.sql.length, 0); assert.equal(f.calls.reads.length, 0);
  }
  assert.deepEqual(profilePublicFields({ bio: 'Learning', countryCode: 'UZ', customCoverUrl: oldCover, revision: 4, lastRequestId: requestId, lastRequestHash: 'private-hash' }), { bio: 'Learning', countryCode: 'UZ', customCoverUrl: oldCover, profileRevision: 4 });
  assert.deepEqual(profilePublicFields(null), { bio: '', countryCode: null, customCoverUrl: '', profileRevision: 0 });
});

test('image policy accepts the real avatar fixture and rejects malformed, oversized or wrong-slot input', () => {
  assert.deepEqual(validateProfileJpeg(avatarJpeg, 'avatar'), { dataUrl: avatarJpeg, width: 256, height: 256, bytes: Buffer.from(avatarJpeg.split(',')[1], 'base64').length });
  for (const value of [null, {}, '', 'data:image/png;base64,AAAA', 'data:image/jpeg;base64,not base64', 'data:image/jpeg;base64,AA=', 'data:image/jpeg;base64,AAAA', avatarJpeg.slice(0, -8), `data:image/jpeg;base64,${Buffer.alloc(PROFILE_AVATAR_BYTES + 1).toString('base64')}`]) {
    assert.throws(() => validateProfileJpeg(value, 'avatar'), /PROFILE_IMAGE_INVALID/);
  }
  assert.throws(() => validateProfileJpeg(avatarJpeg, 'cover'), /PROFILE_IMAGE_DIMENSIONS/);
});

test('portrait cover uploads and legacy banners survive atomic save, editor reload and media reads', () => {
  for (const [width, height] of [[720, 1080], [600, 900], [480, 720], [960, 320]]) {
    const dataUrl = 'data:image/jpeg;base64,' + fs.readFileSync(path.join(__dirname, `fixtures/cover-${width}x${height}.jpg`)).toString('base64');
    const f = fixture(), saved = f.edit(modern({ cover: { kind: 'upload', dataUrl } }));
    assert.equal(f.calls.commits, 1);
    assert.equal(f.editor().customCoverUrl, saved.customCoverUrl);
    assert.deepEqual(f.media(saved.customCoverUrl), { ref: saved.customCoverUrl, dataUrl, width, height });
    assert.equal(f.value('profile_media', 'avatar').dataUrl, avatarJpeg, 'saving a cover preserves the avatar');
    assert.throws(() => f.media(oldCover), /PROFILE_MEDIA_UNAVAILABLE/);
  }
});

test('portrait cover support still rejects unapproved dimensions, oversize data and metadata', () => {
  const bytes = fs.readFileSync(path.join(__dirname, 'fixtures/cover-720x1080.jpg'));
  const sof = bytes.indexOf(Buffer.from([255, 192]));
  assert.ok(sof > 0);
  for (const [width, height] of [[721, 1080], [720, 1081], [1080, 720], [1440, 2160]]) {
    const invalid = Buffer.from(bytes); invalid.writeUInt16BE(height, sof + 5); invalid.writeUInt16BE(width, sof + 7);
    assert.throws(() => validateProfileJpeg('data:image/jpeg;base64,' + invalid.toString('base64'), 'cover'), /PROFILE_IMAGE_DIMENSIONS/);
  }
  const oversized = Buffer.concat([bytes, Buffer.alloc(98305)]);
  assert.throws(() => validateProfileJpeg('data:image/jpeg;base64,' + oversized.toString('base64'), 'cover'), /PROFILE_IMAGE_INVALID/);
  const metadata = Buffer.concat([bytes.subarray(0, 2), Buffer.from([255, 225, 0, 4, 0, 0]), bytes.subarray(2)]);
  assert.throws(() => validateProfileJpeg('data:image/jpeg;base64,' + metadata.toString('base64'), 'cover'), /PROFILE_IMAGE_METADATA/);
  assert.throws(() => validateProfileJpeg('data:image/jpeg;base64,' + bytes.toString('base64'), 'avatar'), /PROFILE_IMAGE_DIMENSIONS/);
});
