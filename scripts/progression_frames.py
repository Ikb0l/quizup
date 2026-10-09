"""Sculpted, open-centre identity frames. Geometry stays outside the portrait."""
import math

PALETTES = [
 ('#ffdda3','#b66935','#40251f','#ff942e'), ('#f3fbff','#94b5cf','#273f63','#bbecff'),
 ('#fff0ad','#ba8c34','#3d3524','#a9e16d'), ('#fff6c2','#d6a036','#573428','#ef6e56'),
 ('#ffe8aa','#b58941','#35303a','#60d9de'), ('#e9e6ff','#8687d6','#24294f','#bfb7ff'),
 ('#eeffff','#72bfd1','#294c73','#7df5ff'), ('#f9e6ff','#b779da','#42205c','#e37dff'),
 ('#e6efb3','#82a477','#263d31','#a7f493'), ('#fff1e0','#dca69e','#60474b','#ffa7d8'),
 ('#ffffd2','#edb63c','#873a20','#ffae31'), ('#f4dbff','#aa77c3','#28213d','#da87ff'),
]

def frame(index, entry):
 id, name, _, _ = entry
 light, mid, dark, energy = PALETTES[index]
 def path(d, fill='url(#metal)', stroke=dark, width=1):
  return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}" stroke-linejoin="round"/>'
 def mirrored(art):
  return ''.join(f'<g transform="translate(120 120) scale({s} 1)">{art}</g>' for s in [-1, 1])
 def crystal(x,y,w,h):
  return path(f'M{x} {y-h} {x+w} {y-h*.2} {x+w*.7} {y+h*.6} {x} {y+h} {x-w*.7} {y+h*.6} {x-w} {y-h*.2}Z','url(#jewel)',light,.7)+path(f'M{x} {y-h} {x-w} {y-h*.2} {x} {y+h}Z',light,'none')+path(f'M{x} {y-h}V{y+h}l{w*.7}-{h*.4} {w*.3}-{h*.8}Z',energy,'none')
 def star(x,y,r):
  return path(f'M{x} {y-r} {x+3} {y-3} {x+r} {y} {x+3} {y+3} {x} {y+r} {x-3} {y+3} {x-r} {y} {x-3} {y-3}Z',light,mid,.8)
 art=f'<circle cx="120" cy="120" r="95" stroke="{dark}" stroke-width="13"/><circle cx="120" cy="120" r="94" stroke="url(#metal)" stroke-width="9"/><circle cx="120" cy="120" r="89.5" stroke="{light}" stroke-width="1.5"/><circle cx="120" cy="120" r="99" stroke="{light}" stroke-opacity=".55"/>'
 if id=='engraved_bronze':
  # Overlapping engraved armour, with a copper flame crest.
  for i in range(12):
   art+=f'<g transform="rotate({i*30} 120 120)">'+path('M99 25 103 10 120 3 137 10 141 25 120 19Z')+path('m107 12 13-5 13 5-13 3Z',light,'none')+path('m115 19 5-3 5 3-5 5Z',dark,'none')+'</g>'
  art+=path('M104 21C77 8 94-5 96-15c8 10 11 13 11 3 0-13 14-23 13-39 23 17 11 33 22 36l7-13c13 28 15 40-11 49Z','url(#jewel)')+crystal(120,12,11,17)
 elif id=='silver_quill':
  wing=path('M-4 103C83 94 108 34 103-41 105-77 130-96 147-113 137-66 132 5 110 58 91 96 54 122-4 112Z')
  for j in range(6):
   wing+=path(f'M{92-j*6} {8+j*14}Q{129+j*2} {-20+j*16} {143-j*4} {-76+j*28}Q{155-j*4} {-16+j*20} {102-j*8} {55+j*9}Z','url(#metal)',dark,1.2)
  wing+=path('M2 106Q111 68 141-99','none',light,2)
  art+=mirrored(wing)+crystal(120,224,9,14)
 elif id=='laurel_crest':
  branch=path('M0 103Q126 83 91-63','none',mid,7)
  for j in range(7):
   a=math.radians(-30+j*20);x=103*math.cos(a);y=103*math.sin(a)
   leaf=path('M0 0C-4-18 10-35 26-33 30-14 14-1 0 0Z')+path('M1-2 24-29','none',light,1.5)
   branch+=f'<g transform="translate({x:.2f} {y:.2f}) rotate({j*20-12})">{leaf}</g>'
  art+=mirrored(branch)+path('M91 221 78 244 102 237 120 251 138 237 162 244 149 221Z')+crystal(120,228,12,14)
  art+=path('m80 25 12-29 28 15 28-15 12 29-40-9Z')
 elif id=='champion_crown':
  art+=mirrored(path('M27 92 61 111 102 88 98 74 123 42 117 29 133-1 116-21 109-51 95-31Q114 36 63 76Z')+path('M66 96 92 78 88 69 113 39 107 23','none',light,3))
  art+=path('M58 30 41-23 76-7 86-37 120-9 154-37 164-7 199-23 182 30 150 38 120 33 90 38Z')
  art+=path('M59 13 76 3 86-20 120 5 154-20 164 3 182 13 176 25 120 22 65 25Z',dark,light)
  for x,y in [(72,18),(120,16),(168,18)]: art+=crystal(x,y,8 if x!=120 else 12,11 if x!=120 else 18)
  art+=path('m96 221 24-8 24 8-7 17-17 15-17-15Z')+crystal(120,234,10,13)
 elif id=='astrolabe':
  for i in range(24):
   art+=f'<g transform="rotate({i*15} 120 120)">'+path('m113 15 1-12h12l1 12Z')+'</g>'
  art+=f'<circle cx="120" cy="120" r="108" stroke="url(#metal)" stroke-width="5"/><circle cx="120" cy="120" r="113" stroke="{light}" stroke-width=".8"/>'
  for angle in [0,90,180,270]:
   art+=f'<g transform="rotate({angle} 120 120)">'+path('m120-28 18 48-18-8-18 8Z')+crystal(120,7,7,11)+'</g>'
  art+=f'<ellipse cx="120" cy="120" rx="143" ry="115" transform="rotate(-26 120 120)" stroke="url(#metal)" stroke-width="3"/>'
 elif id=='orbiting_stars':
  art+=f'<ellipse cx="120" cy="120" rx="147" ry="102" transform="rotate(-33 120 120)" stroke="{energy}" stroke-width="2"/><ellipse cx="120" cy="120" rx="131" ry="111" transform="rotate(29 120 120)" stroke="url(#metal)" stroke-width="4"/>'
  art+=mirrored(path('M12 101Q106 88 104-42L121-71l5 29-12 10Q133 40 86 90l-40 17Z'))
  for x,y,r in [(12,184,21),(232,43,24),(87,1,15),(202,225,15),(7,76,11),(148,248,9)]: art+=star(x,y,r)
  art+=crystal(120,14,12,24)
 elif id=='prism':
  for a,h,w in [(-72,21,9),(-46,32,12),(-22,26,10),(0,41,15),(22,26,10),(46,32,12),(72,21,9),(135,27,12),(157,20,9),(180,35,12),(203,20,9),(225,27,12)]:
   art+=f'<g transform="rotate({a} 120 120)">'+crystal(120,13,w,h)+'</g>'
  art+=mirrored(path('M100-26 118-15 126 15 110 38 99 63 92 45 107 11Z','url(#jewel)',light,.8))
 elif id=='amethyst_spires':
  art+=mirrored(path('M33 93 46 123 87 108 88 87 122 70 112 49 130 16 113-21 111-60 97-44Q120 38 66 78Z'))
  for a,h,w in [(-57,22,9),(-30,36,11),(0,49,15),(30,36,11),(57,22,9),(155,22,9),(180,35,12),(205,22,9)]:
   art+=f'<g transform="rotate({a} 120 120)">'+crystal(120,13,w,h)+'</g>'
  art+=path('M82 24Q69 8 77-13M158 24q13-16 5-37','none',energy,2)
 elif id=='living_branches':
  branch=path('M0 103Q96 127 112 29c9-22 2-36 15-61-18 10-15 21-20 24 5-32-13-58-6-95-18 18-8 35-9 43-19-11-24-25-23-39-16 23 7 45 23 55Q128 53 36 96Z')
  for x,y,a in [(101,25,18),(119,0,0),(85,73,60),(68,90,80),(100,-51,-50),(85,-77,-80)]:
   branch+=f'<g transform="translate({x} {y}) rotate({a})">'+path('M0 0C-3-23 18-29 28-24 25-7 10 4 0 0Z','url(#jewel)',dark)+path('M2-1 23-21','none',light,1)+'</g>'
  art+=mirrored(branch)+crystal(120,226,12,13)
 elif id=='lotus':
  for y,flip in [(21,1),(220,-1)]:
   petals=''
   for a in [-70,-42,0,42,70]:
    petals+=f'<g transform="rotate({a} 0 8)">'+path('M0 14C-23-2-23-31 0-51 23-31 23-2 0 14Z','url(#jewel)',light,.9)+path('M0 11C-6-3-7-23 0-43','none',light,1.4)+'</g>'
   art+=f'<g transform="translate(120 {y}) scale(1 {flip})">{petals}</g>'
  art+=mirrored(path('M83-56Q127-29 103 14c-26 33 4 72-44 83M102-38q24 25 1 41','none',mid,4))+crystal(120,24,8,12)
 elif id=='solar_halo':
  fire=''
  for i in range(16):
   fire+=f'<g transform="rotate({i*22.5} 120 120)">'+path('M108 24C81 1 112-9 100-39c26 13 10 37 24 36 8 0 8-9 11-13 10 19 1 31-8 42Z','url(#jewel)',mid,.7)+path('M113 19c-10-16 7-17 1-34 16 15-1 21 9 35Z',light,'none')+'</g>'
  art=fire+art
  art+=mirrored(path('M8 99Q83 111 108 55L133 12l-20 9 28-46-31 12 23-46-34 29Q118 21 78 61L44 86Z'))
  art+=path('M97 21 108 2 120-15 132 2 143 21l-23-8Z')+crystal(120,222,12,18)
 elif id=='eclipse_crown':
  art+=mirrored(path('M17 99 47 123 89 107 93 89 122 64 113 44 132 13 111-26 123-75 99-54Q123 18 86 68L45 93Z',dark,mid,2)+path('M52 111 82 96 83 80 111 59 103 42 121 12 105-22','none',light,2))
  art+=path('M55 32 38-11 74-1 72-35 98-16 120-39 142-16 168-35 166-1 202-11 185 32 120 24Z',dark,mid,2)
  art+=path('M57 8 77 15 79-15 102 0 120-23 138 0 161-15 163 15 183 8','none',light,2)
  for x,y,w,h in [(120,11,13,29),(76,23,7,13),(164,23,7,13),(120,228,13,25)]:art+=crystal(x,y,w,h)
  art+=f'<circle cx="120" cy="-11" r="18" fill="{dark}" stroke="{energy}" stroke-width="2"/>'+path('M103-19a18 18 0 0 1 26-9','none',light,3)
 return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-40 -40 320 320" fill="none"><title>{name}</title><defs><linearGradient id="metal" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="{light}"/><stop offset=".22" stop-color="{mid}"/><stop offset=".43" stop-color="{dark}"/><stop offset=".49" stop-color="{light}"/><stop offset=".68" stop-color="{mid}"/><stop offset="1" stop-color="{dark}"/></linearGradient><linearGradient id="jewel" x1=".1" y1="0" x2=".85" y2="1"><stop stop-color="{light}"/><stop offset=".3" stop-color="{energy}"/><stop offset=".7" stop-color="{mid}"/><stop offset="1" stop-color="{dark}"/></linearGradient></defs>{art}</svg>\n'
