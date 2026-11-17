import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createAwardScene, type AwardScene } from './awardScene';

interface Entry { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; model: AwardScene; active: boolean; visible: boolean; dirty: boolean; size: number; time: number; last: number; x: number; y: number; failed: () => void; ready: () => void; painted: boolean }
const entries = new Set<Entry>();
let renderer: T.WebGLRenderer | undefined;
let environment: T.WebGLRenderTarget | undefined;
let frame = 0, lastFrame = 0, cursor = 0, lost = false;
const SIZE = 512;

function initialize() {
  if (lost) throw new Error('Award renderer unavailable');
  if (renderer) return renderer;
  renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' });
  renderer.setSize(SIZE, SIZE, false); renderer.setPixelRatio(1); renderer.setClearColor(0, 0);
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const pmrem = new T.PMREMGenerator(renderer); const room = new RoomEnvironment();
  environment = pmrem.fromScene(room, .04); room.dispose(); pmrem.dispose();
  renderer.domElement.addEventListener('webglcontextlost', event => { event.preventDefault(); lost = true; cancelAnimationFrame(frame); frame = 0; entries.forEach(entry => entry.failed()); });
  return renderer;
}
function wake() { if (!frame && !lost && entries.size) frame = requestAnimationFrame(draw); }
function draw(now: number) {
  frame = 0;
  if (lost || document.hidden) return;
  if (now - lastFrame < 32) { wake(); return; }
  lastFrame = now;
  const eligible = [...entries].filter(entry => entry.visible && (entry.active || entry.dirty));
  // Bound GPU work in long collections. Still previews render once; tiny icons use posters.
  const budget = Math.min(4, eligible.length);
  for (let i = 0; i < budget; i++) {
    const entry = eligible[(cursor + i) % eligible.length];
    try {
      const r = initialize();
      if (entry.active) entry.time += Math.min((now - entry.last) / 1000, .1);
      entry.last = now;
      entry.model.update(entry.time, entry.x, entry.y);
      r.setViewport(0, 0, entry.size, entry.size); r.setScissor(0, 0, entry.size, entry.size); r.setScissorTest(true); r.render(entry.model.scene, entry.model.camera);
      if (entry.canvas.width !== entry.size || entry.canvas.height !== entry.size) { entry.canvas.width = entry.size; entry.canvas.height = entry.size; }
      entry.context.globalCompositeOperation = 'copy';
      entry.context.drawImage(r.domElement, 0, SIZE - entry.size, entry.size, entry.size, 0, 0, entry.size, entry.size);
      entry.dirty = false; if (!entry.painted) { entry.painted = true; entry.ready(); }
    } catch { entry.visible = false; entry.failed(); }
  }
  cursor = eligible.length ? (cursor + budget) % eligible.length : 0;
  if ([...entries].some(entry => entry.visible && (entry.active || entry.dirty))) wake();
}

export function mountAward(canvas: HTMLCanvasElement, family: string, tier: number, ready: () => void, failed: () => void) {
  initialize();
  const context = canvas.getContext('2d', { alpha: true });
  if (!context || !environment) throw new Error('Award canvas unavailable');
  const entry: Entry = { canvas, context, model: createAwardScene(family, tier, environment.texture), active: false, visible: false, dirty: true, size: 256, time: 0, last: performance.now(), x: 0, y: 0, ready, failed, painted: false };
  entries.add(entry);
  const resize = new ResizeObserver(records => { const width = records[0]?.contentRect.width || 128; entry.size = Math.max(64, Math.min(SIZE, Math.ceil(width * Math.min(devicePixelRatio || 1, 2)))); entry.dirty = true; wake(); });
  resize.observe(canvas);
  return {
    configure(visible: boolean, active: boolean) { entry.visible = visible; entry.active = active; entry.last = performance.now(); if (!active) { entry.x = 0; entry.y = 0; } entry.dirty = true; wake(); },
    point(x: number, y: number) { if (!entry.active) return; entry.x = x; entry.y = y; entry.dirty = true; wake(); },
    dispose() { resize.disconnect(); entries.delete(entry); entry.model.dispose(); if (!entries.size) { cancelAnimationFrame(frame); frame = 0; } },
  };
}

/** Used by the artwork export harness and lifecycle regression checks. */
export const awardRendererStats = () => ({ contexts: renderer ? 1 : 0, entries: entries.size, active: [...entries].filter(e => e.visible && e.active).length, scheduled: !!frame });
