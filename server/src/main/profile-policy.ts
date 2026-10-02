export const PROFILE_AVATAR_BYTES = 32768;
export const PROFILE_COVER_BYTES = 98304;
export const PROFILE_PRESETS = ['owl', 'fox', 'planet', 'mountain'];
export const PROFILE_COUNTRIES = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');

export interface ProfileOverrides {
  displayName?: string;
  avatarUrl?: string;
  avatarMode?: 'telegram' | 'custom' | 'preset' | 'none';
  bio?: string;
  countryCode?: string | null;
  customCoverUrl?: string;
  revision?: number;
  lastRequestId?: string;
  lastRequestHash?: string;
}

export function profilePublicFields(overrides: ProfileOverrides | null | undefined) {
  return { bio: typeof overrides?.bio === 'string' ? overrides.bio : '', countryCode: typeof overrides?.countryCode === 'string' ? overrides.countryCode : null, customCoverUrl: typeof overrides?.customCoverUrl === 'string' ? overrides.customCoverUrl : '', profileRevision: typeof overrides?.revision === 'number' ? overrides.revision : 0 };
}

export function parseProfileMediaRef(value: unknown): { userId: string; slot: 'avatar' | 'cover'; revision: string } | null {
  if (typeof value !== 'string') return null;
  var match = /^profile-media:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(avatar|cover):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(value);
  return match ? { userId: match[1], slot: match[2] as 'avatar' | 'cover', revision: match[3] } : null;
}

/** Canonical JPEG only. Image dimensions, scan structure and metadata are bounded before storage. */
export function validateProfileJpeg(value: unknown, slot: 'avatar' | 'cover') {
  var maxBytes = slot === 'avatar' ? PROFILE_AVATAR_BYTES : PROFILE_COVER_BYTES;
  return validateBoundedJpeg(value, maxBytes, function(width, height) {
    return slot === 'avatar' ? width === 256 && height === 256
      : (width === 960 && height === 320) // Existing banner uploads remain valid.
        || ((width === 720 || width === 600 || width === 480) && height === width * 1.5);
  });
}

/** Shared strict JPEG parser; community photos use bounded, variable dimensions. */
export function validateCommunityJpeg(value: unknown) {
  try {
    return validateBoundedJpeg(value, 196608, function(width, height) {
      return width >= 32 && height >= 32 && width <= 1280 && height <= 1280;
    });
  } catch (_) { throw new Error('COMMUNITY_IMAGE_INVALID'); }
}

export function validateQuestionJpeg(value: unknown) {
  try {
    return validateBoundedJpeg(value, 98304, function(width, height) {
      return width >= 32 && height >= 32 && width <= 1280 && height <= 1280;
    });
  } catch (_) { throw new Error('Use a valid JPEG question image, up to 96 KB and 1280 pixels.'); }
}

function validateBoundedJpeg(value: unknown, maxBytes: number, dimensions: (width: number, height: number) => boolean) {
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes / 3) * 4 + 23 || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('PROFILE_IMAGE_INVALID');
  var encoded = value.slice(23);
  if (encoded.length % 4 !== 0) throw new Error('PROFILE_IMAGE_INVALID');
  var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var bytes: number[] = [];
  for (var i = 0; i < encoded.length; i += 4) {
    var a = alphabet.indexOf(encoded.charAt(i)), b = alphabet.indexOf(encoded.charAt(i + 1));
    var c = alphabet.indexOf(encoded.charAt(i + 2)), d = alphabet.indexOf(encoded.charAt(i + 3));
    if (a < 0 || b < 0 || (c < 0 && encoded.charAt(i + 2) !== '=') || (d < 0 && encoded.charAt(i + 3) !== '=') || (c < 0 && d >= 0)) throw new Error('PROFILE_IMAGE_INVALID');
    bytes.push((a << 2) | (b >> 4));
    if (c >= 0) bytes.push(((b & 15) << 4) | (c >> 2));
    if (d >= 0) bytes.push(((c & 3) << 6) | d);
  }
  if (bytes.length < 128 || bytes.length > maxBytes || bytes[0] !== 255 || bytes[1] !== 216 || bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) throw new Error('PROFILE_IMAGE_INVALID');
  var position = 2, width = 0, height = 0, scans = 0, quantization = false, huffman = false;
  while (position < bytes.length - 2) {
    if (bytes[position++] !== 255) throw new Error('PROFILE_IMAGE_INVALID');
    while (bytes[position] === 255) position++;
    var marker = bytes[position++];
    if (marker === 217) throw new Error('PROFILE_IMAGE_INVALID');
    if (marker === 216 || marker === 0 || marker === 254 || (marker >= 225 && marker <= 239)) throw new Error('PROFILE_IMAGE_METADATA');
    var length = (bytes[position] << 8) | bytes[position + 1];
    if (length < 2 || position + length > bytes.length - 2) throw new Error('PROFILE_IMAGE_INVALID');
    if (marker === 192 || marker === 194) {
      if (width || length < 11 || bytes[position + 2] !== 8 || bytes[position + 7] !== 3) throw new Error('PROFILE_IMAGE_INVALID');
      height = (bytes[position + 3] << 8) | bytes[position + 4]; width = (bytes[position + 5] << 8) | bytes[position + 6];
      if (!dimensions(width, height)) throw new Error('PROFILE_IMAGE_DIMENSIONS');
    } else if (marker >= 193 && marker <= 207 && marker !== 196) throw new Error('PROFILE_IMAGE_INVALID');
    if (marker === 219) quantization = true;
    if (marker === 196) huffman = true;
    position += length;
    if (marker === 218) {
      if (!width || !quantization || !huffman || ++scans > 16) throw new Error('PROFILE_IMAGE_INVALID');
      var scanStart = position;
      while (position < bytes.length - 2) {
        if (bytes[position] !== 255) { position++; continue; }
        var next = bytes[position + 1];
        if (next === 0 || (next >= 208 && next <= 215)) { position += 2; continue; }
        break;
      }
      if (position === scanStart) throw new Error('PROFILE_IMAGE_INVALID');
    }
  }
  if (!width || !scans || position !== bytes.length - 2) throw new Error('PROFILE_IMAGE_INVALID');
  return { dataUrl: value, width: width, height: height, bytes: bytes.length };
}
