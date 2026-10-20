const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium, expect } = require(process.env.PLAYWRIGHT_MODULE || 'playwright/test');
const base = process.env.CLIENT_TEST_URL || 'http://localhost:5200';
async function setup(t) {
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  t.after(() => assert.deepEqual(errors, []));
  await page.addInitScript(() => {
    window.startedCues = []; window.musicElements = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.buffer?.duration > .05) {
        const data = this.buffer.getChannelData(0);
        let peak = 0; for (let i = 0; i < data.length; i += 8) peak = Math.max(peak, Math.abs(data[i]));
        window.startedCues.push({ duration: this.buffer.duration, peak });
      }
      return start.apply(this, args);
    };
    const NativeAudio = window.Audio;
    window.Audio = function (...args) { const audio = new NativeAudio(...args); window.musicElements.push(audio); return audio; };
    window.Audio.prototype = NativeAudio.prototype;
  });
  return page;
}
async function open(page, query = '') {
  await page.goto(base + '/tests/audio-harness.html' + query);
  await page.waitForFunction(() => window.audioFixture);
}
const count = page => page.evaluate(() => window.startedCues.length);
const active = page => page.evaluate(() => [...audioFixture.soundManager.active.values()].filter(x => x.sound.playing(x.id)).length);
const hidden = (page, value) => page.evaluate(value => { Object.defineProperty(document, 'hidden', { value, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }, value);

test('Home warms interface cues and a match warms every gameplay cue without replaying delayed sounds', async t => {
  const page = await setup(t); await open(page, '?appLifecycle');
  await page.evaluate(() => audioFixture.soundManager.initInterface());
  const home = await page.evaluate(() => [...audioFixture.soundManager.sources.keys()]);
  assert.ok(home.some(src => src.endsWith('/click.mp3')));
  assert.ok(home.some(src => src.endsWith('/challenge.mp3')));
  assert.ok(home.some(src => src.endsWith('/achievement.mp3')));
  assert.equal(home.some(src => src.endsWith('/answer-correct.mp3')), false);
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await hidden(page, true); await hidden(page, false);
  assert.equal(await page.evaluate(() => audioFixture.soundManager.sources.size), home.length);
  await page.evaluate(() => audioFixture.game.setState({ phase: 'searching', matchMode: 'ranked', matchmakingRequested: true, connectionState: 'connected' }));
  await page.waitForFunction(() => [...new Set(Object.values(audioFixture.catalogue).map(cue => cue.src))]
    .every(src => audioFixture.soundManager.sources.get(src)?.sound.state() === 'loaded'));
  await page.locator('[data-effect="answerCorrect"]').click();
  assert.ok(await count(page) >= 2);
});

test('fresh server cues wake an already unlocked engine after idle suspension', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="answerSelect"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.evaluate(async () => {
    audioFixture.soundManager.stopAll();
    await audioFixture.howler.ctx.suspend();
    audioFixture.howler.state = 'suspended';
    audioFixture.soundManager.play('matchFound');
  });
  await expect.poll(() => count(page)).toBe(2);
});

test('an immediate error replaces a tap cue instead of being swallowed by click debounce', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="victory"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.evaluate(() => { audioFixture.soundManager.play('answerSelect'); audioFixture.soundManager.play('error'); });
  assert.equal(await count(page), 3);
  assert.ok(Math.abs(await page.evaluate(() => window.startedCues.at(-1).duration) - .7) < .01);
});

test('a failed effect can recover on connection return without replaying the missed event', async t => {
  const page = await setup(t); let fail = true;
  await page.route('**/sounds/quizup/answer-correct.mp3', route => fail ? route.abort() : route.continue());
  await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="answerSelect"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.locator('[data-effect="answerCorrect"]').click();
  fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => audioFixture.soundManager.sources.get(audioFixture.catalogue.answerCorrect.src).sound.state() === 'loaded');
  assert.equal(await count(page), 1);
  await page.locator('[data-effect="answerCorrect"]').click();
  await expect.poll(() => count(page)).toBe(2);
});

test('every supplied effect decodes, has audible samples and stays within the small effect budget', async t => {
  const page = await setup(t); await open(page);
  await page.evaluate(() => audioFixture.soundManager.init());
  const manifest = await page.evaluate(async () => (await fetch('/sounds/quizup/manifest.json')).json());
  const effects = manifest.filter(x => x.path.startsWith('/sounds/'));
  const catalogueSources = await page.evaluate(() => [...new Set(Object.values(audioFixture.catalogue).map(cue => cue.src))].sort());
  assert.deepEqual(effects.map(cue => cue.path).sort(), catalogueSources);
  assert.ok(effects.reduce((sum, x) => sum + x.bytes, 0) < 450000);
  assert.ok(effects.every(x => x.bytes < 50000 && x.durationSeconds < 3.5));
  const names = await page.evaluate(() => Object.keys(audioFixture.catalogue));
  for (const name of names) {
    const before = await count(page);
    await page.locator(`[data-effect="${name}"]`).click();
    await expect.poll(() => count(page), { message: name }).toBe(before + 1);
    await page.evaluate(() => audioFixture.soundManager.stopAll());
    await page.waitForTimeout(75);
  }
  const cues = await page.evaluate(() => window.startedCues);
  assert.ok(cues.every(x => x.peak > .001 && x.peak < 1), JSON.stringify(cues));
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(x => x.name));
  assert.equal(resources.some(x => x.includes('/music/quizup/')), false);
});

test('a late download or a missing file never queues a stale cue or blocks another sound', async t => {
  const page = await setup(t);
  let release; const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/sounds/quizup/answer-correct.mp3', async route => { await gate; await route.continue(); });
  await page.route('**/sounds/quizup/error.mp3', route => route.abort());
  await open(page);
  await page.waitForFunction(() => audioFixture.soundManager.sources.get(audioFixture.catalogue.click.src)?.sound.state() === 'loaded');
  await page.locator('[data-effect="answerSelect"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.locator('[data-effect="answerCorrect"]').click();
  await page.locator('[data-effect="error"]').click();
  release(); await page.evaluate(() => audioFixture.soundManager.init());
  await page.waitForTimeout(200);
  assert.equal(await count(page), 1);
  await page.locator('[data-effect="answerCorrect"]').click();
  await expect.poll(() => count(page)).toBe(2);
});

test('a stalled download cannot leave audio initialization pending indefinitely', async t => {
  const page = await setup(t);
  await page.clock.install();
  let release; const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/sounds/quizup/answer-correct.mp3', async route => { await gate; await route.continue().catch(() => {}); });
  await open(page);
  await page.evaluate(() => { audioFixture.soundManager.init().then(() => { window.audioReady = true; }); });
  await page.clock.runFor(8100);
  assert.equal(await page.evaluate(() => window.audioReady), true);
  await page.locator('[data-effect="answerCorrect"]').click();
  release();
  await page.waitForFunction(() => audioFixture.soundManager.sources.get(audioFixture.catalogue.answerCorrect.src).sound.state() === 'loaded');
  assert.equal(await count(page), 0);
  await page.locator('[data-effect="answerCorrect"]').click();
  await expect.poll(() => count(page)).toBe(1);
});

test('mute and hidden tabs stop active cues; old one-time rewards cannot replay on resume', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="victory"]').click();
  await expect.poll(() => active(page)).toBe(1);
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: false }));
  assert.equal(await active(page), 0);
  await page.evaluate(() => audioFixture.soundManager.playOnce('achievement', 'muted-receipt'));
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: true }));
  await page.evaluate(() => audioFixture.soundManager.playOnce('achievement', 'muted-receipt'));
  assert.equal(await count(page), 1);
  await page.locator('[data-effect="answerCorrect"]').click();
  await expect.poll(() => active(page)).toBe(1);
  await hidden(page, true);
  assert.equal(await active(page), 0);
  await page.evaluate(() => { audioFixture.soundManager.play('victory'); audioFixture.soundManager.playWithVolume('streak', 100); });
  await hidden(page, false); await page.waitForTimeout(200);
  assert.equal(await count(page), 2);
  await page.evaluate(() => { audioFixture.soundManager.playOnce('rankUp', 'new-receipt'); audioFixture.soundManager.playOnce('rankUp', 'new-receipt'); });
  await expect.poll(() => count(page)).toBe(3);
});

test('music streams only for the current match, stays independent of effects, and stops on exit', async t => {
  const page = await setup(t); await open(page, '?muted');
  await page.waitForLoadState('networkidle');
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(x => /\/(sounds|music)\/quizup\//.test(x.name))), false);
  await page.locator('[data-music="ranked"]').click();
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => x.src.includes('/music/quizup/ranked.mp3') && !x.paused).length)).toBe(1);
  const resources = await page.evaluate(() => performance.getEntriesByType('resource').map(x => x.name));
  assert.equal(resources.some(x => x.includes('/sounds/quizup/')), false);
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: false }));
  assert.equal(await page.evaluate(() => musicElements.filter(x => !x.paused).length), 1);
  await hidden(page, true);
  assert.equal(await page.evaluate(() => musicElements.filter(x => !x.paused).length), 0);
  await hidden(page, false);
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => !x.paused).length)).toBe(1);
  await page.locator('[data-music="practice"]').click();
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => !x.paused).map(x => new URL(x.src).pathname))).toEqual(['/music/quizup/practice.mp3']);
  await page.evaluate(() => audioFixture.settings({ musicVolume: 0 }));
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => !x.paused).length)).toBe(0);
  await page.evaluate(() => audioFixture.settings({ musicVolume: 35 }));
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => !x.paused).length)).toBe(1);
  await page.evaluate(() => audioFixture.game.setState({ phase: 'ended' }));
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => !x.paused || x.src.includes('/music/quizup/')).length)).toBe(0);
});

test('changing music while its first request is pending cannot start the abandoned track', async t => {
  const page = await setup(t); let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/music/quizup/ranked.mp3', async route => { await gate; await route.continue().catch(() => {}); });
  await open(page, '?muted');
  await page.locator('[data-music="ranked"]').click();
  await page.locator('[data-music="tournament"]').click();
  release();
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => !x.paused).map(x => new URL(x.src).pathname))).toEqual(['/music/quizup/tournament.mp3']);
  await page.evaluate(() => audioFixture.settings({ musicEnabled: false }));
  await expect.poll(() => page.evaluate(() => musicElements.filter(x => !x.paused).length)).toBe(0);
});

test('music retains its gesture-primed element and uses gain when native volume is ignored', async t => {
  const page = await setup(t);
  await page.addInitScript(() => Object.defineProperty(HTMLMediaElement.prototype, 'volume', { configurable: true, get: () => 1, set: () => {} }));
  await open(page, '?muted');
  await page.evaluate(() => audioFixture.settings({ musicEnabled: true }));
  await page.waitForFunction(() => audioFixture.musicManager.enabled);
  await page.getByRole('button', { name: 'Regular button', exact: true }).click();
  await page.waitForFunction(() => audioFixture.musicManager.primed && audioFixture.musicManager.output.state === 'suspended');
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource').some(x => x.name.includes('/music/quizup/'))), false);
  await page.evaluate(() => { window.primedTrack = audioFixture.musicManager.track; audioFixture.game.setState({ phase: 'question', matchMode: 'ranked' }); });
  await page.waitForFunction(() => !audioFixture.musicManager.track.paused && audioFixture.musicManager.output.state === 'running');
  await expect.poll(() => page.evaluate(() => audioFixture.musicManager.gain.gain.value)).toBeCloseTo(.15, 2);
  await page.evaluate(() => audioFixture.settings({ musicVolume: 35 }));
  await expect.poll(() => page.evaluate(() => audioFixture.musicManager.gain.gain.value)).toBeCloseTo(.35, 2);
  await page.evaluate(() => audioFixture.game.setState({ matchMode: 'practice' }));
  await page.waitForFunction(() => audioFixture.musicManager.track.src.includes('practice.mp3') && !audioFixture.musicManager.track.paused);
  assert.equal(await page.evaluate(() => audioFixture.musicManager.track === window.primedTrack), true);
  assert.equal(await page.evaluate(() => musicElements.filter(x => x.src.includes('/music/quizup/')).length), 1);
  await page.evaluate(() => audioFixture.settings({ musicVolume: 0 }));
  await page.waitForFunction(() => audioFixture.musicManager.track.paused && audioFixture.musicManager.output.state === 'suspended');
  await page.evaluate(() => audioFixture.musicManager.destroy());
  assert.equal(await page.evaluate(() => window.primedTrack.getAttribute('src')), null);
});

test('page lifecycle stops all audio and resumes only current music without replaying effects', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-music="ranked"]').click();
  await page.waitForFunction(() => audioFixture.musicManager.track && !audioFixture.musicManager.track.paused);
  await page.locator('[data-effect="victory"]').click();
  await expect.poll(() => active(page)).toBe(1);
  const before = await count(page);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  assert.equal(await active(page), 0);
  assert.equal(await page.evaluate(() => audioFixture.musicManager.track.paused), true);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.waitForFunction(() => !audioFixture.musicManager.track.paused && audioFixture.musicManager.output.state === 'running');
  assert.equal(await count(page), before);
});

test('failed music recovers on connection return without another user gesture', async t => {
  const page = await setup(t); let fail = true;
  await page.route('**/music/quizup/ranked.mp3', route => fail ? route.abort() : route.continue());
  await open(page, '?muted');
  await page.locator('[data-music="ranked"]').click();
  await page.waitForFunction(() => audioFixture.musicManager.track?.error && !audioFixture.musicManager.pending);
  fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => audioFixture.musicManager.track.readyState >= 2 && !audioFixture.musicManager.track.paused);
  assert.equal(await page.evaluate(() => musicElements.filter(x => !x.paused).length), 1);
});

test('backgrounding during gesture priming releases the silent source and permits a later match', async t => {
  const page = await setup(t);
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (this.src.startsWith('data:audio/')) return new Promise(resolve => { window.finishPrime = resolve; });
      return play.apply(this, args);
    };
  });
  await open(page, '?muted');
  await page.evaluate(() => audioFixture.settings({ musicEnabled: true }));
  await page.waitForFunction(() => audioFixture.musicManager.enabled);
  await page.getByRole('button', { name: 'Regular button', exact: true }).click();
  await page.waitForFunction(() => audioFixture.musicManager.priming);
  await hidden(page, true);
  assert.equal(await page.evaluate(() => audioFixture.musicManager.priming), false);
  assert.equal(await page.evaluate(() => audioFixture.musicManager.track.getAttribute('src')), null);
  await page.evaluate(() => window.finishPrime());
  await hidden(page, false);
  await page.locator('[data-music="practice"]').click();
  await page.waitForFunction(() => audioFixture.musicManager.track.src.includes('practice.mp3') && !audioFixture.musicManager.track.paused);
});

test('interface cues stay quiet, honour volume changes, and do not pile up on repeated clicks', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.getByRole('button', { name: 'Regular button', exact: true }).evaluate(button => button.addEventListener('click', () => { button.disabled = true; }));
  await page.getByRole('button', { name: 'Regular button', exact: true }).click();
  await expect.poll(() => count(page)).toBe(1);
  await page.waitForTimeout(80);
  await page.getByRole('button', { name: 'Navigation button', exact: true }).evaluate(button => button.addEventListener('click', () => button.setAttribute('aria-current', 'page')));
  await page.getByRole('button', { name: 'Navigation button', exact: true }).click();
  await expect.poll(() => count(page)).toBe(2);
  await page.locator('[data-effect="victory"]').click();
  await page.evaluate(() => audioFixture.settings({ soundEffectsVolume: 25 }));
  const volume = await page.evaluate(() => { const item = audioFixture.soundManager.active.get('result'); return item.sound.volume(undefined, item.id); });
  assert.ok(Math.abs(volume - .225) < .001);
  await page.waitForTimeout(80);
  const before = await count(page);
  await page.evaluate(() => { for (let i = 0; i < 30; i++) audioFixture.soundManager.play('answerSelect'); });
  assert.equal(await count(page), before + 1);
});

test('streak intensity reuses one decoded sound and resets its rate without stacking voices', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="streak"]').click();
  await expect.poll(() => count(page)).toBe(1);
  const sources = await page.evaluate(() => audioFixture.soundManager.sources.size);
  await page.waitForTimeout(80);
  await page.evaluate(() => audioFixture.soundManager.play('streak',1.24));
  const rate = await page.evaluate(() => { const item=audioFixture.soundManager.active.get('answer');return item.sound.rate(item.id); });
  assert.equal(rate,1.24);assert.equal(await active(page),1);
  await page.waitForTimeout(80);
  await page.evaluate(() => audioFixture.soundManager.play('streak'));
  assert.equal(await page.evaluate(() => { const item=audioFixture.soundManager.active.get('answer');return item.sound.rate(item.id); }),1);
  assert.equal(await page.evaluate(()=>audioFixture.soundManager.sources.size),sources);
  await page.evaluate(()=>audioFixture.soundManager.stopRound());assert.equal(await active(page),0);
});


test('search ambience is a single stream and ends before countdown, cancellation and disconnect', async t => {
  const page = await setup(t); await open(page, '?muted');
  await page.locator('[data-music="searching"]').click();
  const playing = () => page.evaluate(() => musicElements.filter(x => !x.paused).map(x => new URL(x.src).pathname));
  await expect.poll(playing).toEqual(['/music/quizup/searching.mp3']);
  await expect.poll(() => page.evaluate(() => audioFixture.musicManager.gain.gain.value)).toBeCloseTo(.15 * .65, 2);
  await page.evaluate(() => audioFixture.game.setState({ phase: 'matched', matchJoinInProgress: true }));
  await expect.poll(playing).toEqual([]);
  await page.evaluate(() => audioFixture.game.setState({ phase: 'countdown', matchMode: 'ranked' }));
  await expect.poll(playing).toEqual(['/music/quizup/ranked.mp3']);
  await page.locator('[data-music="searching"]').click();
  await expect.poll(playing).toEqual(['/music/quizup/searching.mp3']);
  await page.evaluate(() => audioFixture.game.setState({ matchmakingRequested: false }));
  await expect.poll(playing).toEqual([]);
  await page.locator('[data-music="searching"]').click();
  await expect.poll(playing).toEqual(['/music/quizup/searching.mp3']);
  await page.evaluate(() => audioFixture.game.setState({ connectionState: 'disconnected' }));
  await expect.poll(playing).toEqual([]);
});

test('search pulses are spaced, muteable, stop when hidden and never replay missed pulses', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  // Unlock by a real gesture, then measure only the search session.
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:00:01Z'));
  await page.evaluate(() => {
    window.startedCues = [];
    audioFixture.game.setState({ phase: 'searching', matchMode: 'ranked', matchmakingRequested: true, connectionState: 'connected', matchJoinInProgress: false });
  });
  await expect.poll(() => count(page)).toBe(1);
  await page.clock.runFor(7999); assert.equal(await count(page), 1);
  await page.clock.runFor(2); await expect.poll(() => count(page)).toBe(2);
  await hidden(page, true); assert.equal(await active(page), 0);
  await page.clock.runFor(24000); assert.equal(await count(page), 2);
  await hidden(page, false); await page.clock.runFor(100); assert.equal(await count(page), 2);
  await page.clock.runFor(8000); await expect.poll(() => count(page)).toBe(3);
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: false }));
  await page.clock.runFor(16000); assert.equal(await count(page), 3);
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: true }));
  await expect.poll(() => count(page)).toBe(4);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await page.clock.runFor(16000); assert.equal(await count(page), 4);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.clock.runFor(100); assert.equal(await count(page), 4);
  await page.evaluate(() => audioFixture.game.setState({ matchJoinInProgress: true }));
  await page.clock.runFor(16000); assert.equal(await count(page), 4);
  assert.equal(await active(page), 0);
});

test('topic selection and cancellation play exactly one dedicated cue instead of a generic click', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.getByRole('button', { name: 'Choose topic', exact: true }).click();
  await expect.poll(() => count(page)).toBe(1);
  assert.equal(await page.evaluate(() => audioFixture.soundManager.active.get('ui').effect), 'topicSelect');
  await page.getByRole('button', { name: 'Cancel search', exact: true }).click();
  await expect.poll(() => count(page)).toBe(2);
  assert.equal(await page.evaluate(() => audioFixture.soundManager.active.get('ui').effect), 'dismiss');
});


test('page suspension stays silent through online, late cues and state changes until pageshow', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-music="ranked"]').click();
  await page.waitForFunction(() => audioFixture.musicManager.track && !audioFixture.musicManager.track.paused);
  const before = await count(page);
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    window.dispatchEvent(new Event('online'));
    audioFixture.soundManager.play('victory');
    audioFixture.game.setState({ phase: 'question', matchMode: 'practice' });
  });
  await page.waitForTimeout(100);
  assert.equal(await count(page), before, 'late server cues must remain silent after pagehide');
  assert.equal(await page.evaluate(() => musicElements.filter(x => !x.paused).length), 0, 'a late configuration or online event must not restart music');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.waitForFunction(() => audioFixture.musicManager.track.src.includes('practice.mp3') && !audioFixture.musicManager.track.paused);
  assert.equal(await count(page), before, 'resume must not replay the discarded victory');
});

test('changing effects settings during page suspension cannot recreate a search pulse timer', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-music="searching"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:00:01Z'));
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  const before = await count(page);
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: false }));
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: true }));
  await page.clock.runFor(16000);
  assert.equal(await count(page), before);
  assert.equal(await active(page), 0);
});

test('successful cancellation preserves its short button cue while removing search audio', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-music="searching"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.getByRole('button', { name: 'Cancel search', exact: true }).click();
  await page.waitForFunction(() => audioFixture.game.getState().phase === 'idle');
  await page.waitForTimeout(50);
  const state = await page.evaluate(() => {
    const voice = audioFixture.soundManager.active.get('ui');
    return { phase: audioFixture.game.getState().phase, cue: voice?.effect,
      playing: !!voice && voice.sound.playing(voice.id), search: audioFixture.soundManager.active.has('search') };
  });
  assert.deepEqual(state, { phase: 'idle', cue: 'dismiss', playing: true, search: false });
  assert.equal(await page.evaluate(() => musicElements.filter(x => !x.paused).length), 0);
});


test('cancelling while search music is downloading cannot start it after the response arrives', async t => {
  const page = await setup(t);
  let release, requested = false;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/music/quizup/searching.mp3', async route => {
    requested = true; await gate; await route.continue().catch(() => {});
  });
  await open(page, '?muted');
  await page.locator('[data-music="searching"]').click();
  await expect.poll(() => requested).toBe(true);
  await page.getByRole('button', { name: 'Cancel search', exact: true }).click();
  await page.waitForFunction(() => audioFixture.musicManager.context === null);
  release();
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => musicElements.filter(x => !x.paused).length), 0);
  assert.equal(await page.evaluate(() => audioFixture.musicManager.track.getAttribute('src')), null);
  await page.locator('[data-music="practice"]').click();
  await page.waitForFunction(() => audioFixture.musicManager.track.src.includes('practice.mp3') && !audioFixture.musicManager.track.paused);
});

test('effects enabled during suspension warm on return without playing missed sounds', async t => {
  const page = await setup(t); await open(page, '?muted');
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
  await page.evaluate(() => audioFixture.settings({ soundEffectsEnabled: true }));
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => audioFixture.soundManager.sources.size), 0);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
  await page.waitForFunction(() => audioFixture.soundManager.sources.get(audioFixture.catalogue.click.src)?.sound.state() === 'loaded');
  assert.equal(await count(page), 0);
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
});

test('late gameplay feedback cannot vibrate a suspended page, and resumes for fresh visible events', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.evaluate(() => {
    window.vibrationCalls = [];
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: pattern => { window.vibrationCalls.push(pattern); return true; } });
    audioFixture.settings({ hapticsEnabled: true });
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    audioFixture.gameSounds.onVictory();
  });
  assert.equal(await count(page), 1);
  assert.equal(await page.evaluate(() => window.vibrationCalls.length), 0);
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    audioFixture.gameSounds.onAnswerCorrect();
  });
  await expect.poll(() => count(page)).toBe(2);
  assert.equal(await page.evaluate(() => window.vibrationCalls.length), 1);
});


test('score arrivals use quiet ascending cues without cutting the streak, and obey mute and lifecycle cancellation', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="answerSelect"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.evaluate(() => { audioFixture.soundManager.stopAll(); audioFixture.gameSounds.onStreak(3); audioFixture.gameSounds.onScoreDeposit(0, 50); });
  const first = await page.evaluate(() => {
    const voice = audioFixture.soundManager.active.get('score');
    return { rate: voice.sound.rate(voice.id), volume: voice.sound.volume(voice.id), answer: audioFixture.soundManager.active.get('answer')?.effect };
  });
  assert.equal(first.rate, 1); assert.ok(Math.abs(first.volume - .6 * .24 * .5) < .001); assert.equal(first.answer, 'streak');
  await page.waitForTimeout(90);
  await page.evaluate(() => audioFixture.gameSounds.onScoreDeposit(2, 100));
  assert.equal(await page.evaluate(() => { const v=audioFixture.soundManager.active.get('score'); return v.sound.rate(v.id); }), 1.24);
  await page.evaluate(() => audioFixture.soundManager.stopRound());
  assert.equal(await page.evaluate(() => audioFixture.soundManager.active.has('score')), false);
  const before=await count(page);
  await page.evaluate(() => { audioFixture.settings({soundEffectsEnabled:false}); audioFixture.gameSounds.onScoreDeposit(1); });
  assert.equal(await count(page),before);
  await hidden(page,true);
  await page.evaluate(() => { audioFixture.settings({soundEffectsEnabled:true}); audioFixture.gameSounds.onScoreDeposit(1); });
  assert.equal(await count(page),before);
});

test('a fast next round lets the correct answer finish and plays only its later question cue', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.evaluate(() => { window.startedCues = []; audioFixture.gameSounds.onAnswerCorrect(); });
  await page.waitForTimeout(1000);
  await page.evaluate(() => audioFixture.gameSounds.onRoundIntro('fast:round:2'));
  assert.equal(await count(page), 1, 'the intro must not interrupt the 1.38 second answer cue');
  assert.equal(await page.evaluate(() => {
    const answer = audioFixture.soundManager.active.get('answer');
    return answer?.effect === 'answerCorrect' && answer.sound.playing(answer.id);
  }), true);
  await page.waitForTimeout(1200);
  assert.equal(await count(page), 1, 'skipped intros must never play late');
  await page.evaluate(() => audioFixture.gameSounds.onQuestionReveal('fast:round:2'));
  assert.equal(await count(page), 2);
  assert.equal(await page.evaluate(() => audioFixture.soundManager.active.get('flow').effect), 'questionReveal');
  await page.evaluate(() => audioFixture.gameSounds.onQuestionReveal('fast:round:2'));
  assert.equal(await count(page), 2, 'duplicate packets cannot replay the opening');
});

test('normal, final and overtime intros each replace the separate question-opening sound', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
  for (const kind of ['normal', 'final', 'overtime']) {
    const before = await count(page);
    await page.evaluate(kind => {
      const { gameSounds } = audioFixture;
      if (kind === 'normal') gameSounds.onRoundIntro(kind + ':round:1');
      else gameSounds.onDecisiveRound(kind + ':round:1', kind === 'overtime');
      window.openingVoice = audioFixture.soundManager.active.get('flow');
      gameSounds.onQuestionReveal(kind + ':round:1');
    }, kind);
    assert.equal(await count(page), before + 1);
    assert.equal(await page.evaluate(() => window.openingVoice.sound.playing(window.openingVoice.id)), true,
      'a short intro must not cut off its own opening sound at the question boundary');
    await page.waitForTimeout(1200);
    await page.evaluate(kind => audioFixture.gameSounds.onQuestionReveal(kind + ':round:1'), kind);
    assert.equal(await count(page), before + 1);
  }
});

test('pitched streak feedback keeps a quiet gap and crowded transitions never queue', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.evaluate(() => { window.startedCues = []; audioFixture.gameSounds.onStreak(5); });
  // This pitched clip finishes before one second; the short breathing gap still applies.
  await page.waitForTimeout(1000);
  await page.evaluate(() => {
    audioFixture.gameSounds.onDecisiveRound('streak:round:2', true);
    audioFixture.gameSounds.onQuestionReveal('streak:round:2');
  });
  assert.equal(await count(page), 1);
  await page.waitForTimeout(700);
  assert.equal(await count(page), 1, 'there is no deferred opening cue');
  await page.evaluate(() => audioFixture.gameSounds.onRoundIntro('streak:round:3'));
  assert.equal(await count(page), 2, 'the next fresh round can sound normally');
});

test('round openings respect mute, page lifecycle and leaving an answer scene', async t => {
  const page = await setup(t); await open(page); await page.evaluate(() => audioFixture.soundManager.init());
  await page.locator('[data-effect="click"]').click();
  await expect.poll(() => count(page)).toBe(1);
  await page.evaluate(() => {
    window.startedCues = [];
    audioFixture.gameSounds.onAnswerCorrect();
    audioFixture.soundManager.stopScene();
    audioFixture.gameSounds.onRoundIntro('new-match:round:1');
  });
  assert.equal(await count(page), 2, 'a previous scene cannot suppress a new match opening');
  await page.evaluate(() => {
    audioFixture.settings({ soundEffectsEnabled: false });
    audioFixture.gameSounds.onRoundIntro('muted:round:1');
    audioFixture.settings({ soundEffectsEnabled: true });
    audioFixture.gameSounds.onQuestionReveal('muted:round:1');
  });
  assert.equal(await count(page), 2);
  await hidden(page, true);
  await page.evaluate(() => audioFixture.gameSounds.onRoundIntro('hidden:round:1'));
  await hidden(page, false);
  await page.evaluate(() => audioFixture.gameSounds.onQuestionReveal('hidden:round:1'));
  assert.equal(await count(page), 2);
});
