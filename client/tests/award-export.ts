import * as T from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createAwardScene } from '../src/components/progression/awardScene';
const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setSize(512, 512); renderer.setClearColor(0, 0); renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);
const pmrem = new T.PMREMGenerator(renderer), room = new RoomEnvironment();
const environment = pmrem.fromScene(room, .04); room.dispose(); pmrem.dispose();
Object.assign(window, { renderAward(family: string, tier: number) { const model = createAwardScene(family, tier, environment.texture); model.update(0, 0, 0); renderer.render(model.scene, model.camera); const png = renderer.domElement.toDataURL('image/png'); model.dispose(); return png; } });
