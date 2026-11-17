import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export interface AwardScene { scene: T.Scene; camera: T.PerspectiveCamera; update: (time: number, x: number, y: number) => void; dispose: () => void }
type Motion = (time: number) => void;

/** Sculpted objects share a camera, materials and scale. Each family has its own mechanism. */
export function createAwardScene(family: string, tier: number, environment: T.Texture): AwardScene {
  const scene = new T.Scene(); scene.environment = environment; scene.environmentIntensity = .65;
  const camera = new T.PerspectiveCamera(35, 1, .1, 30); camera.position.set(0, 1.0, 6.4); camera.lookAt(0, 0, 0);
  const root = new T.Group(); scene.add(root);
  const motions: Motion[] = [];
  const finishes = ['#c48657', '#b9d4e5', '#e8ba56', '#b991eb'];
  const accents: Record<string, string> = { first_completion: '#45c7d8', completed_sessions: '#4c9f9c', correct_answers: '#ff9c34', learning_days: '#62c69c', topic_breadth: '#438fcb', human_wins: '#ce6355', perfect_match: '#77dbef', corrected_items: '#5daeb2', tournament_debut: '#9874d9', tournament_champion: '#8965de' };
  const finish = family === 'tournament_champion' ? Math.min(4, tier + 2) : tier;
  const metal = new T.MeshStandardMaterial({ color: finishes[finish - 1], metalness: .88, roughness: .26 });
  const bright = new T.MeshStandardMaterial({ color: '#e9c77d', metalness: .82, roughness: .19 });
  const dark = new T.MeshStandardMaterial({ color: '#182f38', metalness: .55, roughness: .26 });
  const enamel = new T.MeshPhysicalMaterial({ color: accents[family] || '#4c9f9c', metalness: .3, roughness: .18, clearcoat: .8, clearcoatRoughness: .12 });
  const paper = new T.MeshStandardMaterial({ color: '#f5e6c8', metalness: .05, roughness: .65 });
  const glow = new T.MeshStandardMaterial({ color: accents[family] || '#45c7d8', emissive: accents[family] || '#45c7d8', emissiveIntensity: .35, metalness: .2, roughness: .2 });
  const materials = [metal, bright, dark, enamel, paper, glow];
  scene.add(new T.HemisphereLight('#dfedff', '#45325c', .75));
  const key = new T.DirectionalLight('#ffedcb', 2.2); key.position.set(-3, 5, 4); scene.add(key);
  const rim = new T.DirectionalLight('#93cfff', 1.7); rim.position.set(3, 2, -3); scene.add(rim);
  const front = new T.DirectionalLight('#ffffff', .45); front.position.set(2, 0, 5); scene.add(front);
  const mesh = (geometry: T.BufferGeometry, material: T.Material, parent: T.Object3D = root, x = 0, y = 0, z = 0) => { const m = new T.Mesh(geometry, material); m.position.set(x, y, z); parent.add(m); return m; };
  const box = (w: number, h: number, d: number, material: T.Material, parent: T.Object3D = root, x = 0, y = 0, z = 0) => mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * .12), material, parent, x, y, z);
  const orb = (r: number, material: T.Material, parent: T.Object3D = root, x = 0, y = 0, z = 0) => mesh(new T.SphereGeometry(r, 20, 12), material, parent, x, y, z);
  const gem = (r: number, material: T.Material, parent: T.Object3D = root, x = 0, y = 0, z = 0) => mesh(new T.IcosahedronGeometry(r, 0), material, parent, x, y, z);
  const ring = (r: number, thickness: number, parent: T.Object3D = root, material: T.Material = metal) => mesh(new T.TorusGeometry(r, thickness, 8, 64), material, parent);
  const tube = (points: number[][], r: number, parent: T.Object3D = root, material: T.Material = metal) => mesh(new T.TubeGeometry(new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p as [number, number, number]))), 24, r, 8, false), material, parent);
  const extrude = (points: number[][], depth: number, material: T.Material, parent: T.Object3D = root) => { const shape = new T.Shape(points.map(p => new T.Vector2(p[0], p[1]))); return mesh(new T.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: .025, bevelThickness: .025, bevelSegments: 2, steps: 1 }), material, parent); };
  const star = (r: number, parent: T.Object3D = root, material: T.Material = bright) => extrude(Array.from({ length: 10 }, (_, i) => { const a = i * Math.PI / 5 + Math.PI / 2; const radius = i % 2 ? r * .44 : r; return [Math.cos(a) * radius, Math.sin(a) * radius]; }), .1, material, parent);
  const cylinder = (r1: number, r2: number, h: number, material: T.Material, y: number, parent: T.Object3D = root) => mesh(new T.CylinderGeometry(r1, r2, h, 48), material, parent, 0, y);
  // A low octagonal museum plinth anchors every sculpture. Inlaid gems mark the tier.
  mesh(new T.CylinderGeometry(.78, .86, .12, 8), metal, root, 0, -1.25);
  mesh(new T.CylinderGeometry(.72, .78, .18, 8), dark, root, 0, -1.12);
  mesh(new T.CylinderGeometry(.76, .72, .06, 8), metal, root, 0, -1);
  for (let i = 0; i < tier; i++) { const g = gem(.047, glow, root, (i - (tier - 1) / 2) * .17, -1.12, .716); g.rotation.z = Math.PI / 4; }
  const art = new T.Group(); root.add(art);

  if (family === 'first_completion') {
    const arch = new T.Shape(); arch.moveTo(-.69, -.94); arch.lineTo(-.69, .43); arch.absarc(0, .43, .69, Math.PI, 0, true); arch.lineTo(.69, -.94); arch.closePath();
    const hole = new T.Path(); hole.moveTo(-.49, -.94); hole.lineTo(.49, -.94); hole.lineTo(.49, .43); hole.absarc(0, .43, .49, 0, Math.PI); hole.closePath(); arch.holes.push(hole);
    mesh(new T.ExtrudeGeometry(arch, { depth: .27, bevelEnabled: true, bevelSize: .035, bevelThickness: .035, bevelSegments: 2, steps: 1, curveSegments: 32 }), metal, art, 0, 0, -.13);
    const portal = box(.94, 1.45, .045, glow, art, 0, -.16, -.15); portal.material = glow;
    for (const side of [-1, 1]) { const door = new T.Group(); door.position.set(side * .47, -.21, .03); art.add(door); box(.47, 1.35, .08, enamel, door, -side * .23, 0); box(.34, 1.12, .035, metal, door, -side * .23, 0, .055); box(.29, 1.05, .035, dark, door, -side * .23, 0, .08); orb(.035, bright, door, -side * .37, -.1, .13); motions.push(t => { door.rotation.y = side * (.6 + Math.sin(t * .6) * .22); }); }
    for (let i = 0; i < 3; i++) box(1.2 + i * .13, .09, .3, i % 2 ? metal : paper, art, 0, -.87 - i * .07, .24 + i * .17);
    const s = star(.16, art); s.position.set(0, 1.17, .03); motions.push(t => { s.rotation.y = t * .5; glow.emissiveIntensity = .4 + Math.sin(t * 1.7) * .15; });
  } else if (family === 'completed_sessions') {
    cylinder(.18, .3, .7, metal, -.63, art);
    const book = new T.Group(); book.position.y = .15; book.rotation.x = -.25; art.add(book);
    for (const side of [-1, 1]) { const half = new T.Group(); half.rotation.y = side * .2; book.add(half); box(.7, 1.05, .1, enamel, half, side * .37, 0); for (let p = 0; p < 4; p++) box(.65, .98, .025, paper, half, side * .35, .01, .07 + p * .026); for (let p = 0; p < 5; p++) box(.43 - p % 2 * .1, .012, .007, metal, half, side * .36, .32 - p * .13, .181); motions.push(t => { half.rotation.y = side * (.2 + Math.sin(t * .9) * .07); }); }
    tube([[0, -.53, .17], [0, 0, .18], [0, .52, .17]], .035, book);
    if (tier > 1) { const orbit = ring(1.02, .025, art); orbit.rotation.x = 1.05; motions.push(t => { orbit.rotation.z = t * .15; }); }
    const crystal = gem(.16, glow, art, 0, 1); motions.push(t => { book.position.y = .15 + Math.sin(t * .9) * .08; crystal.position.y = 1 + Math.sin(t * 1.1) * .09; crystal.rotation.y = t * .5; });
    if (tier > 2) { const orbit = ring(.96, .02, art, bright); orbit.rotation.y = 1; motions.push(t => { orbit.rotation.z = -t * .13; }); }
  } else if (family === 'correct_answers') {
    cylinder(.51, .6, .17, metal, -.81, art); cylinder(.4, .52, .17, metal, .65, art); cylinder(.08, .4, .28, metal, .87, art);
    for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; tube([[Math.cos(a) * .45, -.75, Math.sin(a) * .45], [Math.cos(a) * .5, .1, Math.sin(a) * .5], [Math.cos(a) * .4, .65, Math.sin(a) * .4]], .036, art); }
    const flame = new T.Group(); art.add(flame); for (let i = 0; i < 3; i++) { const fire = gem(.26 - i * .06, i ? bright : glow, flame, .05 * i, -.12 + i * .12, .03 * i); fire.scale.set(.7, 1.8, .7); motions.push(t => { fire.scale.y = 1.8 + Math.sin(t * (2 + i) + i) * .28; fire.rotation.y = t * (i + 1) * .3; }); }
    const handle = ring(.2, .035, art); handle.position.y = 1.15;
    if (tier > 1) for (const side of [-1, 1]) tube([[side * .45, .5, 0], [side * .76, .27, 0], [side * .7, -.4, 0], [side * .5, -.65, 0]], .045, art);
    if (tier > 2) { const orbit = ring(.81, .02, art); orbit.rotation.x = .5; motions.push(t => { orbit.rotation.y = t * .2; }); }
    motions.push(t => { art.rotation.z = Math.sin(t * .7) * .035; glow.emissiveIntensity = .65 + Math.sin(t * 3) * .2; });
  } else if (family === 'learning_days') {
    tube([[0, -.98, 0], [.03, -.35, .03], [-.08, .25, 0], [0, .95, 0]], .075, art);
    const count = 5 + tier * 3;
    for (let i = 0; i < count; i++) { const a = i * 2.4; const y = -.5 + i / count * 1.45; const length = .58 * Math.sin((i / count * .75 + .2) * Math.PI); const end = [Math.cos(a) * length, y + .24, Math.sin(a) * length]; tube([[0, y - .22, 0], [end[0] * .55, y, end[2] * .55], end], .025, art); const leaf = gem(.18, i % 4 ? enamel : metal, art, ...end as [number, number, number]); leaf.scale.set(.65, 1.6, .45); leaf.rotation.z = -end[0]; motions.push(t => { leaf.rotation.x = Math.sin(t * .8 + i) * .18; leaf.rotation.z = -end[0] + Math.sin(t + i) * .08; }); }
    cylinder(.34, .44, .17, metal, -.89, art);
    if (tier > 2) { const halo = ring(1.02, .016, art); halo.position.y = .15; }
  } else if (family === 'topic_breadth') {
    cylinder(.15, .43, .38, metal, -.78, art);
    const world = new T.Group(); world.position.y = .13; art.add(world);
    orb(.49, enamel, world);
    for (let i = 0; i < 4; i++) { const meridian = ring(.51, .009, world, bright); meridian.rotation.y = i * Math.PI / 4; }
    for (const y of [-.25, 0, .25]) { const latitude = ring(Math.sqrt(.51 ** 2 - y ** 2), .009, world, bright); latitude.rotation.x = Math.PI / 2; latitude.position.y = y; }
    for (let i = 0; i < Math.min(4, tier + 1); i++) { const orbit = ring(.67 + i * .13, .028, world); orbit.rotation.set(.5 + i * .65, i * .7, .3); motions.push(t => { orbit.rotation.z = .3 + t * (.1 + i * .04) * (i % 2 ? -1 : 1); }); }
    const moon = gem(.1, glow, world); motions.push(t => { moon.position.set(Math.cos(t * .6) * .86, Math.sin(t * .6) * .86, .25); world.rotation.y = Math.sin(t * .35) * .18; });
  } else if (family === 'human_wins') {
    cylinder(.25, .4, .16, metal, -.86, art); cylinder(.12, .19, .5, metal, -.55, art);
    const points = [[.1, -.3], [.31, -.18], [.47, .05], [.56, .35], [.57, .66], [.53, .69], [.5, .34], [.41, .06], [.22, -.13], [.07, -.22]].map(p => new T.Vector2(...p as [number, number]));
    mesh(new T.LatheGeometry(points, 48), metal, art);
    for (const side of [-1, 1]) { tube([[side * .53, .5, 0], [side * .93, .5, 0], [side * .87, -.02, 0], [side * .3, -.15, 0]], .065, art); if (tier > 1) for (let i = 0; i < 4; i++) { const leaf = gem(.14, metal, art, side * (.63 + i * .08), -.33 + i * .16, .05); leaf.scale.set(.5, 1.5, .35); leaf.rotation.z = -side * .55; } }
    const prize = star(.29, art, glow); prize.position.y = .86; motions.push(t => { prize.position.y = .86 + Math.sin(t) * .09; prize.rotation.y = t * .4; });
    if (tier > 2) { const orbit = ring(.78, .018, art, bright); orbit.rotation.x = 1.25; orbit.position.y = .74; motions.push(t => { orbit.rotation.y = Math.sin(t * .5) * .25; }); }
  } else if (family === 'perfect_match') {
    const crystal = new T.Group(); crystal.position.y = .12; art.add(crystal);
    const silhouette = star(.89, crystal, metal); silhouette.position.z = -.1;
    const jewel = gem(.47, enamel, crystal, 0, 0, .18); jewel.scale.z = .6;
    gem(.23, glow, crystal, 0, 0, .45);
    for (let i = 0; i < tier + 2; i++) { const a = i * Math.PI * 2 / (tier + 2); const shard = gem(.12, i % 2 ? bright : glow, art); motions.push(t => { shard.position.set(Math.cos(a + t * .25) * 1.05, .12 + Math.sin(a + t * .25) * 1.05, Math.sin(a + t * .25) * .25); shard.rotation.y = t; }); }
    motions.push(t => { crystal.position.y = .12 + Math.sin(t) * .08; crystal.rotation.y = Math.sin(t * .6) * .3; });
  } else if (family === 'corrected_items') {
    const points = [[.24, -.94], [.42, -.8], [.58, -.45], [.55, -.05], [.36, .25], [.3, .52], [.38, .62], [.34, .67], [.25, .56], [.29, .23], [.48, -.06], [.49, -.43], [.34, -.75], [.2, -.83]].map(p => new T.Vector2(...p as [number, number]));
    mesh(new T.LatheGeometry(points, 48), enamel, art);
    for (let i = 0; i < 5; i++) { const a = i * Math.PI * 2 / 5 + .3; const crack = tube([[Math.cos(a) * .25, -.86, Math.sin(a) * .25], [Math.cos(a + .1) * .5, -.55, Math.sin(a + .1) * .5], [Math.cos(a - .14) * .57, -.2, Math.sin(a - .14) * .57], [Math.cos(a + .07) * .38, .23, Math.sin(a + .07) * .38], [Math.cos(a) * .31, .5, Math.sin(a) * .31]], .015 + tier * .003, art, bright); motions.push(t => { crack.scale.setScalar(1 + Math.sin(t * .8) * .007); }); }
    const shard = extrude([[-.13, 0], [.16, .05], [.08, .35], [-.1, .28]], .08, metal, art); shard.position.set(.34, .78, .1); motions.push(t => { shard.position.y = .78 + Math.sin(t * .8) * .13; shard.rotation.y = Math.sin(t * .5) * .6; glow.emissiveIntensity = .4 + Math.sin(t) * .15; });
    if (tier > 1) { const halo = ring(.79, .018, art, bright); halo.rotation.x = .5; motions.push(t => { halo.rotation.y = t * .12; }); }
  } else if (family === 'tournament_debut') {
    cylinder(.12, .3, .2, metal, -.87, art); tube([[-.45, -.95, 0], [-.45, 1.05, 0]], .035, art);
    const tip = gem(.12, metal, art, -.45, 1.16); tip.scale.y = 1.8;
    const cloth = new T.PlaneGeometry(1.18, 1.25, 16, 16); const flagMaterial = enamel.clone(); flagMaterial.side = T.DoubleSide; materials.push(flagMaterial);
    mesh(cloth, flagMaterial, art, .16, .35, .015);
    const positions = cloth.attributes.position; const original = new Float32Array(positions.array);
    motions.push(t => { for (let i = 0; i < positions.count; i++) { const x = original[i * 3]; positions.setZ(i, Math.sin(x * 5 - t * 1.8 + original[i * 3 + 1] * 1.5) * .1 * (x + .59)); } positions.needsUpdate = true; cloth.computeVertexNormals(); });
    const emblem = star(.24, art, bright); emblem.position.set(.15, .4, .17);
    tube([[-.45, .99, 0], [.78, .99, 0]], .025, art); for (let i = 0; i < tier; i++) { const jewel = gem(.07, bright, art, -.1 + i * .16, -.27, .06); jewel.scale.y = 1.7; }
  } else {
    const crown = new T.Group(); art.add(crown); crown.position.y = .1;
    const band = ring(.57, .11, crown); band.rotation.x = Math.PI / 2; band.position.y = -.25;
    for (let i = 0; i < 7; i++) { const a = i * Math.PI * 2 / 7; const point = new T.Group(); point.position.set(Math.sin(a) * .57, -.25, Math.cos(a) * .57); point.rotation.y = a; crown.add(point); extrude([[-.28, 0], [-.23, .31], [0, .84 + (i % 2) * .14], [.23, .31], [.28, 0]], .07, metal, point); gem(.09, enamel, point, 0, .24, .1); const jewel = gem(.085, glow, point, 0, .87 + (i % 2) * .14, .035); jewel.scale.y = 1.3; }
    cylinder(.45, .55, .14, dark, -.87, art);
    for (let i = 0; i < tier; i++) { const halo = ring(.87 + i * .1, .018, art, bright); halo.rotation.x = 1.2 + i * .2; halo.position.y = .1; motions.push(t => { halo.rotation.z = t * .13 * (i % 2 ? -1 : 1); }); }
    motions.push(t => { crown.position.y = .1 + Math.sin(t * .8) * .09; crown.rotation.y = Math.sin(t * .4) * .2; });
  }
  // Floating motes are geometry, so they occlude correctly behind each sculpture.
  const motes = new T.Group(); art.add(motes);
  for (let i = 0; i < tier + 2; i++) { const mote = gem(.025 + i % 2 * .012, bright, motes); const phase = i * 2.4; motions.push(t => { mote.position.set(Math.sin(phase + t * .15) * 1.02, -.6 + (Math.sin(phase + t * .25) + 1) * .9, Math.cos(phase + t * .15) * .55); }); }
  return { scene, camera, update(time, x, y) { root.rotation.y = -.24 + Math.sin(time * .35) * .09 + x * .32; root.rotation.x = y * .1; motions.forEach(fn => fn(time)); }, dispose() { const geometries = new Set<T.BufferGeometry>(); scene.traverse(node => { if (node instanceof T.Mesh) geometries.add(node.geometry); }); geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); } };
}
