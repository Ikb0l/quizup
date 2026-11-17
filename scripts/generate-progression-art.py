#!/usr/bin/env python3
"""Reproducible original vector collection. Run --check to verify checked-in outputs."""
from pathlib import Path
import argparse, json, math
ROOT = Path(__file__).resolve().parents[1]
# Each piece has a distinct silhouette or scene and a server-evaluated level milestone.
FRAMES = [
 ('engraved_bronze','Engraved Bronze','Naqshli bronza',3),
 ('silver_quill','Silver Quill','Kumush qalam',8),
 ('laurel_crest','Laurel Crest','Dafna toji',12),
 ('champion_crown','Champion’s Crown','G‘olib toji',40),
 ('astrolabe','Astrolabe','Usturlob',15),
 ('orbiting_stars','Orbiting Stars','Aylanma yulduzlar',35),
 ('prism','Prism','Prizma',25),
 ('amethyst_spires','Amethyst Spires','Ametist minoralari',60),
 ('living_branches','Living Branches','Yashil novdalar',6),
 ('lotus','Lotus','Nilufar',18),
 ('solar_halo','Solar Halo','Quyosh gardishi',80),
 ('eclipse_crown','Eclipse Crown','Tutilish toji',100),
]
COVERS = [
 ('scholars_desk','Scholar’s Desk','Olimning stoli',4),
 ('grand_archive','Grand Archive','Buyuk kutubxona',22),
 ('hall_of_banners','Hall of Banners','Bayroqlar zali',14),
 ('champions_hall','Champion’s Hall','G‘oliblar zali',45),
 ('observatory','Observatory','Rasadxona',16),
 ('celestial_atlas','Celestial Atlas','Osmon atlasi',38),
 ('crystal_vault','Crystal Vault','Billur xazina',28),
 ('violet_sanctum','Violet Sanctum','Binafsha maskan',65),
 ('hanging_gardens','Hanging Gardens','Osma bog‘lar',7),
 ('moonlit_water','Moonlit Water','Oy nuridagi suv',24),
 ('sun_temple','Sun Temple','Quyosh ibodatxonasi',85),
 ('eclipse_citadel','Eclipse Citadel','Tutilish qal’asi',100),
]
PALETTES = [('#f3d19b','#af754b','#473226'),('#e9f3fa','#8ea9bd','#2e465a'),('#f7dda0','#b69954','#35483c'),('#fff1b7','#bb9050','#403647'),('#f4db9a','#a38850','#274454'),('#e1eaff','#a8acd8','#262f53'),('#d8ffff','#61b1ba','#21505a'),('#edceff','#9863c3','#3c2455'),('#d3e7ac','#82a679','#2a4a3d'),('#f5d9ce','#bf947d','#4c4050'),('#fff4bf','#d1ac53','#593d26'),('#e4c8ff','#ae86c1','#25213f')]
def star(x,y,r=7,fill='url(#metal)'):
 return f'<path d="M{x} {y-r} {x+r*.27} {y-r*.27} {x+r} {y} {x+r*.27} {y+r*.27} {x} {y+r} {x-r*.27} {y+r*.27} {x-r} {y} {x-r*.27} {y-r*.27}Z" fill="{fill}"/>'
def gem(x,y,w,h,fill='url(#jewel)'):
 return f'<path d="M{x} {y-h} {x+w} {y} {x} {y+h} {x-w} {y}Z" fill="{fill}" stroke="#f8edda" stroke-width=".6"/><path d="M{x} {y-h}V{y+h}L{x-w} {y}Z" fill="#fff" opacity=".24"/>'
from progression_frames import frame
def book(x,y,scale=1):
 return f'<g transform="translate({x} {y}) scale({scale})"><path d="m-95-29 80-13 15 9 15-9 80 13-11 63-73-9-11 7-11-7-73 9Z" fill="#372d31" stroke="url(#metal)" stroke-width="3"/><path d="m-88-35 70-12L0-34v60l-14-9-64 9Zm176 0-70-12L0-34v60l14-9 64 9Z" fill="url(#metal)"/><path d="M0-33v59m-65-51 43-7m-46 21 46-7m-49 21 49-7m44-28 43 7m-43 7 46 7m-46 7 49 7" stroke="#5a4435" opacity=".45" stroke-width="2"/></g>'
def columns(color,fill,count=6):
 return ''.join(f'<g transform="translate({330+i*112} 0)"><path d="M0 290V93a42 42 0 0 1 84 0v197" fill="none" stroke="{color}" stroke-width="3"/><path d="M-7 105H7v189H-7ZM77 105h14v189H77Z" fill="{fill}"/><path d="M-12 291h24v7h-24Zm84 0h24v7H72Z" fill="{color}" opacity=".55"/></g>' for i in range(count))
def cover(index, entry):
 id,name,_,_=entry;light,mid,dark=PALETTES[index]
 art=''
 stars=''.join(f'<circle cx="{280+(i*137)%680}" cy="{18+(i*71)%215}" r="{.6+(i%3)*.4}" fill="{light}" opacity="{.25+(i%5)*.12}"/>' for i in range(40))
 if id=='scholars_desk':
  art+=f'<path d="M250 256h710v104H250Z" fill="#3a2c26"/><path d="M250 259h710" stroke="{mid}"/>'
  art+=book(653,240,1.4)
  for x,y,w in [(790,190,105),(800,170,94),(781,150,112)]: art+=f'<rect x="{x}" y="{y}" width="{w}" height="19" rx="2" fill="{mid}" stroke="{dark}"/><path d="M{x+8} {y+5}h{w-14}m-{w-14} 6h{w-14}" stroke="{light}" opacity=".35"/>'
  art+=f'<path d="M445 230v-62m-12 68h24m-20-66h16v30h-16Z" stroke="url(#metal)" stroke-width="4"/><ellipse cx="446" cy="165" rx="6" ry="13" fill="{light}"/><circle cx="446" cy="161" r="84" fill="url(#glow)" opacity=".45"/><path d="M832 145Q797 99 844 40 868 85 832 145Z" fill="{light}" opacity=".6"/>'
 elif id=='grand_archive':
  art+=columns(mid,dark)
  for i in range(5):
   x=344+i*112
   for j in range(4):
    y=116+j*38;art+=f'<path d="M{x} {y+25}h59" stroke="{mid}" stroke-width="2"/>'
    for k in range(6): art+=f'<rect x="{x+k*10}" y="{y+(k%3)*3}" width="7" height="{23-(k%3)*3}" fill="{light if k%3==0 else mid}" opacity=".55"/>'
  art+=f'<path d="M300 316h660M560 297 490 360m90-63 10 63m10-63 90 63" stroke="{mid}" opacity=".35"/>'+book(640,289,.7)
 elif id=='hall_of_banners':
  art+=columns(mid,dark)
  for i in range(5):
   x=375+i*113;art+=f'<path d="M{x} 75h54v113l-27 20-27-20Z" fill="{mid if i%2 else dark}" stroke="{light}" stroke-opacity=".5"/>'+star(x+27,122,13,light)
  art+=f'<path d="m555 360 62-100h128l78 100Z" fill="{mid}" opacity=".12"/>'
 elif id=='champions_hall':
  art+=columns(mid,dark)
  art+=f'<path d="m580 294 28-38h154l28 38v19H580Z" fill="url(#metal)"/><path d="M610 315h150v40H610Z" fill="{dark}" stroke="{mid}"/>'
  art+=f'<path d="m627 174 24 27 35-65 35 65 24-27-12 70h-94Z" fill="url(#metal)" stroke="{light}"/><path d="M639 244h94v10h-94Z" fill="url(#metal)"/>'+gem(686,218,11,15)
  for side in [-1,1]:
   art+=f'<g transform="translate(687 248) scale({side} 1)"><path d="M0 12C100 0 115-110 71-145" fill="none" stroke="{mid}" stroke-width="3"/>'
   for i in range(7): art+=f'<ellipse cx="{64+i%3*9}" cy="{-i*19}" rx="7" ry="17" fill="url(#metal)" transform="rotate({35-i*9} {64+i%3*9} {-i*19})"/>'
   art+='</g>'
 elif id=='observatory':
  art+=stars+f'<path d="M380 280V166a210 210 0 0 1 420 0v114" fill="none" stroke="{mid}" stroke-width="5"/><path d="M590 0v280M407 65l358 203M800 95l-397 145" stroke="{mid}" opacity=".25"/>'
  art+=f'<g transform="translate(670 174) rotate(-30)"><path d="M-83-22H82v44H-83Z" fill="url(#metal)"/><ellipse cx="82" cy="0" rx="10" ry="26" fill="{dark}" stroke="{light}" stroke-width="3"/><path d="M-12 24v60m0-18-50 50m50-50 50 50" fill="none" stroke="{mid}" stroke-width="7"/></g><path d="M340 295h570M355 309h540" stroke="{mid}" stroke-opacity=".4"/>'
 elif id=='celestial_atlas':
  art+=stars
  for r in [48,86,127,145]: art+=f'<circle cx="684" cy="176" r="{r}" fill="none" stroke="{mid}" stroke-width="{1 if r!=127 else 2}" opacity=".65"/>'
  for i in range(24): art+=f'<path d="M684 36v8" stroke="{light}" opacity=".7" transform="rotate({i*15} 684 176)"/>'
  art+=f'<path d="m560 91 50 90 64-59 93 71 65-87M450 290l80-30 84 33 72-70 109 61 81-45" stroke="{mid}" fill="none"/>'
  for x,y in [(560,91),(610,181),(674,122),(767,193),(832,106),(530,260),(686,223)]: art+=star(x,y,5,light)
  art+=f'<ellipse cx="684" cy="176" rx="128" ry="48" transform="rotate(-25 684 176)" fill="none" stroke="{light}" opacity=".35"/>'
 elif id=='crystal_vault':
  art+=f'<path d="m300 360 70-146 83 53 44-176 68 94L695 9l68 161 90-52 107 242Z" fill="{dark}" stroke="{mid}" stroke-opacity=".2"/>'
  for x,y,w,h in [(470,264,30,54),(552,226,46,92),(649,172,56,138),(736,236,39,81),(818,278,33,52)]: art+=gem(x,y,w,h)
  art+=f'<ellipse cx="650" cy="307" rx="150" ry="20" fill="url(#glow)"/><path d="M395 340h504" stroke="{mid}" opacity=".4"/>'
 elif id=='violet_sanctum':
  art+=stars+f'<path d="M475 310V110a185 185 0 0 1 370 0v200M490 310V110a170 170 0 0 1 340 0v200" fill="none" stroke="{mid}" stroke-width="3"/>'
  art+=f'<ellipse cx="660" cy="257" rx="113" ry="31" fill="none" stroke="{light}" opacity=".6"/><ellipse cx="660" cy="243" rx="134" ry="43" fill="none" stroke="{mid}"/><circle cx="660" cy="168" r="108" fill="url(#glow)"/>'+gem(660,159,43,93)
  art+=f'<path d="m592 294 26-24h84l27 24v13H592Z" fill="url(#metal)"/>'
 elif id=='hanging_gardens':
  art+=columns(mid,dark)
  for i in range(7):
   x=350+i*87
   art+=f'<path d="M{x} 0q-22 80 15 133t-7 99" stroke="{mid}" stroke-width="2" fill="none"/>'
   for j in range(7):
    y=16+j*29;art+=f'<path d="M{x} {y}q-31-18-34 2 19 19 34-2Zm2 15q32-22 34-3-18 23-34 3Z" fill="{light if j%3==0 else mid}" opacity="{.65 if j%2 else .4}"/>'
  art+=f'<path d="M300 299h660v61H300Z" fill="{dark}"/><path d="M300 299h660M340 319h580" stroke="{mid}" opacity=".55"/>'
 elif id=='moonlit_water':
  art+=stars+f'<circle cx="685" cy="103" r="58" fill="url(#glow)"/><circle cx="685" cy="103" r="31" fill="{light}"/><path d="M310 248q70-110 170-37 95-97 158-44 148-105 322 70v123H310Z" fill="{dark}"/>'
  for i in range(12): art+=f'<path d="M{625-i*9} {236+i*10}q{57+i*4} {(-1)**i*6} {114+i*8} 0" stroke="{light}" opacity="{.4-i*.025}" fill="none"/>'
  for x,y in [(817,285),(500,327)]:
   for a in [-50,0,50]: art+=f'<path d="M{x} {y}q-23-20 0-39 23 19 0 39Z" fill="{mid}" stroke="{light}" stroke-width=".7" transform="rotate({a} {x} {y})"/>'
 elif id=='sun_temple':
  art+=f'<circle cx="683" cy="137" r="108" fill="url(#glow)"/><circle cx="683" cy="137" r="59" fill="{light}"/>'
  for i in range(24): art+=f'<path d="M683 57V36" stroke="{mid}" stroke-width="2" transform="rotate({i*15} 683 137)"/>'
  for i in range(5):
   y=232+i*24;w=76+i*38;art+=f'<path d="M{683-w} {y}h{w*2}v24H{683-w}Z" fill="{dark}" stroke="{mid}" stroke-width="1.3"/>'
  art+=f'<path d="M630 232V155h106v77M613 155h140l-70-37Z" fill="{dark}" stroke="{light}" stroke-width="2"/><path d="M660 231v-58h46v58" fill="url(#glow)"/>'
 elif id=='eclipse_citadel':
  art+=stars+f'<circle cx="685" cy="103" r="82" fill="url(#glow)"/><circle cx="685" cy="103" r="44" fill="#171524" stroke="{light}" stroke-width="3"/>'
  art+=f'<path d="m350 360 40-82 96 21 35-86 73 18 34-62 58 53 90-38 67 70 58-8 59 114Z" fill="{dark}" stroke="{mid}" opacity=".85"/>'
  for x,y,h in [(535,150,143),(604,163,151),(685,138,196),(754,170,159),(824,184,136)]:
   art+=f'<path d="M{x-19} {y+h}V{y}l19-40 19 40v{h}Z" fill="#1c1c32" stroke="{mid}"/><path d="M{x-4} {y+27}h8v17h-8Z" fill="{light}" opacity=".75"/>'
 # Atmospheric shading leaves the left edge quiet for profile text.
 return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 360" fill="none"><title>{name}</title><defs><linearGradient id="bg" x2="1" y2=".5"><stop stop-color="#111e28"/><stop offset="1" stop-color="{dark}"/></linearGradient><linearGradient id="metal" x2=".8" y2="1"><stop stop-color="{light}"/><stop offset=".4" stop-color="{mid}"/><stop offset=".7" stop-color="{light}"/><stop offset="1" stop-color="{mid}"/></linearGradient><linearGradient id="jewel" x2=".8" y2="1"><stop stop-color="{light}"/><stop offset=".5" stop-color="{mid}"/><stop offset="1" stop-color="{dark}"/></linearGradient><radialGradient id="glow"><stop stop-color="{light}" stop-opacity=".55"/><stop offset=".5" stop-color="{mid}" stop-opacity=".22"/><stop offset="1" stop-color="{mid}" stop-opacity="0"/></radialGradient><linearGradient id="shade"><stop stop-color="#101b25"/><stop offset=".6" stop-color="#101b25" stop-opacity=".1"/><stop offset="1" stop-color="#101b25" stop-opacity="0"/></linearGradient></defs><path fill="url(#bg)" d="M0 0h960v360H0z"/><ellipse cx="680" cy="150" rx="400" ry="300" fill="url(#glow)" opacity=".35"/>{art}<path fill="url(#shade)" d="M0 0h960v360H0z"/><path d="M0 352h960" stroke="{mid}" stroke-opacity=".25"/></svg>\n'
def outputs():
 result={}
 for entries,render in [(COVERS,cover)]:
  for i,e in enumerate(entries): result[f'client/public/assets/progression/{e[0]}.svg']=render(i,e)
 result['client/src/components/progression/cosmeticAssets.ts']='// Generated by scripts/generate-progression-art.py. Local assets only.\nexport const EXTRA_FRAME_IDS = '+json.dumps([e[0] for e in FRAMES])+' as const;\nexport const EXTRA_COVER_IDS = '+json.dumps([e[0] for e in COVERS])+' as const;\n'
 rewards=[]
 for kind,entries in [('frame',FRAMES),('cover',COVERS)]:
  for id,en,uz,level in entries:
   rewards.append({'id':id,'kind':kind,'name':{'en':en,'uz':uz},'description':{'en':en,'uz':uz},'asset':f'/assets/progression/{id}.svg','requirement':{'en':f'Reach overall level {level}.','uz':f'Umumiy {level}-darajaga yeting.'},'level':level})
 result['server/src/main/progression/identityExpansion.ts']='''// Generated by scripts/generate-progression-art.py. The original release stays immutable.
import { Catalogue, RewardDefinition } from './contracts';
export const IDENTITY_EXPANSION: (RewardDefinition & { level: number })[] = '''+json.dumps(rewards,ensure_ascii=False,indent=2)+''';
export function expandIdentityCatalogue(base: Catalogue): Catalogue {
  const next: Catalogue = JSON.parse(JSON.stringify(base));
  next.version = 'identity-v2';
  next.hash = 'seed-xp-v1-identity-v2';
  IDENTITY_EXPANSION.forEach(function (item) {
    const reward = Object.assign({}, item);
    delete (reward as any).level;
    next.rewards.push(reward);
    let milestone = next.milestones.filter(function (m) { return m.scope === 'overall' && m.level === item.level; })[0];
    if (!milestone) { milestone = { level: item.level, scope: 'overall', rewardIds: [] }; next.milestones.push(milestone); }
    milestone.rewardIds.push(item.id);
  });
  next.milestones.sort(function (a, b) { return a.scope === b.scope ? a.level - b.level : a.scope === 'overall' ? -1 : 1; });
  return next;
}
'''
 data=json.dumps(rewards,ensure_ascii=False,separators=(',',':'))
 result['server/migrations/118_progression_identity_collection.sql']='''-- Original art collection; preserve the v1 release, XP rules, earned items and rollout flags.
-- Existing accounts earn newly eligible cosmetics on their next confirmed source.
DO $migration$
DECLARE base jsonb; expanded jsonb; addition jsonb; milestone jsonb; milestones jsonb := '[]'; additions jsonb := $art$'''+data+'''$art$::jsonb;
BEGIN
 SELECT catalogue INTO STRICT base FROM progression_releases WHERE rules_version='xp-v1' AND catalogue_version='identity-v1';
 expanded := jsonb_set(jsonb_set(base,'{version}','"identity-v2"'),'{hash}','"seed-xp-v1-identity-v2"');
 expanded := jsonb_set(expanded,'{rewards}',(base->'rewards') || (SELECT jsonb_agg(value-'level') FROM jsonb_array_elements(additions)));
 FOR milestone IN
  SELECT jsonb_build_object('scope',scope,'level',level,'rewardIds',jsonb_agg(reward ORDER BY original_order, extra_order))
  FROM (
   SELECT m.value->>'scope' scope,(m.value->>'level')::int level,r.value reward,m.ordinality original_order,r.ordinality extra_order
   FROM jsonb_array_elements(base->'milestones') WITH ORDINALITY m(value,ordinality)
   CROSS JOIN LATERAL jsonb_array_elements(m.value->'rewardIds') WITH ORDINALITY r(value,ordinality)
   UNION ALL
   SELECT 'overall',(value->>'level')::int,to_jsonb(value->>'id'),10000,ordinality
   FROM jsonb_array_elements(additions) WITH ORDINALITY
  ) all_rewards GROUP BY scope,level ORDER BY scope,level
 LOOP milestones := milestones || jsonb_build_array(milestone); END LOOP;
 expanded := jsonb_set(expanded,'{milestones}',milestones);
 INSERT INTO progression_releases(rules_version,catalogue_version,catalogue,hash)
 VALUES('xp-v1','identity-v2',expanded,'seed-xp-v1-identity-v2') ON CONFLICT DO NOTHING;
 -- An explicitly scheduled or custom release remains under administrator control.
 UPDATE progression_control SET catalogue_version='identity-v2',revision=revision+1,updated_at=now()
 WHERE rules_version='xp-v1' AND catalogue_version='identity-v1' AND scheduled_at IS NULL;
END $migration$;
'''
 return result
if __name__=='__main__':
 parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');args=parser.parse_args();bad=[]
 for name,content in outputs().items():
  p=ROOT/name
  if args.check:
   if not p.exists() or p.read_text()!=content:bad.append(name)
  else:p.parent.mkdir(parents=True,exist_ok=True);p.write_text(content)
 if bad:raise SystemExit('Out of date: '+', '.join(bad))
 print(('Verified' if args.check else 'Generated')+' 12 cover SVG assets, asset registry, catalogue expansion and migration; frames use generate-profile-frames.mjs.')
