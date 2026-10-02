const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5301';
async function setup(t, width = 390, height = 844, blockFonts = false) {
 const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) }); t.after(() => browser.close());
 const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
 if (blockFonts) await page.route('**/fonts/**', route => route.abort());
 const errors = []; page.on('pageerror', e => errors.push(e.message)); t.after(() => assert.deepEqual(errors, []));
 await page.clock.install(); await page.goto(base + '/tests/match-sequence-harness.html?read');
 await page.waitForFunction(() => window.matchSequenceFixture); await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
 return page;
}
test('image is visible during reading, choices remain gated and fit a 320px phone', async t => {
 const page = await setup(t, 320, 568);
 await page.evaluate(() => window.matchSequenceFixture.image());
 await expect(page.locator('.question-image img')).toBeVisible();
 await expect(page.locator('.duel-answer')).toHaveCount(0);
 await page.clock.runFor(1900); await expect(page.locator('.duel-answer')).toHaveCount(0);
 await page.clock.runFor(100); await page.evaluate(() => window.matchSequenceFixture.release());
 await expect(page.locator('.duel-answer')).toHaveCount(4);
 const bounds = await page.evaluate(() => {
  const image = document.querySelector('.question-image').getBoundingClientRect();
  const answers = [...document.querySelectorAll('.duel-answer')].map(el => { const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,bottom:r.bottom}; });
  return { overflow: document.documentElement.scrollWidth > innerWidth, image: { height: image.height, bottom: image.bottom }, answers, height: innerHeight };
 });
 assert.equal(bounds.overflow, false); assert.ok(bounds.image.height >= 80);
 assert.equal(bounds.answers[0].y, bounds.answers[1].y, 'two answers per row');
 assert.ok(bounds.answers.every(a => a.height >= 44 && a.bottom <= bounds.height && a.y >= bounds.image.bottom));
 assert.equal(await page.evaluate(() => window.matchSequenceFixture.imageRequests), 1, 'release reuses the image');
});
test('image expansion closes by image tap, close button or Escape and restores focus; failures can retry', async t => {
 const page = await setup(t);
 await page.evaluate(() => window.matchSequenceFixture.image('retry'));
 await expect(page.getByText('Image could not load')).toBeVisible();
 await page.getByRole('button', {name:'Try again',exact:true}).click();
 const open = page.getByRole('button', {name:'Enlarge question image'});
 await expect(open.locator('img')).toBeVisible();
 await expect(open.locator('.question-image__expand')).toHaveCount(0);
 await open.locator('img').click();
 await expect(page.locator('dialog.question-image-dialog')).toBeVisible();
 const expandedImage = page.locator('.question-image-dialog__image img');
 await expect(expandedImage).toBeVisible();
 assert.equal(await expandedImage.evaluate(img => getComputedStyle(img).objectFit), 'contain');
 assert.ok((await expandedImage.boundingBox()).height > (await open.locator('img').boundingBox()).height, 'tap enlarges the image');
 await expandedImage.click();
 await expect(page.locator('dialog.question-image-dialog')).toHaveCount(0); await expect(open).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.locator('dialog.question-image-dialog')).toBeVisible();
 await page.locator('.question-image-dialog__close').click();
 await expect(page.locator('dialog.question-image-dialog')).toHaveCount(0); await expect(open).toBeFocused();
 await page.keyboard.press('Enter');
 await expect(page.locator('dialog.question-image-dialog')).toBeVisible();
 await page.keyboard.press('Escape'); await expect(page.locator('dialog.question-image-dialog')).toHaveCount(0); await expect(open).toBeFocused();
 assert.equal(await page.evaluate(() => window.matchSequenceFixture.imageRequests), 2);
});
test('portrait and landscape images remain uncropped; subsequent text questions clear the image', async t => {
 const page = await setup(t, 390, 700);
 for (const size of [[400,1000],[1200,400]]) {
  await page.evaluate(([w,h]) => window.matchSequenceFixture.image('ok',w,h), size);
  await expect(page.locator('.question-image img')).toBeVisible();
  assert.equal(await page.locator('.question-image img').evaluate(img => getComputedStyle(img).objectFit), 'contain');
 }
 await page.evaluate(() => window.matchSequenceFixture.read(false, 9));
 await expect(page.locator('.question-image')).toHaveCount(0);
 await expect(page.locator('.duel-question--image')).toHaveCount(0);
});

const geometry = page => page.evaluate(() => {
 const box = node => { const r = node.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }; };
 return {
  image: box(document.querySelector('.question-image')),
  rails: [...document.querySelectorAll('.duel-score-rail')].map(box),
  answers: [...document.querySelectorAll('.duel-answer')].map(box),
  feedback: box(document.querySelector('.match-answer-feedback')),
  overflow: document.documentElement.scrollWidth > innerWidth,
  clippedLabels: [...document.querySelectorAll('.duel-answer__body')].filter(node => {
   const label = node.getBoundingClientRect(), button = node.closest('button').getBoundingClientRect();
   return label.top < button.top || label.bottom > button.bottom || node.scrollWidth > node.clientWidth + 1;
  }).length,
 };
});

test('image and choices share full-height score rails and stable targets across phone sizes', async t => {
 for (const [width, height] of [[320,568], [390,844], [528,827], [667,375], [568,320]]) {
  const page = await setup(t, width, height);
  await page.evaluate(() => window.matchSequenceFixture.image());
  await expect(page.locator('.question-image img')).toBeVisible();
  const readingImage = await page.locator('.question-image').boundingBox();
  await page.clock.runFor(2100);
  await page.evaluate(() => {
   const fixture = window.matchSequenceFixture;
   fixture.release();
   fixture.game.setState(state => ({ currentQuestion: { ...state.currentQuestion, question: { ...state.currentQuestion.question, options: ['Janubiy Koreya', 'Yaponiya', 'Shimoliy Koreya', 'Xitoy'] } } }));
  });
  await expect(page.locator('.duel-answer')).toHaveCount(4);
  const before = await geometry(page);
  assert.equal(before.overflow, false);
  assert.equal(before.clippedLabels, 0, `${width}x${height}: labels fit`);
  assert.equal(before.rails.length, 2);
  assert.ok(before.answers.every(a => a.height >= 44 && a.bottom <= height), 'visible tap targets');
  assert.ok(before.rails.every(r => r.width >= (width > height ? 14 : 20)), 'readable score rails');
  assert.ok(before.rails.every(r => Math.abs(r.y - before.image.y) < 1), 'rails start at the picture');
  assert.ok(before.rails.every(r => Math.abs(r.bottom - Math.max(...before.answers.map(a => a.bottom))) < 1), 'rails end at the choices');
  assert.ok(before.rails[0].right <= before.image.x && before.rails[1].x >= Math.max(...before.answers.map(a => a.right)), 'rails flank the content');
  assert.ok(Math.abs(readingImage.y - before.image.y) < 1 && Math.abs(readingImage.height - before.image.height) < 1, 'picture stays put when choices appear');
  if (width < height) {
   assert.ok(before.answers.every(a => a.y >= before.image.bottom), 'choices below the image');
   assert.ok(before.image.height <= height * .34, 'picture leaves room for choices');
   const answerCenter = (Math.min(...before.answers.map(a => a.x)) + Math.max(...before.answers.map(a => a.right))) / 2;
   assert.ok(Math.abs(before.image.x + before.image.width / 2 - answerCenter) < 1, 'picture is centered above the choices');
  } else {
   assert.ok(before.answers.every(a => a.x >= before.image.right), 'landscape choices beside the image');
  }
  await page.locator('.duel-answer').first().click();
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  const after = await geometry(page);
  assert.deepEqual(after.answers, before.answers, 'reveal preserves targets');
  assert.deepEqual(after.image, before.image, 'reveal preserves image size');
  assert.ok(after.feedback.y >= Math.max(...after.answers.map(a => a.bottom)) && after.feedback.bottom <= height, 'result feedback stays on screen');
  await page.close();
 }
});

test('native image proportions remove letterboxing for maps, square, portrait and wide flags', async t => {
 for (const [width, height] of [[320,568], [390,844], [528,827], [667,375], [568,320]]) {
  const page = await setup(t, width, height);
  for (const [imageWidth, imageHeight] of [[1280,854], [1280,1280], [640,1280], [1280,640]]) {
   await page.evaluate(([w,h]) => window.matchSequenceFixture.image('ok',w,h), [imageWidth,imageHeight]);
   await expect(page.locator('.question-image img')).toBeVisible();
   const reading = await page.locator('.question-image').boundingBox();
   await page.clock.runFor(2100);
   await page.evaluate(() => window.matchSequenceFixture.release());
   await expect(page.locator('.duel-answer')).toHaveCount(4);
   const bounds = await geometry(page);
   const rendered = await page.locator('.question-image').evaluate(figure => {
    const image = figure.querySelector('img'), box = image.getBoundingClientRect();
    return { width: box.width, height: box.height, ratio: image.naturalWidth / image.naturalHeight,
     fit: getComputedStyle(image).objectFit, background: getComputedStyle(figure).backgroundColor,
     supportsContainerWidth: CSS.supports('width', '1cqi') && CSS.supports('container-type', 'inline-size') };
   });
   const context = `${width}x${height}, image ${imageWidth}x${imageHeight}`;
   assert.equal(rendered.supportsContainerWidth, true);
   assert.equal(rendered.fit, 'contain');
   assert.equal(rendered.background, 'rgba(0, 0, 0, 0)', context + ': no artificial image background');
   assert.ok(Math.abs(rendered.width / rendered.height - rendered.ratio) < .002, context + ': image fills its native-ratio frame');
   assert.ok(Math.abs(bounds.image.width / bounds.image.height - imageWidth / imageHeight) < .002, context + ': frame preserves native ratio');
   assert.ok(bounds.image.height >= 44 && bounds.image.right <= width && bounds.image.bottom <= height, context + ': image stays visible');
   assert.ok(bounds.answers.every(a => a.height >= 44 && a.bottom <= height), context + ': choices fit');
   assert.equal(bounds.overflow, false, context);
   assert.deepEqual({ x: bounds.image.x, y: bounds.image.y, width: bounds.image.width, height: bounds.image.height }, reading, context + ': reading reserves final image size');
   await page.locator('.duel-answer').first().click();
   await page.evaluate(() => window.matchSequenceFixture.reveal());
   const reveal = await geometry(page);
   assert.deepEqual(reveal.image, bounds.image, context + ': reveal preserves image frame');
   assert.deepEqual(reveal.answers, bounds.answers, context + ': reveal preserves targets');
   assert.ok(reveal.feedback.bottom <= height, context + ': feedback fits');
  }
  await page.close();
 }
});

test('loading and retry reserve native image space on a small phone and landscape screen', async t => {
 for (const [width, height] of [[320,568], [568,320]]) {
  const page = await setup(t, width, height);
  for (const [imageWidth, imageHeight] of [[1280,640], [640,1280]]) {
   await page.evaluate(([w,h]) => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
     const ready = decode.call(this);
     return new Promise((resolve, reject) => {
      window.finishQuestionImageDecode = () => { HTMLImageElement.prototype.decode = decode; ready.then(resolve, reject); };
     });
    };
    window.matchSequenceFixture.image('ok',w,h);
   }, [imageWidth,imageHeight]);
   await expect(page.getByText('Loading image…', {exact:true})).toBeVisible();
   const loading = await page.locator('.question-image').boundingBox();
   await page.evaluate(() => window.finishQuestionImageDecode());
   await expect(page.locator('.question-image img')).toBeVisible();
   assert.deepEqual(await page.locator('.question-image').boundingBox(), loading, 'decoding preserves the reserved frame');
   await page.evaluate(([w,h]) => window.matchSequenceFixture.image('retry',w,h), [imageWidth,imageHeight]);
   await expect(page.getByText('Image could not load')).toBeVisible();
   const failed = await page.locator('.question-image').boundingBox();
   await page.getByRole('button', {name:'Try again',exact:true}).click();
   await expect(page.locator('.question-image img')).toBeVisible();
   assert.deepEqual(await page.locator('.question-image').boundingBox(), failed, 'retry preserves the reserved frame');
  }
  await page.close();
 }
});

test('long image prompts, country names, boolean choices and hidden opponent rails remain usable', async t => {
 const page = await setup(t, 320, 568);
 await page.evaluate(() => window.matchSequenceFixture.image());
 await page.clock.runFor(2100);
 await page.evaluate(() => {
  const fixture = window.matchSequenceFixture;
  fixture.release();
  fixture.game.setState(state => ({ currentQuestion: { ...state.currentQuestion, question: {
   ...state.currentQuestion.question,
   text: 'Xaritada ajratib ko‘rsatilgan davlatni toping. Uning qirg‘oqlarini qaysi okean suvlari yuvadi?',
   options: ['Kongo Demokratik Respublikasi', 'Markaziy Afrika Respublikasi', 'Sent Vinsent va Grenadinlar', 'Antigua va Barbuda'],
  } } }));
 });
 await expect(page.locator('.duel-answer')).toHaveCount(4);
 const bounds = await geometry(page);
 assert.equal(bounds.clippedLabels, 0);
 assert.ok(bounds.image.height >= 80 && bounds.answers.every(a => a.bottom <= 568));
 await page.evaluate(() => window.matchSequenceFixture.settings({ showOpponentProgress: false }));
 await expect(page.locator('.duel-score-rail')).toHaveCount(1);
 assert.deepEqual((await geometry(page)).answers, bounds.answers, 'hiding opponent progress keeps the answer grid in place');
 await page.evaluate(() => window.matchSequenceFixture.game.setState(state => ({ currentQuestion: { ...state.currentQuestion, question: { ...state.currentQuestion.question, options: ['True','False'] } } })));
 await expect(page.locator('.duel-answer')).toHaveCount(2);
 assert.ok((await geometry(page)).answers.every(a => a.height >= 44 && a.bottom <= 568));
});

test('fallback fonts keep long country labels fully visible on a narrow phone through reveal', async t => {
 const page = await setup(t, 320, 568, true);
 await page.evaluate(() => window.matchSequenceFixture.image());
 await page.clock.runFor(2100);
 await page.evaluate(() => {
  const fixture = window.matchSequenceFixture;
  fixture.release();
  fixture.game.setState(state => ({ currentQuestion: { ...state.currentQuestion, question: {
   ...state.currentQuestion.question,
   text: 'Xaritada ajratib ko‘rsatilgan davlatni toping. Uning qirg‘oqlarini qaysi okean suvlari yuvadi?',
   options: ['Kongo Demokratik Respublikasi', 'Markaziy Afrika Respublikasi', 'Sent Vinsent va Grenadinlar', 'Antigua va Barbuda'],
  } } }));
 });
 await expect(page.locator('.duel-answer')).toHaveCount(4);
 assert.equal(await page.evaluate(() => document.fonts.check('550 14.4px Outfit')), false, 'custom font is unavailable');
 const before = await geometry(page);
 assert.equal(before.clippedLabels, 0, 'fallback labels fit without waiting for fonts');
 assert.ok(before.answers.every(answer => answer.height >= 44 && answer.bottom <= 568));
 await page.locator('.duel-answer').first().click();
 await page.evaluate(() => window.matchSequenceFixture.reveal());
 const after = await geometry(page);
 assert.equal(after.clippedLabels, 0, 'fallback labels fit during feedback');
 assert.deepEqual(after.answers, before.answers, 'reveal preserves fallback tap targets');
 assert.deepEqual(after.image, before.image, 'reveal preserves the image');
 assert.ok(after.feedback.bottom <= 568);
});

test('full-sentence image choices grow without clipping and remain reachable through reveal', async t => {
 const options = [
  '«Kilometr belgisi» vazifasini bajaradi',
  "Yo'l (marshrut) raqamini ko'rsatadi",
  "Eng yaqin aholi yashaydigan joygacha bo'lgan masofani ko'rsatadi",
  "DANning eng yaqin mahkamasigacha bo'lgan masofani ko'rsatadi",
 ];
 for (const [width, height, blockFonts] of [[320,568,false], [390,844,false], [528,827,false], [568,320,false], [320,568,true]]) {
  const page = await setup(t, width, height, blockFonts);
  await page.evaluate(() => window.matchSequenceFixture.image('ok', 1280, 760));
  await expect(page.locator('.question-image img')).toBeVisible();
  await page.clock.runFor(2100);
  await page.evaluate(options => {
   const fixture = window.matchSequenceFixture;
   fixture.release();
   fixture.game.setState(state => ({ currentQuestion: { ...state.currentQuestion, question: {
    ...state.currentQuestion.question, text: "Bu yo'l belgisi nimani bildiradi?", options,
   } } }));
  }, options);
  await expect(page.locator('.duel-answer')).toHaveCount(options.length);
  await page.evaluate(() => document.fonts.ready);
  const before = await geometry(page);
  assert.equal(before.clippedLabels, 0, `${width}x${height}: all lines fit inside their answer cards`);
  assert.equal(before.overflow, false);
  assert.ok(before.answers.every(answer => answer.height >= 44));
  const last = page.locator('.duel-answer').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last.locator('.duel-answer__body')).toBeInViewport({ratio: 1});
  const scrollBefore = await page.locator('.duel-answers').evaluate(el => el.scrollTop);
  await last.click();
  await page.evaluate(() => window.matchSequenceFixture.reveal());
  const after = await geometry(page);
  assert.equal(await page.locator('.duel-answers').evaluate(el => el.scrollTop), scrollBefore, 'reveal preserves the reading position');
  assert.equal(after.clippedLabels, 0, 'reveal keeps every answer line readable');
  await page.locator('.duel-answer').last().scrollIntoViewIfNeeded();
  await expect(page.locator('.duel-answer').last().locator('.duel-answer__body')).toBeInViewport({ratio: 1});
  assert.deepEqual(after.answers.map(a => a.height), before.answers.map(a => a.height), 'feedback keeps card heights stable');
  await page.evaluate(() => { const fixture = window.matchSequenceFixture; fixture.read(false, 20); fixture.release(); });
  await page.clock.runFor(2100);
  await expect(page.locator('.duel-answers')).not.toHaveAttribute('data-layout', 'list');
  assert.equal(await page.locator('.duel-answers').evaluate(el => el.scrollTop), 0, 'a new question starts at the first choice');
  await page.close();
 }
});

test('five and six choices keep all rows readable with and without an image in landscape', async t => {
 const page = await setup(t, 568, 320);
 await page.evaluate(() => window.matchSequenceFixture.image());
 await page.clock.runFor(2100);
 await page.evaluate(() => window.matchSequenceFixture.release());
 for (const image of [true, false]) {
  for (const count of [5, 6]) {
   await page.evaluate(({image,count}) => window.matchSequenceFixture.game.setState(state => ({
    currentQuestion: {...state.currentQuestion,question:{...state.currentQuestion.question,
     image:image ? state.currentQuestion.question.image : null,
     options:['Faqat birinchi yo‘nalishda','Ikkinchi yo‘nalishda','Ikkala yo‘nalishda',
      'Yo‘l berish kerak','Belgilangan yo‘nalishda davom etish mumkin','Barcha yo‘nalishlarda'].slice(0,count),
    }},
   })),{image,count});
   await expect(page.locator('.duel-answer')).toHaveCount(count);
   assert.equal((await page.locator('.duel-answer__body').evaluateAll(nodes => nodes.filter(el => {
    const label=el.getBoundingClientRect(),button=el.closest('button').getBoundingClientRect();
    return label.top < button.top-1 || label.bottom > button.bottom+1 || el.scrollWidth>el.clientWidth+1;
   }).length)),0, `${count} choices, image=${image}: every row sizes to its text`);
  }
 }
});
