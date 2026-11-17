/** Original vector frame collection. A 320px canvas, 168px open portrait, bounded ornaments. */
const palettes = {
 coral:['#fff1ce','#e5896f','#71383c','#ff9e9e'], laurel:['#fff6c4','#c6a357','#3b5439','#aada76'],
 silver:['#ffffff','#adbed3','#384d72','#a4e8ff'], gold:['#fff7cd','#d5a24f','#633948','#ff8477'],
 bronze:['#ffe9b2','#c8874e','#553438','#ffb56c'], astral:['#f7eaff','#a494d7','#35325d','#bdb2ff'],
 ice:['#f5ffff','#98ccdf','#355677','#8eefff'], violet:['#ffe4ff','#ae86d0','#503563','#e29fff'],
 forest:['#f4f4bc','#9ab875','#365845','#b9ed92'], lotus:['#fff7e6','#d4a793','#6e4b63','#ffb7da'],
 solar:['#fff9c8','#e7b14c','#873c38','#ffb966'], eclipse:['#eee1ff','#ad83be','#3a3154','#dda1ff'],
 atlas:['#fff1c0','#ccab64','#315f68','#76e4d9'], tide:['#ecfffa','#85bccb','#355788','#91f1e6'],
 prism:['#fff0ff','#bba3e1','#5a457d','#eda1ff'], ember:['#fff1ba','#d69a54','#703948','#ff956f'],
 oasis:['#fff3c2','#cea369','#5a5268','#7de6c2'], night:['#fff5cf','#b6a2ce','#343c69','#d2b0ff'],
};
const entries = [
 ['coral_outline','Coral Outline','coral','coral'],['laurel','Laurel','laurel','laurel'],['scholar','Scholar','silver','scholar'],['centennial','Centennial','gold','centennial'],
 ['engraved_bronze','Engraved Bronze','bronze','armour'],['silver_quill','Silver Quill','silver','quill'],['laurel_crest','Laurel Crest','laurel','laurelCrest'],['champion_crown','Champion’s Crown','gold','crown'],['astrolabe','Astrolabe','atlas','astrolabe'],['orbiting_stars','Orbiting Stars','astral','stars'],['prism','Prism','ice','crystal'],['amethyst_spires','Amethyst Spires','violet','spires'],['living_branches','Living Branches','forest','branches'],['lotus','Lotus','lotus','lotus'],['solar_halo','Solar Halo','solar','sun'],['eclipse_crown','Eclipse Crown','eclipse','eclipse'],
 ['season_solar_frame','Sunwheel','solar','sunwheel'],['season_solar_crest','Phoenix Halo','solar','phoenix'],
 ['season_atlas_frame','Compass Rose','atlas','compass'],['season_atlas_crest','Voyager Crest','atlas','voyager'],
 ['season_tide_frame','Coral Current','tide','reef'],['season_tide_crest','Pearl Guardian','tide','pearl'],
 ['season_grove_frame','Leaf Weave','forest','weave'],['season_grove_crest','Forest Spirit','forest','spirit'],
 ['season_cosmic_frame','Orbital Ring','astral','orbits'],['season_cosmic_crest','Comet Crown','astral','comet'],
 ['season_prism_frame','Pixel Prism','prism','pixels'],['season_prism_crest','Spectrum Halo','prism','spectrum'],
 ['season_ember_frame','Molten Loop','ember','molten'],['season_ember_crest','Dragon Ember','ember','dragon'],
 ['season_summit_frame','Alpine Badge','ice','alpine'],['season_summit_crest','Aurora Crest','ice','aurora'],
 ['season_oasis_frame','Dune Ribbon','oasis','dunes'],['season_oasis_crest','Oasis Jewel','oasis','jewel'],
 ['season_nocturne_frame','Moonlit Quill','night','moonQuill'],['season_nocturne_crest','Dreamkeeper','night','dream'],
];
export const FRAME_DESIGNS = entries.map(([id,name,palette,motif])=>({id,name,palette,motif,asset:`/assets/${id.startsWith('season_')?'seasons':'progression'}/${id}.svg`}));
const p = (d,fill='url(#metal)',stroke='var(--dark)',width=1,extra='')=>`<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" ${extra}/>`;
const c = (x,y,r,fill='none',stroke='url(#metal)',width=1,extra='')=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" ${extra}/>`;
const g = (art,transform='',cls='')=>`<g${transform?` transform="${transform}"`:''}${cls?` class="${cls}"`:''}>${art}</g>`;
const repeat = (n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join('');
const mirror = art => g(art)+g(art,'scale(-1 1)');
const star = (x,y,r=7)=>p(`M${x} ${y-r}q1 ${r-1} ${r} ${r}q${1-r} 1 ${-r} ${r}q-1 ${1-r} ${-r} ${-r}q${r-1}-1 ${r}-${r}Z`,'var(--light)','var(--mid)',.5);
const gem = (x,y,w=9,h=16)=>g(p(`M0 ${-h} ${w} ${-h*.3} ${w*.8} ${h*.6} 0 ${h} ${-w*.8} ${h*.6} ${-w} ${-h*.3}Z`,'url(#gem)','var(--light)',.8)+p(`M0 ${-h} 0 ${h} ${-w} ${-h*.3}Z`,'#fff','none',0,'opacity=".3"')+p(`M0 ${-h} ${w} ${-h*.3} 0 ${-h*.12}Z`,'#fff','none',0,'opacity=".65"')+p(`M0 ${-h*.12} ${w} ${-h*.3} ${w*.8} ${h*.6} 0 ${h}Z`,'var(--dark)','none',0,'opacity=".22"'),`translate(${x} ${y})`);
const leaf = (s=1)=>g(p('M0 0C-15-10-19-25-8-38 7-31 17-12 0 0Z','url(#leaf)')+p('M0-1-8-33M-3-14-11-18M-5-23 1-29','none','var(--light)',.8),`scale(${s})`);
function laurel(dense=false){return mirror(p('M-12 103C69 114 113 43 91-55','none','url(#metal)',4)+repeat(dense?9:7,i=>{const a=(23+i*17)*Math.PI/180,x=100*Math.sin(a),y=100*Math.cos(a);return g(leaf(.76),`translate(${x} ${y}) rotate(${-35-i*17})`)+g(leaf(.63),`translate(${x-4} ${y-5}) rotate(${-122-i*17})`);}));}
function wings(fire=false){return mirror(p('M10 100C70 98 101 60 99 0Q94-50 135-108C125-65 146-19 115 39Q107 91 43 115Z')+repeat(7,i=>p(`M${96-i*6} ${-30+i*18}Q${132-i*3} ${-45+i*16} ${139-i*2} ${-91+i*20}Q${151-i*4} ${-22+i*22} ${93-i*7} ${56+i*9}Z`,fire?'url(#gem)':'url(#metal)','var(--dark)',1))+p('M21 102Q119 77 134-89','none','var(--light)',1.4));}
function crown(dark=false){return p('M-61-86-74-124-39-112-34-141-13-119 0-148 13-119 34-141 39-112 74-124 61-86Q0-102-61-86Z',dark?'var(--dark)':'url(#metal)','var(--mid)',1.5)+p('M-58-99-66-116-35-103-30-128-11-107 0-135 11-107 30-128 35-103 66-116 58-99','none','var(--light)',1.3)+[-42,0,42].map(x=>gem(x,x? -104:-111,x?6:10,x?9:17)).join('');}
function crystals(tall=false){return [-65,-36,0,36,65,145,180,215].map((a,i)=>g(gem(0,-111, i===2?12:8,(i===2?(tall?39:31):19+(i%2)*9)),`rotate(${a})`)).join('');}
function flames(n=12){return repeat(n,i=>g(p('M-10-91C-35-112-8-121-20-145 5-130-1-118 11-127 22-109 12-98 4-91Z','url(#gem)','var(--mid)',.8)+p('M-6-98Q-16-115-12-128 0-114 6-101','none','var(--light)',1.2),`rotate(${i*360/n})`));}
function lotus(y=-100,flip=1){return g([-65,-35,0,35,65].map((a,i)=>g(p('M0 8C-23-5-19-29 0-45 19-29 23-5 0 8Z',i%2?'url(#metal)':'url(#gem)','var(--light)',.7)+p('M0 7V-35','none','var(--light)',.8),`rotate(${a})`)).join('')+gem(0,0,7,11),`translate(0 ${y}) scale(1 ${flip})`);}
function coral(){return mirror(p('M26 98Q107 91 108 19Q109-20 122-45M106 38Q132 19 131-7M110 6Q86-12 93-35M118-31Q137-37 136-60M104 55Q128 53 138 31M91 77Q92 55 83 47','none','url(#gem)',7)+p('M27 98Q105 90 108 20Q108-19 122-45','none','var(--light)',1.3)+[[-1,0],[1,1]].map((_,i)=>c(132-i*39,-10-i*25,3,'var(--light)','none')).join(''));}
function compass(){return repeat(8,i=>g(p(i%2?'M0-131 6-102 0-107-6-102Z':'M0-149 14-105 0-111-14-105Z')+p(i%2?'M0-131 0-107-6-102Z':'M0-149 0-111-14-105Z','var(--light)','none'),`rotate(${i*45})`))+c(0,0,111,'none','var(--mid)',2)+repeat(48,i=>g(p(`M0-106v${i%4?3:6}`,'none','var(--light)',i%4?.8:1.6),`rotate(${i*7.5})`));}
function moon(x,y,r=21){return g(p(`M${r*.6} ${-r*.94}A${r} ${r} 0 1 0 ${r*.6} ${r*.94}A${r*.84} ${r*.84} 0 0 1 ${r*.6} ${-r*.94}Z`,'url(#metal)','var(--light)',.8),`translate(${x} ${y}) rotate(-20)`);}
function scrolls(){return mirror(p('M16 101C52 130 92 111 83 93M49 112Q111 130 119 65C127 40 145 38 142 64 137 88 116 91 109 77M111 43Q133 29 122 4Q115-13 128-25M79-62Q98-100 124-75C142-57 119-37 109-56','none','url(#metal)',3)+p('M37 108Q85 126 103 92M115 54Q137 42 136 61','none','var(--light)',.8));}
function book(){return g(p('M-29-10Q-13-18 0-7 13-18 29-10L26 12Q12 6 0 17-12 6-26 12Z','url(#metal)','var(--dark)',1.3)+p('M0-7v24M-23-5-7-2M-22 1-7 4M7-2 23-5M7 4 22 1','none','var(--dark)',1), 'translate(0 107)');}
function gear(x,y,r=21){return g(g(repeat(12,i=>g(p(`M-3 ${-r-4}h6v8h-6Z`),`rotate(${i*30})`))+c(0,0,r,'var(--dark)','url(#metal)',5)+c(0,0,r-8,'none','var(--mid)',1)+repeat(6,i=>g(p(`M0-4v${9-r}`,'none','url(#metal)',3),`rotate(${i*60})`))+gem(0,0,4,6),'','turn'),`translate(${x} ${y})`);}
function motifArt(k){
 switch(k){
 case 'coral':return coral()+lotus(-98)+c(0,106,10,'url(#pearl)','var(--light)',1);
 case 'laurel':return laurel()+gem(0,108,11,18)+p('M-24-95Q0-118 24-95','none','url(#metal)',4);
 case 'scholar':return mirror(g(p('M0 36Q-17-18 16-61 39-13 0 36Z')+p('M0 35 16-53M5 10 23-9M9-10-1-22','none','var(--light)',1.5),'translate(99 -16) rotate(18)'))+book()+moon(0,-110,19);
 case 'centennial':return scrolls()+crown()+lotus(108,-1);
 case 'armour':return repeat(12,i=>g(p('M-20-92-17-108 0-117 17-108 20-92 0-98Z')+p('m-12-106 12-6 12 6-12 3Z','var(--light)','none')+gem(0,-102,3,4),`rotate(${i*30})`))+g(flames(1),'translate(0 -1)')+gem(0,-101,10,18);
 case 'quill':return wings()+gem(0,112,10,19)+star(0,-106,14);
 case 'laurelCrest':return laurel(true)+crown()+p('M-34 99-46 129-19 121 0 139 19 121 46 129 34 99Z')+gem(0,115,10,17);
 case 'crown':return scrolls()+crown()+p('M-24 99 0 94 24 99 17 128 0 145-17 128Z')+gem(0,118,10,20);
 case 'astrolabe':return compass()+g('<ellipse rx="146" ry="105" fill="none" stroke="url(#metal)" stroke-width="3"/>','rotate(-25)')+gem(0,-114,7,13);
 case 'stars':return g('<ellipse rx="145" ry="109" fill="none" stroke="url(#metal)" stroke-width="3"/>','rotate(-28)')+[[98,-98,23],[-114,69,19],[-53,-109,13],[59,109,15],[-130,-26,9]].map(a=>star(...a)).join('')+gem(0,108,9,18);
 case 'crystal':return crystals()+mirror(p('M99-49 122-24 118 20 103 46 97 22 106-11Z','url(#gem)','var(--light)',1));
 case 'spires':return crystals(true)+scrolls()+gem(0,118,13,27);
 case 'branches':case 'spirit':return mirror(p('M10 107Q111 124 108 21C119-21 99-52 108-102M108 19Q141-1 129-35M106-34Q80-58 81-91M108-67Q138-77 130-106','none','url(#metal)',k==='spirit'?9:6)+repeat(6,i=>g(leaf(.67),`translate(${104+(i%2)*14} ${69-i*29}) rotate(${60-i*21})`)))+(k==='spirit'?moon(0,-115,23)+lotus(107,-1):gem(0,-104,9,17)+gem(0,110,9,17));
 case 'lotus':return lotus()+lotus(104,-1)+mirror(p('M70 71Q136 42 104-24Q94-46 109-62','none','url(#metal)',4)+g(leaf(.7),'translate(110 10) rotate(60)'));
 case 'sun':return flames(16)+star(0,-111,18)+gem(0,111,11,22);
 case 'eclipse':return scrolls()+crown(true)+moon(0,-119,23)+gem(0,118,12,25);
 case 'sunwheel':return repeat(16,i=>g(p('M-6-101 0-146 6-101Z','url(#gem)','var(--mid)',.8)+p('M0-108v-28','none','var(--light)',1),`rotate(${i*22.5})`))+c(0,0,111,'none','url(#metal)',4)+repeat(8,i=>g(gem(0,-111,5,8),`rotate(${i*45})`));
 case 'phoenix':return wings(true)+p('M-27-96-11-116-3-137 6-144 11-134 24-130 10-126 21-105 35-94 0-104Z','url(#gem)','var(--light)',.8)+gem(0,115,12,25)+star(1,-136,3);
 case 'compass':return compass()+gem(0,108,8,14);
 case 'voyager':return scrolls()+compass()+g(p('M-29-1 0-31 29-1 0 30Z')+c(0,0,16,'url(#gem)','var(--light)',1)+p('M-15 0h30M0-16q-12 16 0 32 12-16 0-32','none','var(--light)',.8),'translate(0 -110) scale(.8)');
 case 'reef':return coral()+mirror(p('M5 109Q49 134 87 108Q59 127 39 114','none','url(#metal)',5))+repeat(5,i=>c(-24+i*12,-103-Math.sin(i*.8)*6,3+i%2,'url(#pearl)','var(--light)',.5));
 case 'pearl':return scrolls()+g(repeat(7,i=>g(p('M0 7Q-16-15-5-35 0-39 5-35 16-15 0 7Z','url(#metal)','var(--mid)',.8),`rotate(${-66+i*22})`))+c(0,-1,12,'url(#pearl)','var(--light)',1),'translate(0 -102)')+c(0,113,14,'url(#pearl)','var(--light)',1)+coral();
 case 'weave':return laurel(true)+mirror(p('M14 104Q116 109 111 9Q91-41 101-68M17 114Q135 100 120 11Q99-49 106-83','none','url(#metal)',3))+lotus(-99);
 case 'orbits':return [25,-25].map(a=>g('<ellipse rx="146" ry="105" fill="none" stroke="url(#metal)" stroke-width="2.6"/>',`rotate(${a})`)).join('')+g(c(114,31,13,'url(#gem)','var(--light)',.7)+p('M94 40Q119 49 135 28','none','var(--mid)',3),'','float')+star(-111,-66,19)+gem(0,-107,8,18);
 case 'comet':return crown()+mirror(p('M19 103Q129 119 137-5Q122 63 77 66Q116 35 115-7','none','url(#metal)',5))+star(-115,-67,22)+star(112,61,17)+gem(0,115,12,24);
 case 'pixels':return repeat(20,i=>g(g(p('M-8-8H8V8H-8Z','url(#gem)','var(--light)',1)+p('M-8-8 8 8M8-8-8 8','none','var(--light)',.6),`translate(0 ${-108-(i%3)*8}) rotate(45)`),`rotate(${i*18})`))+crystals();
 case 'spectrum':return repeat(12,i=>g(g(gem(0,-112,12,29),'',i%3===0?'float':''),`rotate(${i*30})`))+c(0,0,106,'none','var(--light)',.8);
 case 'molten':return flames(10)+repeat(10,i=>g(p('M-23-92-16-105 0-112 17-103 23-92 0-96Z','var(--dark)','var(--mid)',1.8)+p('M-15-102-7-99-2-107 7-100 15-102','none','var(--energy)',1.7),`rotate(${i*36})`));
 case 'dragon':return mirror(p('M7 111Q80 133 118 67Q141 24 115-42L137-91 109-76 106-116 84-91 97-47Q115 13 94 55L113 28 107 72 88 65Q65 106 7 111Z','url(#gem)','var(--dark)',1.5)+p('M108-61 98-79 105-91 116-84 109-77 116-69 108-61Z')+p('M27 113Q100 105 111 45','none','var(--light)',1.8)+c(107,-80,2,'var(--light)','none'))+crown(true)+gem(0,116,12,22);
 case 'alpine':return mirror(p('M65-76 86-130 115-83 127-112 145-40 124-46 119-13 102-37Z','url(#gem)','var(--light)',.8)+p('M86-130 96-108 86-114 79-105Z','var(--light)','none'))+gem(0,-108,10,24)+gem(0,114,9,21)+repeat(4,i=>g(star(0,-117,12),`rotate(${i*90+45})`));
 case 'aurora':return crystals()+mirror(p('M30 109Q140 93 122-22Q106-77 134-105Q92-77 106-31Q139 69 30 109Z','url(#gem)','var(--light)',1))+lotus(-100)+star(0,118,18);
 case 'dunes':return mirror(p('M15 104Q102 132 133 61Q143 39 138 2 126 59 98 74Q121 27 108-22Q93-55 109-86 77-60 101-11Q118 55 65 79Z','url(#metal)','var(--dark)',1)+p('M43 103Q120 90 128 46','none','var(--light)',1.5))+moon(0,-111,22)+gem(0,111,10,18);
 case 'jewel':return scrolls()+g(gem(0,0,23,39),'translate(0 -111)')+mirror(gem(111,0,12,23))+lotus(107,-1);
 case 'moonQuill':return wings()+moon(0,-112,26)+book()+star(49,-107,9);
 case 'dream':return scrolls()+moon(0,-115,28)+gear(-111,-15,21)+gear(111,-15,21)+gear(0,112,25)+star(-65,-104,10)+star(65,-104,10);
 default:throw new Error('Unknown frame motif: '+k);
 }
}
export function buildFrameArtwork(id,name){
 const design=FRAME_DESIGNS.find(d=>d.id===id);if(!design)throw new Error('Unknown frame '+id);
 const [light,mid,dark,energy]=palettes[design.palette];
 const ring=c(0,0,91,'none',dark,16)+c(0,0,92,'none','url(#metal)',12)+c(0,0,85,'none',light,1.4)+c(0,0,99,'none',mid,1.5)+repeat(36,i=>g(p('M-1-94 0-97 1-94 0-91Z',i%3?dark:light,'none'),`rotate(${i*10})`));
 const shine=repeat(9,i=>{const a=(i*137.5+13)*Math.PI/180,r=118+(i%3)*9;return g(star(Math.round(Math.cos(a)*r),Math.round(Math.sin(a)*r),i%3===0?5:3),'','spark spark-'+i%3);});
 const aura=c(0,0,146,'url(#aura)','none',0);
 return `<svg xmlns="http://www.w3.org/2000/svg" id="motion" width="320" height="320" viewBox="0 0 320 320" fill="none" stroke-linejoin="round" stroke-linecap="round" style="--light:${light};--mid:${mid};--dark:${dark};--energy:${energy}"><title>${(name||design.name).replaceAll('&','&amp;').replaceAll('<','&lt;')}</title><defs><linearGradient id="metal" x1=".1" y1="0" x2=".8" y2="1"><stop stop-color="${light}"/><stop offset=".19" stop-color="${mid}"/><stop offset=".37" stop-color="${light}"/><stop offset=".47" stop-color="${dark}"/><stop offset=".52" stop-color="${mid}"/><stop offset=".71" stop-color="${light}"/><stop offset="1" stop-color="${mid}"/></linearGradient><linearGradient id="gem" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${light}"/><stop offset=".34" stop-color="${energy}"/><stop offset="1" stop-color="${dark}"/></linearGradient><linearGradient id="leaf" x2="1" y2="1"><stop stop-color="${light}"/><stop offset=".4" stop-color="${energy}"/><stop offset="1" stop-color="${mid}"/></linearGradient><radialGradient id="pearl" cx=".3" cy=".25"><stop stop-color="#fff"/><stop offset=".35" stop-color="${light}"/><stop offset=".75" stop-color="${energy}"/><stop offset="1" stop-color="${dark}"/></radialGradient><radialGradient id="aura"><stop offset=".56" stop-color="${energy}" stop-opacity="0"/><stop offset=".72" stop-color="${energy}" stop-opacity=".17"/><stop offset="1" stop-color="${energy}" stop-opacity="0"/></radialGradient><mask id="aperture"><path d="M0 0H320V320H0Z" fill="white"/><circle cx="160" cy="160" r="84" fill="black"/></mask></defs><style>.spark{opacity:.65}.spark-1{opacity:.25}.turn{transform-box:fill-box;transform-origin:center}@media(prefers-reduced-motion:no-preference){svg:target .spark{animation:twinkle 3.6s ease-in-out infinite}svg:target .spark-1{animation-delay:-1.2s}svg:target .spark-2{animation-delay:-2.4s}svg:target .halo{animation:breathe 5s ease-in-out infinite}svg:target .orbit{animation:orbit 24s linear infinite;transform-origin:0 0}svg:target .float{animation:drift 4s ease-in-out infinite}svg:target .turn{animation:orbit 36s linear infinite}}@keyframes twinkle{50%{opacity:1}0%,100%{opacity:.18}}@keyframes breathe{50%{opacity:.4}}@keyframes orbit{to{transform:rotate(360deg)}}@keyframes drift{50%{transform:translateY(-3px)}}</style><g mask="url(#aperture)"><g transform="translate(160 160)">${g(aura,'','halo')}${ring}${motifArt(design.motif)}${g(c(0,0,87,'none',light,1,'stroke-dasharray="16 120 4 90" stroke-linecap="round"'),'','orbit')}${shine}</g></g></svg>\n`;
}
