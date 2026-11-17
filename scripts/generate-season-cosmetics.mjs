import { buildFrameArtwork } from './profile-frame-art.mjs';
import { fantasyDefs, fantasyEmblem, fantasyEmblemTier, fantasyScene } from './season-fantasy-art.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Original, code-native vector artwork. This file is the reproducible source for
// both installed asset copies and the shared, strictly allowlisted catalogue.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const themes = [
  ['solar', 'Solar Academy', 'Quyosh akademiyasi', '#ffb52e', '#ff635d', '#432466', ['Dawn Chaser','Tong izlovchisi','Sunwheel','Quyosh halqasi','Phoenix Halo','Qaqnus toji','Sunrise Circuit','Tong yo‘li','Golden Hour','Oltin lahza']],
  ['atlas', 'Atlas Guild', 'Atlas gildiyasi', '#62e2d2', '#f5c975', '#123e57', ['World Seeker','Dunyo izlovchisi','Compass Rose','Kompas guli','Voyager Crest','Sayyoh nishoni','Floating Atlas','Suzuvchi atlas','Uncharted Isles','Noma’lum orollar']],
  ['tide', 'Tidal Archives', 'Dengiz arxivlari', '#50dfff', '#7572fa', '#122b62', ['Wave Whisperer','To‘lqin bilimdoni','Coral Current','Marjon oqimi','Pearl Guardian','Marvarid qo‘riqchisi','Jellyfish Ballet','Meduzalar raqsi','Coral Kingdom','Marjon saltanati']],
  ['grove', 'Wildwood Wisdom', 'O‘rmon hikmati', '#b4e87b', '#ffc173', '#204a43', ['Grove Guardian','O‘rmon posboni','Leaf Weave','Barglar halqasi','Forest Spirit','O‘rmon ruhi','Lantern Grove','Chiroqlar bog‘i','Sky Gardens','Osmon bog‘lari']],
  ['cosmic', 'Celestial Academy', 'Koinot akademiyasi', '#ac9aff', '#73e3f1', '#252355', ['Star Navigator','Yulduz yo‘lboshchisi','Orbital Ring','Orbita halqasi','Comet Crown','Kometa toji','Planet Playground','Sayyoralar maydoni','Rocket Postcard','Raketa sayohati']],
  ['prism', 'Prism Academy', 'Prizma akademiyasi', '#f598ed', '#77e6ee', '#4b2779', ['Prism Prodigy','Prizma ustasi','Pixel Prism','Piksel prizmasi','Spectrum Halo','Ranglar toji','Crystal Arcade','Kristallar maydoni','Impossible Stairway','G‘aroyib zinapoya']],
  ['ember', 'Loreforge', 'Bilim ustaxonasi', '#ff995c', '#ffe995', '#502b43', ['Spark Keeper','Uchqun posboni','Molten Loop','Olov halqasi','Dragon Ember','Ajdar uchquni','Cloud Forge','Bulutlar ustaxonasi','Phoenix Flight','Qaqnus parvozi']],
  ['summit', 'Summit Scholars', 'Cho‘qqi bilimdonlari', '#99e6ff', '#f6cc91', '#263e62', ['Summit Seeker','Cho‘qqi izlovchisi','Alpine Badge','Tog‘ nishoni','Aurora Crest','Qutb yog‘dusi','Above the Clouds','Bulutlardan yuqorida','Aurora Basecamp','Yog‘duli qarorgoh']],
  ['oasis', 'Mirage Manuscripts', 'Sarob qo‘lyozmalari', '#ffd887', '#60dfc7', '#584062', ['Mirage Walker','Sarob sayyohi','Dune Ribbon','Qum tasmasi','Oasis Jewel','Voha gavhari','Desert Caravan','Sahro karvoni','Moonpool Palace','Oy nuri saroyi']],
  ['nocturne', 'Midnight Archive', 'Tungi kutubxona', '#bda6ff', '#ffda8b', '#222a50', ['Midnight Scholar','Tun bilimdoni','Moonlit Quill','Oy nuridagi qalam','Dreamkeeper','Orzular posboni','Flying Library','Uchuvchi kutubxona','Clockwork Dreams','Soatli orzular']],
].map(([id,en,uz,light,accent,dark,names]) => ({id,name:{en,uz},light,accent,dark,names}));
const esc = value => value.replaceAll('&','&amp;').replaceAll('<','&lt;');
const circle = (x,y,r,fill,extra='') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${extra}/>`;
const star = (x,y,r,fill) => `<path d="M${x} ${y-r}Q${x+2} ${y-2} ${x+r} ${y}Q${x+2} ${y+2} ${x} ${y+r}Q${x-2} ${y+2} ${x-r} ${y}Q${x-2} ${y-2} ${x} ${y-r}Z" fill="${fill}"/>`;
const group = (content,transform='',cls='') => `<g${transform?` transform="${transform}"`:''}${cls?` class="${cls}"`:''}>${content}</g>`;
const pathEl = (d,fill,extra='') => `<path d="${d}" fill="${fill}" ${extra}/>`;
function motif(t) {
 const a=t.light,b=t.accent;
 switch(t.id) {
 case 'solar': return circle(0,0,15,a)+Array.from({length:8},(_,i)=>group(pathEl('M-3-22 0-32 3-22Z',b),`rotate(${i*45})`)).join('');
 case 'atlas': return circle(0,0,24,'none',`stroke="${a}" stroke-width="3"`)+pathEl('M0-30 8-8 30 0 8 8 0 30-8 8-30 0-8-8Z',b)+pathEl('M0-20 0 0-7 7Z',t.dark);
 case 'tide': return pathEl('M-28 12C-20-23 15-29 23-8 9-17 0-4 9 2 23 7 32-1 32-1 26 29-19 31-28 12Z',a)+pathEl('M-25 16Q0 33 25 12Q2 23-25 16Z',b);
 case 'grove': return pathEl('M0 27C-37 2-30-25 0-12 30-25 37 2 0 27Z',a)+pathEl('M0 27 0-5M0 11-14-1M0 5 14-7','none',`stroke="${t.dark}" stroke-width="3" stroke-linecap="round"`);
 case 'cosmic': return group(circle(0,0,19,a)+`<ellipse rx="35" ry="9" fill="none" stroke="${b}" stroke-width="6"/>`, 'rotate(-28)')+star(25,-25,7,'#fff7de');
 case 'prism': return pathEl('M0-30 28-9 18 24-18 24-28-9Z',a)+pathEl('M0-30 0 8 28-9Z',b)+pathEl('M0 8 18 24-18 24Z','#fff2d8')+pathEl('M-28-9 0 8-18 24Z',t.dark);
 case 'ember': return pathEl('M0-33C7-5 33-4 22 21 12 40-29 29-23 7-17-7-5-10 0-33Z',b)+pathEl('M-1-9C-1 9 17 12 9 26-12 30-16 11-1-9Z',a);
 case 'summit': return pathEl('M-34 26-4-30 33 26Z',a)+pathEl('M-4-30 10-7 0-11-7-3-14-11Z','#fff8e8')+pathEl('M-4-30 33 26 4 26Z',b);
 case 'oasis': return pathEl('M-4 29Q7 3 0-19','none',`stroke="${b}" stroke-width="7"`)+pathEl('M0-17C-22-34-34-17-31-9-14-19-5-12 0-17M0-17C17-36 35-21 33-11 13-21 6-11 0-17M0-17Q-20-7-17 7-5-7 0-17M0-17Q24-9 23 6 6-8 0-17',a);
 default: return pathEl('M18-28C-28-21-24 22 17 26-5 37-34 18-29-8-25-29-2-39 18-28Z',a)+star(12,-4,16,b)+star(28,-25,5,'#fff8e8');
 }
}
function defs(t,w,h) { return `<defs><linearGradient id="sky" x2=".75" y2="1"><stop stop-color="${t.dark}"/><stop offset="1" stop-color="${t.accent}"/></linearGradient><linearGradient id="metal" x2=".6" y2="1"><stop stop-color="#fff4d7"/><stop offset=".2" stop-color="${t.accent}"/><stop offset=".39" stop-color="${t.dark}"/><stop offset=".46" stop-color="#fff3cd"/><stop offset=".58" stop-color="${t.light}"/><stop offset=".8" stop-color="${t.accent}"/><stop offset="1" stop-color="${t.dark}"/></linearGradient><radialGradient id="glow"><stop stop-color="${t.light}" stop-opacity=".55"/><stop offset="1" stop-color="${t.light}" stop-opacity="0"/></radialGradient><mask id="hole"><path d="M0 0H${w}V${h}H0Z" fill="white"/><circle cx="160" cy="160" r="115" fill="black"/></mask>${fantasyDefs(t)}</defs>`; }
function svg(t,name,body,w=320,h=320) {
 return `<svg xmlns="http://www.w3.org/2000/svg" id="motion" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none"><title>${esc(name)}</title>${defs(t,w,h)}<style>.float,.orbit,.glint{transform-box:fill-box;transform-origin:center}@media(prefers-reduced-motion:no-preference){svg:target .float{animation:drift 3.6s ease-in-out 2}svg:target .orbit{animation:orbit 9s ease-in-out 1}svg:target .glint{animation:glint 2.4s ease-in-out 3}}@keyframes drift{50%{transform:translateY(-5px)}}@keyframes orbit{50%{transform:rotate(12deg)}}@keyframes glint{50%{opacity:.38}}</style>${body}</svg>\n`;
}
const emblemNames = {
 solar: ['Radiant Scribe','Nurli kotib','Solar Luminary','Quyosh dahosi'],
 atlas: ['Master Cartographer','Mohir xaritashunos','Worldweaver','Olam bunyodkori'],
 tide: ['Abyssal Archivist','Tubanlik arxivchisi','Leviathan Sage','Dengiz donishmandi'],
 grove: ['Seed of Knowledge','Bilim niholi','Verdant Oracle','O‘rmon donishmandi'],
 cosmic: ['Astral Scholar','Koinot bilimdoni','Celestial Polymath','Koinot allomasi'],
 prism: ['Light Alchemist','Nur alkimyogari','Infinite Geometer','Cheksizlik handasashunosi'],
 ember: ['Runesmith','Bitiklar ustasi','Phoenix Loremaster','Qaqnus bilimdoni'],
 summit: ['Horizon Astronomer','Ufq astronomi','Skybound Sage','Osmon donishmandi'],
 oasis: ['Sands of Wisdom','Hikmat qumlari','Mirage Oracle','Sarob donishmandi'],
 nocturne: ['Owl of Athena','Afina boyqushi','Keeper of Eternity','Abadiyat posboni'],
};
const tiers = [{id:'apprentice',name:{en:'Apprentice',uz:'Shogird'}},{id:'scholar',name:{en:'Scholar',uz:'Bilimdon'}},{id:'luminary',name:{en:'Luminary',uz:'Alloma'}}];
const catalogue=[];
for(const t of themes) for(let index=0;index<7;index++) {
 const kind=index===0||index>4?'title':index<3?'frame':'cover', suffix=['title','frame','crest','vista','realm','scholar','luminary'][index];
 const tier=kind==='title'?(index===0?'apprentice':index===5?'scholar':'luminary'):null;
 const id=`season_${t.id}_${suffix}`, name=index<5?{en:t.names[index*2],uz:t.names[index*2+1]}:{en:emblemNames[t.id][(index-5)*2],uz:emblemNames[t.id][(index-5)*2+1]};
 const asset=`/assets/seasons/${id}.svg`;
 const body=kind==='title'?(index===0?fantasyEmblem(t,motif):fantasyEmblemTier(t,tier)):kind==='frame'?'':fantasyScene(t,index-3,motif);
 const content=kind==='frame'?buildFrameArtwork(id):svg(t,name.en,body,kind==='cover'?1200:320,kind==='cover'?480:320);
 if(kind!=='frame') for(const app of ['client','admin']) {const dir=path.join(root,app,'public/assets/seasons');fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,id+'.svg'),content);}
 catalogue.push({id,version:1,kind,theme:t.id,tier,name,description:{en:`${name.en} — a permanent ${t.name.en} ${tier ? tier + ' ' : ''}season ${kind==='title'?'title and emblem':kind==='frame'?'avatar frame':'profile cover'}.`,uz:`${name.uz} — ${t.name.uz} mavsumining doimiy ${kind==='title'?'unvoni va nishoni':kind==='frame'?'avatar ramkasi':'profil muqovasi'}.`},asset});
}
const header=`// Generated by scripts/generate-season-cosmetics.mjs. No remote assets or arbitrary paths.\nexport type SeasonCosmeticKind = 'title' | 'frame' | 'cover';\nexport interface InstalledSeasonCosmetic { id: string; version: number; kind: SeasonCosmeticKind; theme: string; tier: 'apprentice' | 'scholar' | 'luminary' | null; name: {en:string;uz:string}; description: {en:string;uz:string}; asset: string }\n`;
const helpers=`\nexport function seasonCosmeticById(id: string | null | undefined): InstalledSeasonCosmetic | undefined { return SEASON_COSMETICS.find(item => item.id === id); }\nexport function seasonCosmeticByAsset(asset: string | null | undefined): InstalledSeasonCosmetic | undefined { return SEASON_COSMETICS.find(item => item.asset === asset); }\nexport function seasonCosmeticDefinition(item: InstalledSeasonCosmetic) { return { id: item.id, version: item.version, kind: item.kind, name: {...item.name}, description: {...item.description}, asset: item.asset }; }\n`;
fs.writeFileSync(path.join(root,'server/src/shared/season-cosmetics.ts'),header+`export const SEASON_EMBLEM_TIERS = ${JSON.stringify(tiers,null,2)};\nexport const SEASON_COSMETIC_THEMES = ${JSON.stringify(themes.map(({id,name})=>({id,name})),null,2)};\nexport const SEASON_COSMETICS: readonly InstalledSeasonCosmetic[] = ${JSON.stringify(catalogue,null,2)};\n`+helpers);
console.log(`Generated ${catalogue.length} original SVG cosmetics in ${themes.length} themes for player and admin.`);
