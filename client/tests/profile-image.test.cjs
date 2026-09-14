const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const source = fs.readFileSync(require.resolve('../src/components/profile/imageProcessing.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const exportsObject = {};
vm.runInNewContext(compiled, { exports: exportsObject, atob, btoa });
const { canonicalizeCanvasJpeg } = exportsObject;
const dataUrl = bytes => 'data:image/jpeg;base64,' + Buffer.from(bytes).toString('base64');
const segment = (marker, data) => [255, marker, 0, data.length + 2, ...data];

test('canvas JPEG normalization removes ICC, EXIF and comments while preserving image tables and entropy', () => {
  const header = [255, 216, ...segment(224, [74, 70, 73, 70, 0])];
  const tables = segment(219, [1, 2, 3, 4]);
  const pixels = [...segment(218, [1, 2, 3]), 23, 255, 0, 224, 36, 255, 217];
  const metadata = [...segment(225, [69, 120, 105, 102]), ...segment(226, [73, 67, 67]), ...segment(254, [116, 101, 120, 116])];
  assert.equal(canonicalizeCanvasJpeg(dataUrl([...header, ...metadata, ...tables, ...pixels])), dataUrl([...header, ...tables, ...pixels]));
});

test('already canonical canvas JPEG is unchanged after repeated normalization', () => {
  const image = dataUrl([255, 216, ...segment(219, [1, 2, 3, 4]), ...segment(218, [1, 2, 3]), 8, 9, 10, 255, 217]);
  assert.equal(canonicalizeCanvasJpeg(canonicalizeCanvasJpeg(image)), image);
});

test('unsupported image output and truncated JPEG headers do not reach profile upload', () => {
  for (const input of ['data:image/png;base64,AAAA', dataUrl([255, 216, 255, 226, 1, 0, 1, 2]), dataUrl([255, 216, ...segment(224, [1, 2])])]) {
    assert.throws(() => canonicalizeCanvasJpeg(input), /imageType/);
  }
});
