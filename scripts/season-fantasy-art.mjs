// Original vector illustrations: layered metal, enamel, parchment and gemstones.
// Every world supplies its own silhouettes; no raster images, fonts or remote resources.
const P = (d, fill = 'url(#metal)', stroke = '#182030', width = 1.2, extra = '') => `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round" ${extra}/>`;
// Motion lives on a nested group so CSS never replaces the object's placement.
const G = (body, transform = '', cls = '') => `<g transform="${transform}">${cls ? `<g class="${cls}">${body}</g>` : body}</g>`;
const C = (x,y,r,fill,stroke='none',width=1) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
const E = (x,y,rx,ry,fill,stroke='none',width=1,extra='') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" ${extra}/>`;
const S = (x,y,r,fill='#fff2c9') => P(`M${x} ${y-r} ${x+2} ${y-2} ${x+r} ${y} ${x+2} ${y+2} ${x} ${y+r} ${x-2} ${y+2} ${x-r} ${y} ${x-2} ${y-2}Z`,fill,'none');
const mirror = body => [-1,1].map(side=>G(body,`translate(160 160) scale(${side} 1)`)).join('');
const repeat = (n,fn) => Array.from({length:n},(_,i)=>fn(i)).join('');

export function fantasyDefs(t) {
 const skies={solar:['#54295c','#d16e59'],atlas:['#123653','#328e94'],tide:['#102f69','#17798e'],grove:['#153f45','#527447'],cosmic:['#222957','#69448d'],prism:['#392e79','#994c92'],ember:['#622739','#b65346'],summit:['#24476d','#71adb0'],oasis:['#623967','#d19b6c'],nocturne:['#22254e','#525187']}[t.id];
 return `<linearGradient id="sceneSky" x2=".25" y2="1"><stop stop-color="${skies[0]}"/><stop offset="1" stop-color="${skies[1]}"/></linearGradient><linearGradient id="shadowMetal" x2=".8" y2="1"><stop stop-color="${t.accent}"/><stop offset=".25" stop-color="${t.dark}"/><stop offset=".52" stop-color="#111a29"/><stop offset=".7" stop-color="${t.accent}"/><stop offset="1" stop-color="#111622"/></linearGradient>
 <linearGradient id="enamel" x2=".2" y2="1"><stop stop-color="${t.light}"/><stop offset=".35" stop-color="${t.accent}"/><stop offset="1" stop-color="${t.dark}"/></linearGradient>
 <linearGradient id="parchment" x2=".2" y2="1"><stop stop-color="#fff3c9"/><stop offset=".5" stop-color="#e0c08c"/><stop offset="1" stop-color="#ac8053"/></linearGradient>
 <linearGradient id="ink" x2=".7" y2="1"><stop stop-color="${t.dark}"/><stop offset="1" stop-color="#0b1423"/></linearGradient>
 <linearGradient id="water" x2="0" y2="1"><stop stop-color="${t.light}" stop-opacity=".1"/><stop offset=".55" stop-color="${t.light}" stop-opacity=".32"/><stop offset="1" stop-color="${t.dark}"/></linearGradient>
 <radialGradient id="pearl" cx=".34" cy=".25"><stop stop-color="#ffffee"/><stop offset=".35" stop-color="${t.light}"/><stop offset="1" stop-color="${t.dark}"/></radialGradient>
 <radialGradient id="vignette" r=".78"><stop offset=".35" stop-color="#061120" stop-opacity="0"/><stop offset="1" stop-color="#061120" stop-opacity=".65"/></radialGradient>
 <filter id="bloom" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="3"/></filter>`;
}

function gem(x,y,w,h,t) {
 return G(P(`M0 ${-h} ${w} ${-h*.27} ${w*.65} ${h*.58} 0 ${h} ${-w*.65} ${h*.58} ${-w} ${-h*.27}Z`,'url(#enamel)',t.light,.8)
  +P(`M0 ${-h} 0 ${h} ${-w*.65} ${h*.58} ${-w} ${-h*.27}Z`,t.light,'none')
  +P(`M0 ${-h} ${w} ${-h*.27} 0 0Z`,'#fff2cb','none')
  +P(`M0 0 ${w} ${-h*.27} ${w*.65} ${h*.58} 0 ${h}Z`,t.accent,'none'),`translate(${x} ${y})`);
}

function book(t,open=true) {
 if (!open) return P('M-31-39 30-30 35 35-28 44-34-27Z',t.dark,t.light,2)+P('M-23-30 23-24 27 27-21 35Z','url(#parchment)',t.accent,1)
  +P('M-27-31-27 39M-15-11 16-14M-14-1 17-5M-14 10 17 6','none',t.dark,2)+gem(1,-2,8,11,t);
 return P('M-59-23Q-28-40 0-17 28-40 59-23V35Q26 17 0 43-26 17-59 35Z',t.dark,t.light,2)
  +P('M-53-28Q-24-40 0-19 24-40 53-28V27Q24 15 0 36-24 15-53 27Z','url(#parchment)',t.accent,.9)
  +P('M0-16V35M-44-15Q-24-22-11-10M-44-4Q-24-11-11 1M-44 7Q-24 0-11 12M11-10Q24-22 44-15M11 1Q24-11 44-4M11 12Q24 0 44 7','none','#8c694d',1.8)
  +P('M0 36-7 43 0 48 7 43Z','url(#metal)',t.dark,.7);
}
function quill(t) {return P('M0 51C-10 22-39-8-4-53 8-68 29-77 40-72 14-47 24-15 6 9Z','url(#metal)',t.dark,1.2)
 +P('M0 51Q-10-9 31-63M-3-9-21-26M1-26-15-42M7-41-4-56M-1 0 15-8M0-18 20-26','none',t.light,1.5);}
function ribbon(t,body) { return P(body,'url(#metal)',t.dark,1.6); }
function ringTicks(t,r=132,n=48) { return repeat(n,i=>G(P(`M160 ${160-r}v${i%4?3:7}`,'none',i%4?t.accent:'#fff3cc',i%4?.8:1.5),`rotate(${360*i/n} 160 160)`)); }

export function fantasyFrame(t,prestige,motif) {
 let art='', outer='';
 switch(t.id) {
 case 'solar':
  outer=repeat(prestige?12:16,i=>G(P(prestige?'M149 39Q122 17 142 1 147 21 163 3 174 13 169 33Z':'M149 39 145 19 155 23 160 8 167 24 175 19 171 39Z','url(#metal)',t.dark,1)+P('M156 29 160 16 165 29','none','#fff5d8',1),`rotate(${i*360/(prestige?12:16)} 160 160)`));
  if(prestige) art=mirror(P('M10 112C84 98 130 28 122-69L150-113 149-49 155-19 140 2 147 25 126 45 128 62 99 85 92 105 43 125Z','url(#metal)',t.dark,1.5)
   +repeat(6,i=>P(`M${47+i*12} ${111-i*15}Q${137-i*2} ${76-i*17} ${145-i*2} ${12-i*23}L${130-i*3} ${35-i*12}Q${114-i*5} ${76-i*7} ${47+i*12} ${111-i*15}Z`,i%2?'url(#shadowMetal)':'url(#metal)',t.dark,.7)));
  break;
 case 'atlas':
  outer=`<ellipse cx="160" cy="160" rx="149" ry="129" transform="rotate(-33 160 160)" stroke="url(#metal)" stroke-width="3"/>`+ringTicks(t,147,36);
  art=repeat(4,i=>G(P(prestige?'M160 0 180 43 160 31 140 43Z':'M160 9 173 41 160 32 147 41Z','url(#metal)',t.dark,1)+gem(160,27,6,12,t),`rotate(${i*90} 160 160)`));
  if(prestige) art+=mirror(P('M108-68Q137-100 148-76L142 66Q126 100 107 75L111-18Z','url(#parchment)',t.dark,1.5)+P('M115-55 135-69M116-45 134-56M117-34 133-45M119 49 130 43M115 64 131 57','none',t.dark,1.2));
  break;
 case 'tide':
  outer=mirror(P('M29 116C111 119 131 63 119 4 99-34 130-59 133-99','none',t.accent,7)
   +P('M111 78Q145 64 146 36M124 26Q152 9 144-19M115-21Q97-64 119-83M130-70 152-76','none',t.light,4)
   +repeat(5,i=>C(125+Math.sin(i*1.7)*13,80-i*37,3+i%3,'url(#pearl)',t.light,.6)));
  if(prestige) art=G(repeat(9,i=>G(P('M0 24Q-23-10 0-48 23-10 0 24Z','url(#metal)',t.dark,1),`rotate(${-80+i*20} 0 21)`))+C(0,25,12,'url(#pearl)',t.light,1.4),'translate(160 45)')
   +mirror(P('M51 111Q149 111 138-9Q153 23 150 58Q142 113 70 129Z','url(#enamel)',t.light,1));
  else art=repeat(8,i=>G(C(160,27,7,'url(#pearl)',t.light,1),`rotate(${i*45} 160 160)`));
  break;
 case 'grove':
  outer=mirror(P('M2 121Q108 134 130 38C141 8 117-22 136-56 120-53 123-35 116-38 123-60 108-78 126-108 95-94 108-62 99-63 78-78 90-97 77-109 68-87 83-72 105-51Q142 42 67 95Z','url(#shadowMetal)',t.light,.8));
  art=mirror(repeat(prestige?8:5,i=>G(P('M0 0C-9-25 12-37 29-34 29-13 12 4 0 0Z','url(#enamel)',t.dark,1)+P('M1 0 25-28','none',t.light,1),`translate(${118-Math.sin(i*.35)*29} ${49-i*20}) rotate(${-25+i*13})`)));
  if(prestige) art+=G(repeat(7,i=>G(P('M0 17C-18-2-16-26 0-41 16-26 18-2 0 17Z','url(#enamel)',t.light,.8),`rotate(${-72+i*24} 0 17)`))+gem(0,18,8,14,t),'translate(160 35)');
  break;
 case 'cosmic':
  outer=E(160,160,151,125,'none',t.light,1.5,'transform="rotate(-37 160 160)"')+E(160,160,142,119,'none','url(#metal)',3,'transform="rotate(32 160 160)"');
  art=repeat(prestige?8:5,i=> {const angle=i*2.4;return S(160+Math.cos(angle)*144,160+Math.sin(angle)*144,i%2?7:13,t.light);});
  if(prestige) art+=mirror(P('M52 111 87 119 116 91 104 75 138 58 128 35 151 7 132-32 141-66 115-56Q135 15 103 61Z','url(#shadowMetal)',t.light,1)+P('M77 106 98 88 92 75 126 53 118 31 139 7 121-27','none',t.accent,2))
   +G(P('M22-30C-35-22-31 28 22 30-11 45-49 13-36-19-25-42 6-43 22-30Z','url(#metal)',t.dark,1)+gem(9,0,10,16,t),'translate(160 35)');
  else art+=C(259,53,12,'url(#pearl)',t.light,1)+E(259,53,24,6,'none','url(#metal)',2,'transform="rotate(-29 259 53)"');
  break;
 case 'prism':
  outer=mirror(P('M99-70 133-54 142-14 120 6 145 43 119 80 99 82 78 106 59 100 86 78Q125 43 101-5Z','url(#shadowMetal)',t.accent,1.3));
  art=repeat(prestige?9:5,i=> {const n=prestige?9:5,a=-70+i*140/(n-1);return G(gem(160,26,prestige?10:8,prestige?25-Math.abs(a)/6:17,t),`rotate(${a} 160 160)`);});
  if(prestige) art+=mirror(P('M58 118 86 118 87 102 107 102 109 82 125 82 129 60 113 66 107 85 92 89 84 106Z','url(#metal)',t.dark,1));
  break;
 case 'ember':
  outer=repeat(prestige?10:12,i=>G(P('M139 40 133 21 147 13 160 18 173 13 187 21 181 40 160 33Z','url(#shadowMetal)',t.accent,1.1)+P('M143 23 153 21 160 26 167 21 177 23','none',t.light,1.3),`rotate(${i*360/(prestige?10:12)} 160 160)`));
  if(prestige) art=mirror(P('M14 115C110 111 136 41 127-31L153-102 119-75 111-43 106-77 86-102 95-57Q127 34 78 75Z','url(#metal)',t.dark,1.3)
   +P('M90 82Q127 37 114-26L147-84 139-30 153-12 136 10 143 32 121 49 122 67 96 87Z','url(#enamel)',t.dark,1)
   +P('M108-3 144-66M117 18 148-9M114 36 136 28M104 61 122 62','none',t.light,1));
  else art+=repeat(6,i=>G(gem(160,32,6,11,t),`rotate(${i*60} 160 160)`));
  break;
 case 'summit':
  outer=mirror(P('M35 114 66 127 80 111 107 111 99 91 128 71 114 54 144 18 126-18 142-34 124-71 111-79 98-68Q135 32 66 91Z','url(#metal)',t.dark,1.2));
  art=G(P(prestige?'M-74 11-52-21-35-9-7-47 16-13 36-32 71 16 0 5Z':'M-47 14-12-34 10-8 29-24 50 13Z','url(#enamel)',t.light,1)+P('M-12-34 1-19-9-21-18-15Z','#effbff','none'),'translate(160 48)');
  if(prestige) art+=mirror(P('M80 99C160 98 143 26 153-12Q128 28 142 51Q143 84 80 99Z',t.light,'none',0,'opacity=".55" class="float"'));
  else art+=repeat(4,i=>G(S(160,23,8,'#eaf9ff'),`rotate(${45+i*90} 160 160)`));
  break;
 case 'oasis':
  outer=repeat(prestige?12:8,i=>G(P('M149 37Q134 15 160 4 186 15 171 37L160 29Z','url(#metal)',t.dark,1)+P('M152 23Q151 14 160 11 169 14 168 23L160 27Z',t.dark,t.light,.7),`rotate(${i*360/(prestige?12:8)} 160 160)`));
  art=mirror(P('M39 114Q153 127 139 21Q153-13 140-52','none','url(#metal)',6)+P('M114 80Q158 72 148 42Q130 34 130 51Q144 61 139 39','none',t.light,1.5));
  if(prestige) art+=G(P('M-48 17V-7Q-48-31 0-49 48-31 48-7V17L0 4Z','url(#metal)',t.dark,1.5)+P('M-34 8V-6Q-34-21 0-36 34-21 34-6V8L0 0Z',t.dark,t.light,1)+gem(0,-8,12,19,t),'translate(160 51)');
  else art+=gem(160,26,10,16,t);
  break;
 default:
  outer=mirror(G(quill(t),'translate(119 -27) rotate(14) scale(.77)')+P('M35 119Q110 126 136 40','none','url(#metal)',4));
  art=repeat(7,i=>S(160+Math.cos(i*1.11)*144,160+Math.sin(i*1.11)*144,i%3?5:10,t.light));
  if(prestige) art+=G(P('M29-29C-28-17-28 28 20 30-9 47-47 23-39-11-32-42 9-47 29-29Z','url(#metal)',t.dark,1.3)+gem(13,7,8,13,t),'translate(160 39)')
   +mirror(P('M55 117 82 125 99 105 112 101 103 87 127 69 114 59 132 39 119 26Q129 86 55 117Z','url(#shadowMetal)',t.light,1));
  else art+=G(book(t,false),'translate(160 29) scale(.48)');
 }
 // Enamel, braided wood, faceted crystal and instruments have different rims.
 let rim=C(160,160,125,'none','#0e1724',20)+C(160,160,128,'none','url(#metal)',11)+C(160,160,120,'none',t.dark,3)+C(160,160,116,'none',t.light,1.5)+C(160,160,134,'none',t.accent,1);
 if(['solar','atlas','cosmic','nocturne'].includes(t.id)) rim+=ringTicks(t,129,64);
 else if(t.id==='tide') rim+=repeat(40,i=>G(C(160,31,i%5?1.6:3.5,'url(#pearl)',t.light,.5),`rotate(${i*9} 160 160)`));
 else if(t.id==='grove') rim+=repeat(24,i=>G(P('M151 31Q159 23 169 32Q160 40 151 31Z','url(#enamel)',t.light,.7),`rotate(${i*15} 160 160)`));
 else if(t.id==='prism'||t.id==='summit') rim+=repeat(16,i=>G(P('M143 34 160 24 177 34 160 39Z',i%2?t.light:t.accent,t.dark,.7),`rotate(${i*22.5} 160 160)`));
 else if(t.id==='oasis') rim+=repeat(24,i=>G(P('M154 31 160 26 166 31 160 36Z',t.dark,t.light,.8),`rotate(${i*15} 160 160)`));
 else rim+=repeat(24,i=>G(P('M152 30 160 35 168 30','none',t.light,2),`rotate(${i*15} 160 160)`));
 const lore=G(instrument(t),'translate(160 284) scale(.22)');
 return outer+`<g mask="url(#hole)">${rim}${art}</g>`+C(160,283,27,'url(#ink)',t.light,1.5)+lore
  +G(S(45,98,7)+S(278,211,6),'','glint')
  +`<g mask="url(#hole)" class="orbit"><circle cx="160" cy="160" r="120" stroke="${t.light}" stroke-width="2" stroke-linecap="round" stroke-dasharray="19 175 3 126"/></g>`;
}

export function fantasyEmblem(t,motif) {
 const shields={
  solar:'M160 25 238 56 273 141 244 237 160 290 76 237 47 141 82 56Z',
  atlas:'M160 13 190 52 263 60 270 127 305 160 270 193 263 260 190 268 160 307 130 268 57 260 50 193 15 160 50 127 57 60 130 52Z',
  tide:'M160 31C218 11 293 89 269 156 295 233 222 285 160 281 98 285 25 233 51 156 27 89 102 11 160 31Z',
  grove:'M160 24C234 33 249 87 273 130 252 236 205 279 160 298 115 279 68 236 47 130 71 87 86 33 160 24Z',
  cosmic:'M160 9 202 63 268 52 259 125 307 160 260 195 268 268 202 258 160 310 118 258 52 268 61 195 13 160 61 125 52 52 118 63Z',
  prism:'M160 17 250 64 284 160 250 256 160 303 70 256 36 160 70 64Z',
  ember:'M160 19 204 57 263 36 248 104 282 149 242 232 160 296 78 232 38 149 72 104 57 36 116 57Z',
  summit:'M160 14 207 61 262 44 260 127 284 190 239 252 160 305 81 252 36 190 60 127 58 44 113 61Z',
  oasis:'M160 15Q209 46 222 64 289 71 267 133 302 178 260 218 256 266 206 262 160 309 114 262 64 266 60 218 18 178 53 133 31 71 98 64 111 46 160 15Z',
  nocturne:'M160 26 217 44 267 102 276 172 243 245 160 294 77 245 44 172 53 102 103 44Z',
 };
 const silhouette=shields[t.id];
 let art=P(silhouette,'url(#shadowMetal)',t.dark,3)+G(P(silhouette,'url(#metal)',t.light,1),'translate(160 160) scale(.9) translate(-160 -160)')
  +G(P(silhouette,'url(#ink)',t.accent,1.4),'translate(160 160) scale(.79) translate(-160 -160)')
  +C(160,148,94,'url(#glow)')+C(160,147,72,'none',t.light,.8)+C(160,147,79,'none',t.accent,.6);
 art+=repeat(16,i=>G(P('M160 64v7','none',t.light,1),`rotate(${i*22.5} 160 147)`));
 art+=G(motif(t),'translate(160 126) scale(1.45)','float')+G(book(t),'translate(160 207) scale(.82)');
 art+=gem(160,40,6,10,t)+gem(160,272,7,11,t)+G(S(88,99,7)+S(237,210,6),'','glint');
 return art;
}

// Tier II instruments are drawn individually. Tier III expands each instrument
// into its world's crest: different silhouettes, materials and narrative details.
function instrument(t,ascended=false) {
 const a=t.light,b=t.accent,d=t.dark;
 switch(t.id) {
 case 'solar': return C(0,-13,47,'url(#ink)',b,4)+repeat(12,i=>G(P('M0-69 6-57 0-51-6-57Z','url(#metal)',d,.8),`rotate(${i*30} 0 -13)`))
  +C(0,-13,35,'url(#enamel)',a,1)+P('M0-45V-13L26 5','none','#fff0b2',4)+gem(0,-13,6,9,t)+G(book(t),'translate(0 53) scale(.65)');
 case 'atlas': return P('M-64 47 0-65 64 47Q0 80-64 47Z','url(#shadowMetal)',a,2)+P('M-50 44 0-44 50 44Q0 64-50 44Z','url(#ink)',b,1)
  +repeat(11,i=>G(P('M0 60v-7','none',a,1.5),`rotate(${-52+i*10.4} 0 -17)`))+G(P('M-11-53H11V57H-11Z','url(#metal)',d,1)+C(0,-36,8,'url(#pearl)',a,1),'rotate(27)')+G(scroll(t,0,0,.38),'translate(-23 27)')+gem(0,-66,7,9,t);
 case 'tide': return repeat(9,i=>G(P('M0 24Q-25-25 0-69 25-25 0 24Z','url(#enamel)',a,1),`rotate(${-76+i*19} 0 24)`))
  +C(0,15,26,'url(#pearl)',a,2)+G(book(t),'translate(0 59) scale(.67)')+P('M-61 27Q-79 42-65 56T-60 82M61 27Q79 42 65 56T60 82','none',b,3);
 case 'grove': return P('M-14 67Q7 30-3-11T-2-66','none','url(#metal)',9)
  +repeat(6,i=>G(P('M0 0Q-14-39 31-42 42-7 0 0Z','url(#enamel)',a,1)+P('M0 0 26-34','none',d,2),`translate(${i%2?-1:5} ${43-i*19}) scale(${i%2?-1:1} 1)`))
  +G(book(t),'translate(0 64) scale(.75)')+G(S(0,-81,12),'','glint');
 case 'cosmic': return C(0,-3,44,'url(#pearl)',a,1)+E(0,-3,76,24,'none','url(#metal)',5,'transform="rotate(-30 0 -3)"')
  +E(0,-3,24,63,'none',a,2,'transform="rotate(-30 0 -3)"')+P('M-8 48-16 72H16L8 48','url(#metal)',d,1)+P('M-36 73H36','none',b,5)
  +C(-58,29,8,'url(#enamel)',a,1)+S(55,-60,12)+G(book(t),'translate(0 83) scale(.33)');
 case 'prism': return P('M0-72 68 46H-68Z','url(#enamel)',a,2)+P('M0-57 0 37-53 37Z',a,d,1)+P('M0-57 53 37 0 6Z',b,d,1)
  +P('M-85 0-22 0M29-9 83-36M34 1 87-5M42 16 89 28','none','#fff0c7',3)
  +P('M31-7 83-28M35 5 87 2M42 20 89 36','none',b,3)+G(book(t),'translate(0 68) scale(.62)');
 case 'ember': return P('M-65 13H68L32 36H12V62H39V75H-39V62H-12V36H-45Z','url(#shadowMetal)',a,2)
  +G(P('M-8-5H8V67H-8Z','url(#metal)',d,1)+P('M-36-31H36V-5H-36Z','url(#enamel)',a,2)+gem(0,-18,8,10,t),'translate(0 -20) rotate(-32)')
  +P('M30-14Q44-35 34-63 68-45 56-14Q53-2 43 0Z',b,a,1)+G(S(-54,-43,9)+S(68,4,7),'','glint');
 case 'summit': return P('M-77 61-27-35 2 1 33-70 81 61Z','url(#enamel)',a,1.5)+P('M33-70 52-20 31-32 16-18Z','#e8f8ff',a,.7)
  +G(P('M-45-11H45V11H-45Z','url(#metal)',d,1)+P('M33-17H48V17H33Z','url(#enamel)',a,1)+P('M0 13-23 62M0 13 21 62','none',b,3),'translate(-17 -9) rotate(-24)')+S(-54,-64,10);
 case 'oasis': return P('M-42-60H42M-42 62H42','none','url(#metal)',9)+P('M-32-55Q-41-12-5 0-41 15-32 56H32Q41 15 5 0 41-12 32-55Z','url(#ink)',a,2)
  +P('M-27-42Q0-21 27-42 23-13 0-4-23-13-27-42M0 11 28 49H-28Z','url(#parchment)',b,1)+P('M0-3V16','none',b,2)
  +P('M-48-54V56M48-54V56','none','url(#metal)',4)+gem(0,-62,9,12,t)+G(book(t),'translate(0 79) scale(.36)');
 default: return P('M-59-51-25-32Q0-43 25-32L59-51 47-12Q66 32 28 62L0 78-28 62Q-66 32-47-12Z','url(#shadowMetal)',a,2)
  +[-1,1].map(s=>G(P('M3-17Q29-43 44-9 46 26 9 34L0 17Z','url(#parchment)',b,1)+C(25,0,13,d,a,2)+C(27,-3,5,a)+P('M11 37 27 43 14 53','none',b,2),`scale(${s} 1)`)).join('')
  +P('M-9 17 0 33 9 17Z',b,d,1)+G(quill(t),'translate(52 32) rotate(19) scale(.54)')+(ascended?G(book(t),'translate(0 73) scale(.48)'):'');
 }
}

function mantle(t) {
 const d=t.dark,a=t.light,b=t.accent;
 switch(t.id) {
 case 'solar': return mirror(P('M40 96Q139 85 144-109L113-72 121-26 92-41 108 8 83 1 95 39 67 38 70 68Z','url(#metal)',d,1.5)+P('M48 88Q108 53 131-72M78 58 109 38M96 23 118-1M110-12 127-41','none',a,1.5));
 case 'ember': return mirror(P('M39 101Q131 81 147-91L117-63 91-95 103-34 76-13 101 8 81 31 85 70Z','url(#enamel)',d,1.5)+P('M58 87Q120 52 134-61L114-39 119-15 103 7 112 27 96 46 98 64Z','url(#metal)',d,1)+P('M93-74 101-35 119-49','none',a,2));
 case 'atlas': return mirror(P('M69 76 124 48 147-61 97-42Z','url(#parchment)',d,2)+P('M99-34 130-44 124-3 91 9M89 20 119 10 111 40 80 54','none',d,1.5)+P('M106-92 91 88','none','url(#metal)',5)+P('M111-98 139-79 107-60Z',a,b,1));
 case 'tide': return mirror(P('M47 100C116 119 149 53 121 8S146-69 126-105','none',b,12)+P('M117 64Q146 63 148 34M126 13Q150-2 146-28M125-52Q102-68 106-85','none',a,5)+repeat(5,i=>C(123+Math.sin(i)*11,82-i*34,4,'url(#pearl)',a,1)));
 case 'grove': return mirror(P('M36 105Q147 88 122-5L128-94 102-68 91-95 84-46 107-19Q143 61 36 105Z','url(#shadowMetal)',b,2)+repeat(5,i=>G(P('M0 0Q-18-23 7-43 35-19 0 0Z','url(#enamel)',a,1),`translate(${122-i*8} ${23+i*17}) rotate(${30+i*11})`)));
 case 'cosmic': return E(160,161,147,80,'none',a,2,'transform="rotate(-33 160 161)"')+E(160,161,145,104,'none','url(#metal)',4,'transform="rotate(35 160 161)"')+repeat(8,i=>S(160+Math.cos(i*.87)*139,160+Math.sin(i*.87)*131,i%2?7:12,a));
 case 'prism': return mirror(repeat(5,i=>G(gem(0,0,14,40-i*4,t),`translate(${116-i*10} ${-66+i*39}) rotate(${25+i*17})`))+P('M85 94 124 59 108 14 133-24 106-91','none',a,2));
 case 'summit': return mirror(P('M61 94 99 99 133 45 118 20 140-23 108-79 79-50 107-7 99 27 116 43Z','url(#enamel)',a,1.5)+P('M108-79 126-44 109-49 99-32 89-51Z','#edfbff',a,1)+P('M58 112Q139 75 150-28','none',b,3));
 case 'oasis': return mirror(P('M47 110Q147 124 133 10L131-66Q118-94 101-105 87-84 101-68L108 0Q128 69 47 110Z','url(#metal)',d,1.5)+P('M106-80Q119-60 115-24M121 14Q126 47 106 71','none',a,2)+gem(137,36,9,15,t));
 default: return mirror(G(quill(t),'translate(108 -36) rotate(13) scale(1.1)')+P('M37 103Q130 113 130 36','none','url(#metal)',5)+repeat(3,i=>S(112+i*12,19+i*27,5+i,a)));
 }
}

export function fantasyEmblemTier(t,tier) {
 const luminary=tier==='luminary',d=t.dark,a=t.light,b=t.accent;
 if(!luminary) {
  const outline={solar:'M160 16 232 49 275 117 257 216 204 269 160 297 116 269 63 216 45 117 88 49Z',atlas:'M160 13 286 87 286 231 160 307 34 231 34 87Z',tide:'M160 21C243 20 284 79 269 155 285 236 224 286 160 299 96 286 35 236 51 155 36 79 77 20 160 21Z',grove:'M160 15Q279 82 265 177 252 253 160 304 68 253 55 177 41 82 160 15Z',cosmic:'M160 11 196 61 260 40 257 111 303 159 257 207 260 279 196 258 160 309 124 258 60 279 63 207 17 159 63 111 60 40 124 61Z',prism:'M160 12 275 86 275 232 160 308 45 232 45 86Z',ember:'M160 19 217 57 276 43 259 129 282 199 219 267 160 303 101 267 38 199 61 129 44 43 103 57Z',summit:'M160 13 266 77 274 232 160 306 46 232 54 77Z',oasis:'M160 13Q194 62 247 53 268 79 259 119 303 160 260 203 271 253 218 268L160 305 102 268Q49 253 60 203 17 160 61 119 52 79 73 53 126 62 160 13Z',nocturne:'M160 20 258 54 280 153 247 249 160 302 73 249 40 153 62 54Z'}[t.id];
  return P(outline,'url(#shadowMetal)',d,3)+G(P(outline,'url(#metal)',a,1),'translate(160 160) scale(.92) translate(-160 -160)')
   +G(P(outline,'url(#ink)',b,1),'translate(160 160) scale(.82) translate(-160 -160)')+C(160,155,94,'url(#glow)')
   +G(instrument(t),'translate(160 157) scale(.91)','float')+gem(160,42,7,11,t)+[-1,1].map(s=>gem(160+s*12,270,5,8,t)).join('')+G(S(68,144,7)+S(247,203,6),'','glint');
 }
 return mantle(t)+P('M160 47 232 91 247 176 207 248 160 287 113 248 73 176 88 91Z','url(#shadowMetal)',d,3)
  +P('M160 60 220 99 233 173 198 237 160 272 122 237 87 173 100 99Z','url(#metal)',a,1)
  +P('M160 74 209 108 220 169 189 228 160 252 131 228 100 169 111 108Z','url(#ink)',b,1)+C(160,156,86,'url(#glow)')
  +G(instrument(t,true),'translate(160 159) scale(.87)','float')
  +G(emblemCrown(t),'translate(160 41)')
  +P('M102 246Q160 267 218 246L210 272Q160 294 110 272Z','url(#metal)',d,1.5)
  +[-1,0,1].map(s=>gem(160+s*17,275+(s?0:3),5,8,t)).join('')+G(S(56,111,8)+S(265,205,8)+S(205,49,5),'','glint');
}

function emblemCrown(t) {
 const a=t.light,b=t.accent,d=t.dark;
 switch(t.id) {
 case 'solar': return repeat(9,i=>G(P('M-4-19 0-35 4-19Z','url(#metal)',d,.7),`rotate(${-100+i*25})`))+C(0,0,18,'url(#enamel)',a,2)+S(0,0,10);
 case 'atlas': return P('M0-34 10-10 34 0 10 10 0 26-10 10-34 0-10-10Z','url(#metal)',d,1.3)+P('M0-24V0L18 0Z',a,d,.7)+gem(0,0,5,7,t);
 case 'tide': return repeat(7,i=>G(P('M0 14Q-18-14 0-33 18-14 0 14Z','url(#enamel)',a,.8),`rotate(${-78+i*26} 0 14)`))+C(0,14,10,'url(#pearl)',a,1.5);
 case 'grove': return [-1,0,1].map(i=>G(P('M0 13Q-23-4 0-34 23-4 0 13Z','url(#enamel)',a,1)+P('M0 10V-23','none',b,1),`rotate(${i*43} 0 13)`)).join('')+gem(0,15,6,9,t);
 case 'cosmic': return C(0,0,18,'url(#pearl)',a,1)+E(0,0,37,10,'none','url(#metal)',3,'transform="rotate(-28)"')+S(28,-25,6);
 case 'prism': return gem(-20,8,8,17,t)+gem(20,8,8,17,t)+gem(0,-3,13,29,t);
 case 'ember': return P('M0-36C4-12 31-16 28 9 26 32-23 33-26 8-29-9-9-13 0-36Z','url(#metal)',d,1)+P('M0-14C2 2 13 2 10 15-3 28-21 8 0-14Z',a,b,1);
 case 'summit': return P('M-47 18-24-17-11-7 4-36 28 5 37-8 51 20Z','url(#enamel)',a,1)+P('M4-36 18-12 5-15-5-7Z','#f1fbff',a,.7);
 case 'oasis': return P('M-35 22V-3Q-35-14 0-34 35-14 35-3V22H23V0Q0-24-23 0V22Z','url(#metal)',d,1.2)+gem(0,4,10,17,t);
 default: return P('M19-31C-24-21-24 18 17 23-7 39-36 17-29-10-26-33 2-43 19-31Z','url(#metal)',d,1)+S(15,-1,14,a);
 }
}
const cloud = (x,y,s,t,light=false) => G(P('M-130 23C-153 2-133-36-99-28-94-66-47-79-20-49 4-103 89-80 93-30 143-52 163 11 121 29-44 36-35 34-130 23Z',light?'url(#parchment)':t.dark,'none')+P('M-103-22Q-79-41-58-22M-9-44Q41-73 78-23','none',t.light,1.5,'opacity=".2"'),`translate(${x} ${y}) scale(${s})`);
const obelisk = (t,x,y,s=1) => G(P('M-37 92-37-85 0-119 37-85 37 92Z','url(#shadowMetal)',t.light,1)+P('M0-119V93L37 92V-85Z','url(#enamel)',t.dark,1)+repeat(5,i=>P(`M-23 ${-65+i*27}l12-5 8 9-9 6Z`,t.light,'none'))+gem(0,-73,9,15,t),`translate(${x} ${y}) scale(${s})`);
const terrace = (t,x,y,w=1) => G(E(0,8,148,39,t.dark,t.accent,2)+E(0,0,149,36,'url(#metal)',t.light,1)+E(0,0,130,26,'url(#ink)',t.light,1)+P('M-146 12-102 109-30 150 83 105 144 9Z','url(#shadowMetal)',t.accent,1)+P('M-102 29-62 97-33 118-24 24Z',t.dark,'none'),`translate(${x} ${y}) scale(${w})`);
function scroll(t,x,y,s=1,angle=0) {return G(P('M-60-40Q-50-58-35-39H54Q42-25 54 42H-43Q-60 33-53-26Z','url(#parchment)',t.dark,2)+P('M-39-39Q-26-25-40-24H-53M-42 42Q-52 22-35 23H55M-31-10H31M-30 1H15M-29 12H31','none','#97764e',2)+gem(24,-20,6,8,t),`translate(${x} ${y}) rotate(${angle}) scale(${s})`,'float');}
function city(t,x,y,s=1) {return G(repeat(7,i=> {const h=50+(i*37)%81;return G(P(`M-25 0V${-h}L0 ${-h-32} 25 ${-h}V0Z`,'url(#shadowMetal)',t.accent,1)+P(`M-25 ${-h}0 ${-h-32}25 ${-h}Z`,'url(#metal)',t.dark,.8)+repeat(Math.floor(h/30),j=>P(`M-8 ${-h+15+j*25}h16v12H-8Z`,t.light,'none')),`translate(${-210+i*65} ${i%2*18})`);}),`translate(${x} ${y}) scale(${s})`);}
function vines(t,x,y,s=1) {return G(P('M0 128Q88 61 19-8T22-127','none',t.dark,14)+P('M0 128Q88 61 19-8T22-127','none',t.accent,3)+repeat(8,i=>G(P('M0 0C-8-30 24-41 44-38 41-12 13 8 0 0Z','url(#enamel)',t.light,.7)+P('M0 0 35-30','none',t.dark,1),`translate(${Math.sin(i*1.3)*33} ${103-i*29}) rotate(${i%2?100:-12})`)),`translate(${x} ${y}) scale(${s})`);}
function mountains(t) {return P('M0 330 130 149 246 277 468 96 621 279 760 102 970 329 1083 235 1200 358V480H0Z',t.dark,'none')+P('M468 96 547 187 501 174 477 204 447 179 387 200Z',t.light,'none')+P('M760 102 828 176 786 162 765 187 737 166 704 180Z','#dcebef','none');}
function arch(t,x,y,s=1) {return G(P('M-114 132V-92Q0-255 114-92V132H84V-85Q0-211-84-85V132Z','url(#metal)',t.dark,2)+P('M-91 126V-87Q0-222 91-87V126','none',t.light,2)+repeat(8,i=>G(gem(0,-172,5,9,t),`rotate(${-70+i*20} 0 -60)`)),`translate(${x} ${y}) scale(${s})`);}

export function fantasyScene(t,variant,motif) {
 const a=t.light,b=t.accent,d=t.dark;
 let back='',main='',foreground='';
 switch(t.id) {
 case 'solar':
  back=C(823,149,112,'url(#metal)')+C(823,149,132,'none',a,1)+repeat(24,i=>G(P('M823 3v15','none',a,i%3?1:3),`rotate(${i*15} 823 149)`));
  if(!variant) {
   main=terrace(t,829,319,1.16)+arch(t,829,220,.9)+G(book(t),'translate(829 214) scale(1.3)','float')+obelisk(t,166,263,.8)+obelisk(t,397,317,.46)
    +P('M429 398Q555 200 691 305','none','url(#metal)',8)+P('M451 425Q573 239 703 328','none',a,1.3);
   foreground=cloud(240,452,2.6,t)+cloud(1120,443,1.4,t);
  } else {
   main=city(t,855,370,1.25)+P('M0 406Q367 231 583 338T1200 346V480H0Z','url(#shadowMetal)','none')+arch(t,271,302,.75)+G(quill(t),'translate(270 243) rotate(24) scale(1.1)','float');
   foreground=scroll(t,1021,280,.65,-12)+cloud(540,447,1.5,t);
  }break;
 case 'atlas':
  back=repeat(9,i=>P(`M0 ${45+i*53}H1200M${68+i*145} 0V480`,'none',a,.7,'opacity=".16"'))+C(908,192,131,'none',a,2)+C(908,192,115,'none',b,1);
  if(!variant) main=terrace(t,811,351,1.3)+G(book(t),'translate(822 291) scale(2.1)')+G(motif(t),'translate(816 127) scale(2.5)','orbit')+scroll(t,256,155,1.55,-14)
   +P('M247 227C318 409 543 283 609 307','none',a,2,'stroke-dasharray="7 13"');
  else main=repeat(4,i=>terrace(t,155+i*282,296-(i%2)*115,.54+i*.08))+city(t,446,173,.42)+city(t,996,189,.48)+G(motif(t),'translate(1017 86) scale(1.65)','orbit')
   +P('M164 259Q306 29 437 151T731 259T998 163','none','url(#metal)',3,'stroke-dasharray="5 11"')+scroll(t,708,374,.7,12);
  foreground=cloud(35,472,2,t)+cloud(1160,486,2,t);break;
 case 'tide':
  back=repeat(7,i=>P(`M${50+i*193} 0 ${-25+i*155} 480 ${73+i*165} 480 ${75+i*193} 0Z`,a,'none',0,`opacity="${i%2?.035:.06}"`));
  if(!variant) main=repeat(3,i=>G(P('M-74 0C-86-119 86-119 74 0Q0 29-74 0Z','url(#enamel)',a,1)+P('M-49 5Q-17 57-45 91T-27 184M-18 12Q12 59-13 106T7 202M21 12Q52 59 29 102T48 187M52 3Q74 44 58 79','none',a,3)+G(book(t),'translate(0 -17) scale(.47)')+C(0,-32,39,'url(#glow)'),`translate(${195+i*349} ${126+(i%2)*49}) scale(${i===1?1.15:.78})`,'float'));
  else main=G(instrument(t),'translate(831 273) scale(2.05)','float')+G(P('M-52 0Q0-148 52 0V145H-52Z','url(#shadowMetal)',a,2)+P('M-33 31H33M-33 77H33M-33 123H33','none',b,3)+repeat(8,i=>P(`M${-26+(i%4)*17} ${i<4?38:84}h10v27h-10Z`,i%2?a:b,'none')),'translate(290 245)');
  foreground=repeat(7,i=>G(P('M0 101V-22M0 42Q-47 23-42-33M0 11Q43-10 34-58M0 77Q52 69 57 33','none',i%2?b:a,8)+repeat(3,j=>C(-45+j*38,-40+j*13,3,'url(#pearl)')),`translate(${55+i*187} ${433-(i%3)*13})`))
   +repeat(13,i=>C(74+(i*199)%1100,64+(i*59)%303,3+i%4,'none',a,.8));break;
 case 'grove':
  back=repeat(9,i=>G(P('M-29 480-21 72-88-21-58-34 0 36 43-48 61-30 18 87 40 480Z',i%2?d:'#132e32','none'),`translate(${25+i*158} 0)`));
  if(!variant) main=G(book(t),'translate(807 271) scale(2.15)','float')+terrace(t,806,364,1.1)+vines(t,670,293,1.08)+vines(t,955,288,1.06)+repeat(6,i=>G(P('M-12-24 12-24 19 16 0 33-19 16Z','url(#metal)',d,1)+P('M-8-16 8-16 11 11 0 23-11 11Z',a,'none')+P('M0-25V-86','none',b,1),`translate(${145+i*170} ${96+(i%3)*61})`,'float'));
  else main=P('M711 455Q779 341 760 214L718 130 751 123 795 184 852 102 878 118 826 205Q807 366 883 455Z','url(#shadowMetal)',b,3)
   +repeat(6,i=>G(P('M-145 9Q-172-64-89-90-67-155 11-128 73-163 105-103 177-81 157 6Q10 87-145 9Z',i%2?'url(#enamel)':d,a,1.2),`translate(${629+(i%3)*163} ${119+Math.floor(i/3)*91}) scale(${i<3?.83:.65})`))
   +city(t,826,289,.41)+P('M305 329Q460 400 624 297M310 344Q465 415 627 312','none','url(#metal)',5)+repeat(11,i=>P(`M${317+i*29} ${337+Math.sin(i/3)*28}v17`,'none',a,2))
   +terrace(t,279,338,.7)+G(instrument(t),'translate(812 351) scale(.58)')+scroll(t,267,252,.65,-12);
  foreground=vines(t,18,317,1.7)+vines(t,1174,361,1.7)+P('M0 454Q185 374 349 452T708 441T1200 430V480H0Z',d,'none');break;
 case 'cosmic':
  back=C(837,182,122,'url(#pearl)')+E(837,182,210,36,'none','url(#metal)',9,'transform="rotate(-24 837 182)"')+E(837,182,229,39,'none',a,.8,'transform="rotate(-24 837 182)"')+C(192,116,42,'url(#enamel)');
  if(!variant) main=terrace(t,807,389,1.15)+G(book(t),'translate(810 334) scale(1.26)','float')+repeat(3,i=>G(P('M0-74 44-32 29 53-29 53-44-32Z','url(#shadowMetal)',a,1)+gem(0,-21,17,31,t)+G(book(t),'translate(0 34) scale(.23)'),`translate(${182+i*145} ${266+(i%2)*56}) rotate(${-18+i*14})`,'float'));
  else {
   back=C(230,211,118,'url(#enamel)')+E(230,211,181,29,'none','url(#metal)',8,'transform="rotate(-26 230 211)"');
   main=G(P('M-49 49C-59-54-21-115 0-155 21-115 59-54 49 49Z','url(#metal)',d,2)+P('M-38-24-89 69-38 49M38-24 89 69 38 49Z','url(#shadowMetal)',a,1)+C(0,-51,31,'url(#ink)',a,4)+G(book(t),'translate(0 -51) scale(.38)')+P('M-27 51Q-36 151 0 208 36 151 27 51Z','url(#enamel)',a,1)+P('M-12 58Q-17 103 0 143 17 103 12 58Z','#fff1c9','none'),'translate(798 212) rotate(26)','float')+scroll(t,520,369,.65,-12);
  }foreground=repeat(6,i=>G(P('M-39 9-19-19 17-26 43 7 23 31-12 35Z','url(#shadowMetal)',b,.8),`translate(${47+i*228} ${439+(i%2)*18}) scale(${.6+i%3*.23})`));break;
 case 'prism':
  back=repeat(9,i=>G(P('M0-170 49-119 49 115 0 154-49 115-49-119Z','url(#enamel)',a,.7)+P('M0-170V154L-49 115V-119Z',d,'none'),`translate(${35+i*151} ${204+(i%3)*41}) scale(${i%2?1:.6})`));
  if(!variant) main=G(instrument(t),'translate(809 252) scale(2.05)','float')+C(809,232,163,'none',a,1.3)+E(809,232,191,52,'none',b,2,'transform="rotate(-32 809 232)"')+G(motif(t),'translate(274 180) scale(1.8)','orbit');
  else main=repeat(13,i=>G(P('M-66 0 0-35 66 0 0 35Z','url(#metal)',d,1)+P('M-66 0 0 35 0 64-66 29Z','url(#shadowMetal)',d,1)+P('M0 35 66 0 66 29 0 64Z','url(#enamel)',d,1),`translate(${81+i*87} ${370-Math.sin(i*.62)*146})`))+G(book(t),'translate(851 149) rotate(-10) scale(.95)','float')+scroll(t,315,104,.7,16);
  foreground=gem(68,410,54,89,t)+gem(1131,414,43,78,t);break;
 case 'ember':
  back=city(t,324,295,1.2)+P('M0 392 121 280 278 365 412 269 565 387 739 249 920 374 1064 291 1200 381V480H0Z',d,'none');
  if(!variant) main=terrace(t,845,385,1.28)+G(P('M-139-29H146L76 17H31V69H85V95H-85V69H-31V17H-98Z','url(#shadowMetal)',a,2)+P('M-137-29H144L126-42H-132Z','url(#metal)',a,1)+G(book(t),'translate(0 -81) scale(1.2)','float')+G(motif(t),'translate(0 -170) scale(1.8)','float'),'translate(837 279)')+scroll(t,242,174,.92,-15);
  else main=G(P('M0 135C-24 13-197 45-276-135-192-91-147-145-51-33L0-73 51-33C147-145 192-91 276-135 197 45 24 13 0 135Z','url(#metal)',d,2)+repeat(6,i=>mirrorPhoenix(i,t))+P('M-15-48 0-93 35-64 11-55Z','url(#enamel)',a,1)+G(book(t),'translate(0 18) scale(.55)'),'translate(796 242)','float')+terrace(t,254,369,.57)+scroll(t,252,273,.75,5);
  foreground=cloud(135,500,2.1,t)+cloud(1081,487,1.5,t)+repeat(21,i=>G(P('M0 7-3 0 0-9 3 0Z',i%2?a:b,'none'),`translate(${47+i*57} ${303+(i*73)%174})`,'float'));break;
 case 'summit':
  back=mountains(t)+(variant?repeat(3,i=>P(`M0 ${32+i*39}Q282 ${157+i*20} 563 ${38+i*32}T1200 ${75+i*36}`,'none',i%2?b:a,19,'opacity=".16" class="float"')):C(871,91,57,'url(#pearl)'));
  if(!variant) main=terrace(t,830,366,1.16)+G(P('M-56-17H56V17H-56Z','url(#metal)',d,2)+P('M48-26H73V26H48Z','url(#enamel)',a,2)+E(74,0,7,24,'url(#ink)',a,2)+P('M0 21-31 113M0 21 34 113','none','url(#metal)',7),'translate(832 207) rotate(-24)')+obelisk(t,252,273,.9)+P('M345 352Q541 438 678 351','none','url(#metal)',5)+repeat(9,i=>P(`M${368+i*33} ${365+Math.sin(i/2)*29}v26`,'none',a,2));
  else main=city(t,809,374,.76)+G(P('M-80 33 0-99 80 33Z','url(#metal)',d,2)+P('M0-81 47 33H-47Z','url(#ink)',a,1)+G(book(t),'translate(0 0) scale(.4)'),'translate(284 353)')+scroll(t,526,215,.83,-9);
  foreground=cloud(89,475,1.8,t)+cloud(1072,473,2.1,t)+P('M0 472 118 440 296 466 487 453 679 478 891 452 1064 473 1200 441V480H0Z',a,'none');break;
 case 'oasis':
  back=C(858,110,68,'url(#parchment)')+P('M0 319Q213 163 415 282T812 295T1200 249V480H0Z','url(#enamel)','none');
  if(!variant) main=obelisk(t,700,267,1.08)+obelisk(t,992,267,1.08)+scroll(t,846,234,1.8,-5)+P('M686 175Q844 118 1005 175','none','url(#metal)',5)+G(instrument(t),'translate(257 241) scale(.85)','float')+G(motif(t),'translate(1120 304) scale(2.9)')+obelisk(t,458,280,.52);
  else main=city(t,821,299,.76)+G(P('M-122 75V-18Q-125-65-76-89 0-158 76-89 125-65 122-18V75Z','url(#metal)',d,2)+P('M-84 71V-13Q0-137 84-13V71Z','url(#ink)',a,2)+repeat(5,i=>P(`M${-106+i*53} 59V${i%2?-28:-50}`,'none',b,3))+G(instrument(t),'translate(0 -3) scale(.6)'),'translate(819 246)')+E(810,405,258,48,'url(#water)',a,1.2)+repeat(5,i=>P(`M${617+i*27} ${395+i*11}h${362-i*52}`,'none',a,.8,'opacity=".5"'))+G(motif(t),'translate(158 316) scale(2.85)');
  foreground=P('M0 427Q194 354 408 441T1200 395V480H0Z',d,'none')+repeat(4,i=>G(P('M-43 0Q-34-38-15-20-1-56 18-15L45-40 47-11 31 9 26 40H18L14 13H-21L-25 40H-34L-36 9Z','url(#shadowMetal)',b,.8)+G(book(t,false),'translate(-3 -17) scale(.3)'),`translate(${228+i*123} ${409+i*7})`));break;
 default:
  back=city(t,782,353,.9)+C(210,103,62,'url(#parchment)')+C(233,84,57,d);
  if(!variant) main=terrace(t,814,369,1.29)+arch(t,814,261,.86)+G(book(t),'translate(814 245) scale(1.75)','float')+repeat(4,i=>G(book(t,i%2===0),`translate(${153+i*171} ${187+(i%2)*102}) rotate(${-22+i*12}) scale(${i%2?.6:.85})`,'float'));
  else main=G(C(0,0,137,'url(#shadowMetal)',a,5)+C(0,0,123,'url(#ink)',b,2)+repeat(48,i=>G(P('M0-112v'+(i%4?4:11),'none',a,i%4?1:2),`rotate(${i*7.5})`))+P('M0-80V0L65 35','none','url(#metal)',8)+G(book(t),'translate(0 60) scale(.46)')+gem(0,0,8,13,t),'translate(829 214)','orbit')+G(quill(t),'translate(278 220) rotate(24) scale(1.8)','float')+scroll(t,400,333,.92,-8);
  foreground=cloud(179,482,2,t)+cloud(1121,487,2,t);break;
 }
 const sparks=repeat(29,i=>S(31+(i*173)%1142,23+(i*89)%394,1.6+i%3,i%3?a:'#fff1d2'));
 return P('M0 0H1200V480H0Z','url(#sceneSky)','none')+C(830,204,344,'url(#glow)')+back+G(sparks,'','glint')+main+foreground+P('M0 0H1200V480H0Z','url(#vignette)','none')
  +P('M20 31V20H66M1134 20H1180V31M20 449V460H66M1134 460H1180V449','none',a,1,'opacity=".6"');
}
function mirrorPhoenix(i,t) {return [-1,1].map(s=>G(P(`M${23+i*22} ${24-i*8}Q${174-i*9} ${-23-i*16} ${244-i*29} ${-113+i*4}L${217-i*27} ${-49+i*11}Q${141-i*13} ${23+i*8} ${23+i*22} ${24-i*8}Z`,i%2?'url(#shadowMetal)':'url(#enamel)',t.light,.7),`scale(${s} 1)`)).join('');}
