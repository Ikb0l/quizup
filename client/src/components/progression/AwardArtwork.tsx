import { useId, type CSSProperties } from 'react';
import '../../styles/award-artwork.css';

type Materials = { gold: string; leafGold: string; edge: string; enamel: string; leafEnamel: string; glass: string; paper: string; light: string; ink: string };
type ObjectProps = { tier: number; material: Materials };

const palettes: Record<string, [string, string, string]> = {
  first_completion: ['#dc8465', '#9a443d', '#442f3a'],
  completed_sessions: ['#81a59a', '#396961', '#24443e'],
  correct_answers: ['#e6b467', '#a36136', '#594031'],
  learning_days: ['#a3b97e', '#597e5e', '#2e5040'],
  topic_breadth: ['#86b7be', '#386e80', '#253e57'],
  human_wins: ['#dd956e', '#a34f45', '#5b333d'],
  perfect_match: ['#c1d9e5', '#7796b6', '#485e84'],
  corrected_items: ['#a2bdb1', '#587e77', '#344d52'],
  tournament_debut: ['#ad9dc6', '#78658e', '#433c61'],
  tournament_champion: ['#d4aa61', '#98703c', '#494335'],
};

function Star({ x, y, size = 8, fill, className = '' }: { x: number; y: number; size?: number; fill: string; className?: string }) {
  return <path className={className} d={`M${x} ${y - size} Q${x + size * .24} ${y - size * .24} ${x + size} ${y} Q${x + size * .24} ${y + size * .24} ${x} ${y + size} Q${x - size * .24} ${y + size * .24} ${x - size} ${y} Q${x - size * .24} ${y - size * .24} ${x} ${y - size}Z`} fill={fill} />;
}

function Laurel({ material, wide = false }: { material: Materials; wide?: boolean }) {
  return <g className="award-art__laurel" fill={material.leafGold} stroke={material.edge} strokeWidth=".7">
    {[-1, 1].map(side => <g key={side} transform={`translate(100 0) scale(${side} 1)`}>
      <path d={`M8 163C${wide ? 87 : 66} 159 ${wide ? 94 : 76} 104 66 65`} fill="none" stroke={material.gold} strokeWidth="3" />
      {[0, 1, 2, 3, 4].map(i => <g key={i} transform={`translate(${43 + Math.sin(i * .61) * (wide ? 33 : 23)} ${151 - i * 17}) rotate(${-28 + i * 20})`}>
        <path d="M0 0C-14-3-16-14-13-21C0-16 4-6 0 0Z" />
        <path d="M0 0C13-2 20-11 18-18C7-16 1-7 0 0Z" />
      </g>)}
    </g>)}
  </g>;
}

function FirstSteps({ material: m }: ObjectProps) {
  return <>
    <path d="M47 161V78a53 53 0 0 1 106 0v83Z" fill={m.gold} stroke={m.edge} strokeWidth="2" />
    <path d="M56 157V79a44 44 0 0 1 88 0v78Z" fill={m.ink} />
    <path d="M64 154V80a36 36 0 0 1 72 0v74Z" fill={m.light} />
    <g className="award-art__door">
      <path d="M65 153V80c0-23 20-36 44-34v108Z" fill={m.enamel} stroke={m.edge} strokeWidth="1.6" />
      <path d="M73 83c0-16 11-27 27-29v35H73Zm0 17h27v43H73Z" fill="none" stroke="#ffe1ac" strokeOpacity=".65" strokeWidth="1.5" />
      <circle cx="101" cy="105" r="3" fill={m.gold} />
    </g>
    <path d="M54 154h92v10H54Z" fill={m.paper} stroke={m.edge} strokeWidth="1.4" />
    <path d="M45 164h111v10H45Z" fill={m.gold} stroke={m.edge} strokeWidth="1.4" />
    <path d="M36 174h129v9H36Z" fill={m.paper} stroke={m.edge} strokeWidth="1.4" />
    <path d="M39 174h123M49 164h101" stroke="#fff4d9" strokeWidth="2" />
    <Star x={100} y={29} size={10} fill={m.paper} className="award-art__spark" />
    <g className="award-art__detail" stroke={m.edge} strokeWidth="1" opacity=".5"><path d="M49 99h7m-7 20h7m-7 20h7m88-40h8m-8 20h8m-8 20h8" /></g>
  </>;
}

function Books({ tier, material: m }: ObjectProps) {
  return <>
    {tier >= 2 && <g className="award-art__orbit" stroke={m.gold} fill="none">
      <ellipse cx="100" cy="111" rx="76" ry="27" strokeWidth="3" />
      <ellipse cx="100" cy="111" rx="76" ry="27" stroke="#fff5d0" strokeOpacity=".4" strokeWidth=".8" />
      {tier >= 3 && <ellipse cx="100" cy="98" rx="67" ry="77" transform="rotate(-27 100 98)" strokeWidth="3" />}
      {tier >= 4 && <ellipse cx="100" cy="98" rx="67" ry="77" transform="rotate(42 100 98)" strokeWidth="2" />}
    </g>}
    <path d="M89 115h22l-4 44 19 12H74l19-12Z" fill={m.gold} stroke={m.edge} strokeWidth="1.3" />
    <path d="M94 119h5v38l-10 11h-8l14-14Z" fill="#fff7d5" opacity=".55" />
    <ellipse cx="100" cy="172" rx="35" ry="9" fill={m.enamel} stroke={m.gold} strokeWidth="3" />
    <g className="award-art__pages">
      <path d="m24 54 57-13 18 17 17-8 49 2 16 66-65 15-17-7-53-5Z" fill={m.enamel} stroke={m.edge} strokeWidth="2" />
      <path d="m31 54 48-10 19 17 18-8 43 2 13 56-58 14-17-8-48-3Z" fill={m.gold} stroke={m.edge} strokeWidth="1" />
      <path d="m36 50 41-9 20 17 19-8 39 2 13 55-54 13-18-8-44-3Z" fill={m.paper} stroke={m.gold} strokeWidth="1" />
      <path d="m36 50 18 58 42 4-19-71Z" fill={m.gold} opacity=".25" />
      <path d="m97 58 17 62 54-13-13-55-39-2Z" fill={m.paper} />
      <path d="m97 58 17 62-9-3-17-64Z" fill={m.ink} opacity=".45" />
      <path d="m45 62 27-5m-23 16 27-4m-23 15 27-3m-24 15 28-2m31-25 29-6m-26 17 29-6m-26 17 29-6m-26 17 29-6" stroke={m.edge} strokeOpacity=".55" strokeWidth="1.3" className="award-art__detail" />
      <path d="m34 54 16 58 47 5m18 8 57-14" stroke="#fff7d4" strokeOpacity=".8" strokeWidth="1.6" />
      {tier >= 3 && <path d="m137 52 8 1 15 68-5-3-4 6Z" fill={m.enamel} stroke={m.gold} strokeWidth="1" />}
    </g>
    {tier >= 3 && <Star x={100} y={18} size={9} fill={m.gold} className="award-art__spark" />}
    {tier === 4 && <g className="award-art__jewel"><ellipse cx="102" cy="85" rx="24" ry="31" fill={m.light} opacity=".75" /><path d="m101 61 11 20-9 22-12-19Z" fill="#cb9aff" stroke="#efe0ff" strokeWidth="1" /><path d="m101 61 2 42-12-19Z" fill="#8950d2" /></g>}
  </>;
}

function Lantern({ tier, material: m }: ObjectProps) {
  return <>
    {tier >= 3 && <g className="award-art__orbit" fill="none" stroke={m.gold}><ellipse cx="100" cy="102" rx="70" ry="42" transform="rotate(-35 100 102)" strokeWidth="2" />{tier === 4 && <ellipse cx="100" cy="102" rx="75" ry="49" transform="rotate(35 100 102)" strokeWidth="1.5" />}</g>}
    <path d="M88 39V27a12 12 0 0 1 24 0v12" fill="none" stroke={m.edge} strokeWidth="6" />
    <path d="M89 37V27a11 11 0 0 1 22 0v10" fill="none" stroke={m.gold} strokeWidth="3" />
    {tier >= 2 && <g fill="none" stroke={m.gold} strokeWidth="5"><path d="M68 69c-25 4-32 26-24 51l19 24M132 69c25 4 32 26 24 51l-19 24" /></g>}
    <path d="m63 66 14-25h46l14 25Z" fill={m.gold} stroke={m.edge} strokeWidth="2" />
    <path d="m74 64 9-19h34l9 19Z" fill={m.enamel} />
    <path d="m63 70 74 0-9 80H72Z" fill={m.glass} stroke={m.edge} strokeWidth="2" />
    <path d="m69 74 8 69h46l8-69Z" fill={m.ink} opacity=".8" />
    <g className="award-art__flame">
      <ellipse cx="100" cy="112" rx="24" ry="31" fill={m.light} opacity=".55" />
      <path d="M100 83c5 17 19 19 15 34-2 9-9 14-15 14-12 0-21-16-12-27 0 8 5 10 7 6 4-7-1-16 5-27Z" fill={m.gold} />
      <path d="M102 108c0 6 8 9 5 16-2 4-7 6-10 1-4-6 3-10 5-17Z" fill="#fff5d8" />
    </g>
    <path d="M66 72h68M73 149h54M83 71v78m34-78v78" stroke={m.gold} strokeWidth="4" />
    <path d="m73 149-12 17v8h78v-8l-12-17Z" fill={m.gold} stroke={m.edge} strokeWidth="1.8" />
    <path d="M78 154h44l8 10H70Z" fill={m.enamel} />
    <path d="M58 68h84M60 175h80" stroke={m.gold} strokeWidth="5" strokeLinecap="round" />
    {tier === 4 && <><Star x={100} y={52} size={8} fill={m.paper} /><Star x={39} y={65} size={6} fill={m.gold} /><Star x={162} y={133} size={7} fill={m.gold} /></>}
    <path d="m77 82 4 38m44-38-2 20" stroke="#fff6dc" strokeWidth="2" opacity=".45" className="award-art__detail" />
  </>;
}

function Tree({ tier, material: m }: ObjectProps) {
  const leaves = [[85, 92, -42], [117, 80, 38], [94, 60, -15], [65, 106, -62], [135, 106, 57], [63, 76, -50], [130, 55, 30], [105, 35, 5], [42, 97, -72], [155, 87, 67], [52, 48, -40], [148, 40, 43], [77, 32, -27], [119, 114, 25], [173, 66, 66], [32, 68, -63]];
  return <>
    {tier >= 3 && <g className="award-art__orbit" fill="none" stroke={m.gold}><circle cx="100" cy="88" r="69" strokeWidth="1.3" />{tier === 4 && <path d="M28 98a74 74 0 0 1 144 0" strokeWidth="3" />}</g>}
    <path d="M89 163c8-24 6-49 9-79l8 1c-2 26-2 52 7 78Z" fill={m.gold} stroke={m.edge} strokeWidth="1" />
    <g fill="none" stroke={m.gold} strokeWidth="5" strokeLinecap="round"><path d="M100 129 76 109m26 4 24-24m-25 13-10-25" />{tier >= 2 && <path d="m99 123-38-23m42 24 38-22m-41-5-29-22m30 3 24-22" />}{tier >= 3 && <path d="m99 98 3-48m-34 55-22-9m86 5 22-12m-48-15-22-28" />}</g>
    {leaves.slice(0, [3, 7, 12, 16][tier - 1]).map(([x, y, rotation], i) => <g key={i} transform={`translate(${x} ${y}) rotate(${rotation})`}>
      <g className="award-art__leaf" style={{ '--leaf-delay': `${i * 45}ms` } as CSSProperties}>
        <path d="M0 16C-21 2-17-18 0-28 17-18 21 2 0 16Z" fill={i % 4 === 0 && tier > 1 ? m.leafGold : m.leafEnamel} stroke={m.edge} strokeWidth="1" />
        <path d="M0 11v-29m0 20-7-8m7 0 7-8" stroke="#edf0c8" strokeOpacity=".55" strokeWidth="1.2" fill="none" className="award-art__detail" />
      </g>
    </g>)}
    <ellipse cx="100" cy="166" rx="36" ry="8" fill={m.enamel} stroke={m.edge} strokeWidth="1.5" />
    <path d="M64 166v9c0 11 72 11 72 0v-9c-13 10-58 10-72 0Z" fill={m.gold} stroke={m.edge} strokeWidth="1.4" />
    {tier === 4 && <g className="award-art__spark"><Star x={100} y={17} size={8} fill={m.gold} /><circle cx="68" cy="61" r="4" fill={m.paper} /><circle cx="134" cy="93" r="4" fill={m.paper} /></g>}
  </>;
}

function Compass({ tier, material: m }: ObjectProps) {
  if (tier >= 3) return <>
    {tier === 4 && <g className="award-art__map"><path d="m13 69 43-12 88 9 43-11v92l-42 18-88-13-44 12Z" fill={m.paper} stroke={m.edge} strokeWidth="1.6" /><path d="m21 86 29-7m-27 18 17-5m121 49 18-6" stroke="#b49c76" strokeWidth="1.2" className="award-art__detail" /></g>}
    <path d="M90 143h20v18l20 11v7H70v-7l20-11Z" fill={m.gold} stroke={m.edge} strokeWidth="1.5" />
    <path d="M65 180h70" stroke={m.gold} strokeWidth="4" />
    <g className="award-art__orbit" stroke={m.gold} fill="none"><ellipse cx="100" cy="94" rx="78" ry="36" transform="rotate(-35 100 94)" strokeWidth="4" />{tier === 4 && <ellipse cx="100" cy="94" rx="78" ry="38" transform="rotate(35 100 94)" strokeWidth="2" />}</g>
    <path d="m65 27 71 135" stroke={m.gold} strokeWidth="4" />
    <circle cx="100" cy="94" r="51" fill={m.enamel} stroke={m.edge} strokeWidth="1.8" />
    <g className="award-art__needle" fill="none" stroke={m.gold} strokeWidth="1.5"><ellipse cx="100" cy="94" rx="25" ry="51" transform="rotate(-28 100 94)" /><ellipse cx="100" cy="94" rx="51" ry="18" transform="rotate(-28 100 94)" /><path d="M60 126c19-28 43-54 81-58M72 51c28 19 50 51 56 86" /></g>
    <path d="M29 123c7 24 65 4 112-32 23-17 38-36 30-49" fill="none" stroke={m.gold} strokeWidth="4" />
    <path d="M67 73c4-10 10-15 20-20" stroke="#eff0d1" strokeWidth="3" strokeLinecap="round" opacity=".7" className="award-art__detail" />
    <Star x={111} y={83} size={tier === 4 ? 10 : 7} fill={m.paper} className="award-art__spark" />
    {tier === 4 && <><Star x={156} y={27} size={10} fill={m.gold} /><Star x={33} y={155} size={7} fill={m.gold} /><circle cx="45" cy="32" r="3" fill={m.gold} /></>}
  </>;
  return <>
    {tier >= 2 && <g className="award-art__map"><path d="m23 59 47-12 61 15 46-13v104l-46 17-61-16-47 14Z" fill={m.paper} stroke={m.edge} strokeWidth="1.6" /><path d="M70 48v105m61-91v107" fill="none" stroke="#b49c76" strokeWidth="1.3" /><path d="m32 72 17-6 13 2m-25 18 14-4m90 64 23-7m-24 17 19-7" stroke="#aa997d" strokeWidth="1.2" className="award-art__detail" /></g>}
    <path d="M92 42V30a8 8 0 0 1 16 0v12" fill="none" stroke={m.gold} strokeWidth="5" />
    <circle cx="100" cy="104" r="61" fill={m.gold} stroke={m.edge} strokeWidth="2" />
    <circle cx="100" cy="104" r="53" fill={m.enamel} stroke={m.edge} strokeWidth="1.6" />
    <circle cx="100" cy="104" r="47" fill="none" stroke="#d8dabc" strokeWidth="1" strokeOpacity=".6" />
    <g stroke={m.paper} opacity=".65" className="award-art__detail">{Array.from({ length: 24 }, (_, i) => <path key={i} d={`M100 58v${i % 3 ? 4 : 7}`} transform={`rotate(${i * 15} 100 104)`} strokeWidth={i % 3 ? 1 : 1.5} />)}</g>
    <g className="award-art__needle">
      <path d="m100 63 10 31 29 10-29 10-10 31-10-31-29-10 29-10Z" fill={m.gold} stroke={m.edge} strokeWidth="1" />
      <path d="m100 63 0 41 10-10ZM61 104h39l-10-10Zm39 0v41l10-31Zm0 0h39l-29-10Z" fill={m.paper} />
      <path d="m86 79 14 25 15 25-4-32Z" fill="#c67759" />
      <circle cx="100" cy="104" r="7" fill={m.gold} stroke={m.edge} strokeWidth="1" /><circle cx="98" cy="102" r="2" fill="#fff3d9" />
    </g>
  </>;
}

function Trophy({ tier, material: m }: ObjectProps) {
  return <>
    {tier >= 3 && <Laurel material={m} wide={tier === 4} />}
    <g className="award-art__handles" fill="none" stroke={m.edge} strokeWidth="9"><path d="M66 53H39v22c0 25 21 36 43 29m52-51h27v22c0 25-21 36-43 29" /></g>
    <g fill="none" stroke={m.gold} strokeWidth="5"><path d="M66 53H39v22c0 25 21 36 43 29m52-51h27v22c0 25-21 36-43 29" /></g>
    <path d="M92 115h16v33l20 8v9H72v-9l20-8Z" fill={m.gold} stroke={m.edge} strokeWidth="2" />
    <path d="M58 39h84l-9 55c-5 32-61 32-66 0Z" fill={m.gold} stroke={m.edge} strokeWidth="2" />
    <path d="M70 45h59l-7 48c-4 19-40 19-43 0Z" fill={m.enamel} stroke={m.edge} strokeWidth="1" />
    <Star x={100} y={77} size={tier >= 2 ? 19 : 13} fill={m.gold} className="award-art__spark" />
    <path d="M56 39h88" stroke={m.paper} strokeWidth="5" strokeLinecap="round" />
    <path d="M69 163h62l7 17H62Z" fill={m.enamel} stroke={m.edge} strokeWidth="2" />
    <path d="M60 179h80" stroke={m.gold} strokeWidth="5" strokeLinecap="round" />
    {tier >= 2 && <g fill={m.paper}><path d="m74 146-13 9 4 18 13-12ZM126 146l13 9-4 18-13-12Z" /></g>}
    {tier === 4 && <><Star x={100} y={20} size={10} fill={m.gold} /><Star x={72} y={25} size={5} fill={m.gold} /><Star x={128} y={25} size={5} fill={m.gold} /></>}
  </>;
}

function Crystal({ tier, material: m }: ObjectProps) {
  return <>
    {tier >= 2 && <g className="award-art__orbit" stroke={m.gold} fill="none"><circle cx="100" cy="99" r="68" strokeWidth="2" />{tier >= 3 && <><circle cx="100" cy="99" r="77" strokeWidth="1" /><path d="M100 16v14m0 138v14M16 99h15m138 0h15" strokeWidth="3" /></>}</g>}
    <g className="award-art__facets">
      <path d="m100 25 23 46 50 8-37 37 8 52-44-25-44 25 8-52-37-37 50-8Z" fill={m.enamel} stroke={m.edge} strokeWidth="2" strokeLinejoin="round" />
      <path d="m100 25 0 76-23-30Zm73 54-73 22 23-30ZM144 168l-44-67 36 15ZM56 168l44-67v42ZM27 79l73 22-36 15Z" fill={m.glass} />
      <path d="m100 25 12 53 61 1-55 28 26 61-44-50-44 50 26-61-55-28 61-1Z" fill={m.paper} opacity=".75" />
      <path d="m100 66 11 23 25 5-18 18 4 25-22-12-22 12 4-25-18-18 25-5Z" fill={m.glass} stroke="#f3e9d2" strokeWidth="1.5" />
      <path d="m100 66 0 35-11-12Zm0 35 18 11 18-18Zm0 0v24l-22 12Z" fill="#f1f3e5" opacity=".8" />
    </g>
    <Star x={108} y={86} size={8} fill="#fffdf0" className="award-art__spark" />
    {tier >= 3 && <g fill={m.gold}><Star x={42} y={41} size={7} fill={m.gold} /><Star x={160} y={149} size={7} fill={m.gold} /></g>}
  </>;
}

function Repair({ tier, material: m }: ObjectProps) {
  return <>
    {tier >= 2 && <g className="award-art__orbit" fill="none" stroke={m.gold}><path d="M37 142a75 75 0 1 1 127-8" strokeWidth="2" />{tier >= 3 && <path d="M28 146a85 85 0 0 1 145-94" strokeWidth="1" strokeDasharray="1 7" />}</g>}
    <path d="M76 32h48l-7 22c4 14 31 31 35 61 5 36-16 60-52 60s-57-24-52-60c4-30 31-47 35-61Z" fill={m.enamel} stroke={m.edge} strokeWidth="2" />
    <path d="M80 37h40m-37 16h34" stroke={m.gold} strokeWidth="5" strokeLinecap="round" />
    <path d="M77 69c-25 30-28 65-12 80" stroke="#d8e6d2" strokeOpacity=".5" strokeWidth="4" strokeLinecap="round" fill="none" />
    <path d="M116 72c20 24 28 54 18 74" stroke={m.ink} strokeOpacity=".28" strokeWidth="8" strokeLinecap="round" fill="none" />
    <g className="award-art__repair" stroke={m.gold} strokeWidth="3.8" strokeLinejoin="round" fill="none">
      <path pathLength="1" d="m103 55-11 34 19 20-15 23 10 42m-14-85-31 8m50 12 34-3m-49 26-41 15" />
      {tier >= 2 && <path pathLength="1" d="m113 76 12 13-14 20m-15 23 32 11 17-9" />}
    </g>
    <path d="M75 175h50" stroke={m.gold} strokeWidth="5" strokeLinecap="round" />
    {tier >= 2 && <g className="award-art__leaf"><path d="M102 34c-9-21-7-30 0-39" fill="none" stroke={m.gold} strokeWidth="3" transform="translate(0 12)" /><path d="M99 33C72 24 77 9 88 9c12 1 14 11 11 24Z" fill={m.gold} /><path d="M101 22c5-19 19-21 26-15-3 14-14 19-26 15Z" fill={m.enamel} stroke={m.gold} strokeWidth="1" /></g>}
    {tier >= 3 && <><g className="award-art__leaf" fill={m.gold} stroke={m.edge} strokeWidth=".7">{[0, 60, 120, 180, 240, 300].map(angle => <ellipse key={angle} cx="101" cy="10" rx="5" ry="9" transform={`rotate(${angle} 101 18)`} />)}<circle cx="101" cy="18" r="4" fill={m.enamel} /></g><Star x={159} y={59} size={9} fill={m.gold} className="award-art__spark" /></>}
  </>;
}

function Banner({ material: m }: ObjectProps) {
  return <>
    <path d="M48 167 63 33" stroke={m.edge} strokeWidth="7" strokeLinecap="round" />
    <path d="M47 166 62 34" stroke={m.gold} strokeWidth="4" strokeLinecap="round" />
    <circle cx="65" cy="27" r="8" fill={m.gold} stroke={m.edge} strokeWidth="1.5" />
    <g className="award-art__banner">
      <path d="M65 40c37-17 60 21 99 6l-11 74c-34 13-63-19-96-8Z" fill={m.enamel} stroke={m.edge} strokeWidth="2" />
      <path d="M74 47c30-8 51 16 79 10l-7 52c-28 7-50-17-81-8Z" fill="none" stroke={m.gold} strokeWidth="2" />
      <path d="M123 54c-6 17-9 37-8 53" fill="none" stroke={m.ink} strokeWidth="8" opacity=".15" />
      <Star x={108} y={80} size={19} fill={m.gold} />
    </g>
    <path d="m31 174 19-19 29 19Z" fill={m.enamel} stroke={m.edge} strokeWidth="1.5" />
    <path d="M26 177h130" stroke={m.gold} strokeWidth="4" strokeLinecap="round" />
    <path d="M109 174v-29h35v29m-43-30h51" fill={m.paper} stroke={m.edge} strokeWidth="1.5" />
    <Star x={162} y={141} size={7} fill={m.gold} className="award-art__spark" />
  </>;
}

function Crown({ tier, material: m }: ObjectProps) {
  return <>
    <Laurel material={m} wide={tier >= 2} />
    {tier >= 2 && <g className="award-art__orbit" fill="none" stroke={m.gold}><path d="M49 62a60 60 0 0 1 102 0" strokeWidth="2" /><path d="M44 55a67 67 0 0 1 112 0" strokeWidth="1" strokeDasharray="1 5" /></g>}
    <path d="m37 72 34 25 29-48 29 48 34-25-15 71H52Z" fill={m.gold} stroke={m.edge} strokeWidth="2" strokeLinejoin="round" />
    <path d="m48 91 25 20 27-43 27 43 25-20-9 43H57Z" fill={m.enamel} stroke={m.edge} strokeWidth="1.4" />
    <path d="m100 68 0 64-20-25Z" fill="#ead597" opacity=".32" />
    <path d="M52 139h96v20c-31 12-65 12-96 0Z" fill={m.gold} stroke={m.edge} strokeWidth="2" />
    <path d="M59 148c25 8 57 8 82 0" fill="none" stroke={m.edge} strokeWidth="1.5" opacity=".65" />
    <g className="award-art__jewel"><path d="m100 108 11 13-11 14-11-14Z" fill="#507d79" stroke={m.paper} strokeWidth="2" /><path d="m100 109 0 12 10 0Z" fill="#d2e2c4" /><path d="m100 121-10 0 10 13Z" fill="#2b5456" /></g>
    {[37, 100, 163].map((x, i) => <circle key={x} cx={x} cy={i === 1 ? 49 : 72} r="5.5" fill={m.paper} stroke={m.edge} strokeWidth="1.2" />)}
    {tier >= 2 && <><Star x={100} y={24} size={10} fill={m.gold} className="award-art__spark" /><path d="m72 117 5 6-5 7-5-7Zm56 0 5 6-5 7-5-7Z" fill="#b86250" stroke={m.paper} strokeWidth="1.2" /></>}
  </>;
}

const objects: Record<string, (props: ObjectProps) => JSX.Element> = {
  first_completion: FirstSteps, completed_sessions: Books, correct_answers: Lantern,
  learning_days: Tree, topic_breadth: Compass, human_wins: Trophy, perfect_match: Crystal,
  corrected_items: Repair, tournament_debut: Banner, tournament_champion: Crown,
};

/** Native vector objects. IDs belong to each mounted instance, including repeated showcase art. */
export function AwardArtwork({ family, tier = 1, compact = false }: { family: string; tier?: number; compact?: boolean }) {
  const uid = 'award-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const safeTier = Math.max(1, Math.min(4, Math.trunc(tier) || 1));
  const finish = family === 'tournament_champion' ? Math.min(4, safeTier + 2) : safeTier;
  const metals = [
    ['#ffe1b8', '#c28d64', '#77462f', '#e6b187', '#54362c'],
    ['#f4fbff', '#aabecb', '#566779', '#d7e2e9', '#354655'],
    ['#fff4c0', '#dabb67', '#8f682e', '#f4de95', '#695025'],
    ['#fff0bf', '#c9ab64', '#745234', '#eee0ac', '#523a38'],
  ][finish - 1];
  const accent = palettes[family] || palettes.completed_sessions;
  const colors = finish === 4 ? ['#b991e6', '#62417d', '#251b3d'] : [metals[1], metals[2], accent[2]];
  const paint = (name: string) => `url(#${uid}-${name})`;
  const material: Materials = { gold: paint('gold'), leafGold: paint('leaf-gold'), edge: metals[4], enamel: paint('enamel'), leafEnamel: paint('leaf-enamel'), glass: paint('glass'), paper: paint('paper'), light: paint('light'), ink: colors[2] };
  const ObjectArt = objects[family] || Books;
  return <svg className={'award-art' + (compact ? ' award-art--compact' : '')} viewBox="-15 -12 230 245" fill="none" aria-hidden="true" focusable="false" data-family={family} data-tier={safeTier}>
    <defs>
      <linearGradient id={uid + '-gold'} x1="35" y1="25" x2="151" y2="178" gradientUnits="userSpaceOnUse"><stop stopColor={metals[0]} /><stop offset=".2" stopColor={metals[1]} /><stop offset=".42" stopColor={metals[2]} /><stop offset=".52" stopColor={metals[0]} /><stop offset=".68" stopColor={metals[3]} /><stop offset="1" stopColor={metals[2]} /></linearGradient>
      <linearGradient id={uid + '-enamel'} x1="50" y1="37" x2="151" y2="163" gradientUnits="userSpaceOnUse"><stop stopColor={colors[0]} /><stop offset=".48" stopColor={colors[1]} /><stop offset="1" stopColor={colors[2]} /></linearGradient>
      <linearGradient id={uid + '-leaf-gold'} x2="1" y2="1"><stop stopColor={metals[0]} /><stop offset=".48" stopColor={metals[1]} /><stop offset="1" stopColor={metals[2]} /></linearGradient>
      <linearGradient id={uid + '-leaf-enamel'} x2="1" y2="1"><stop stopColor={colors[0]} /><stop offset=".58" stopColor={colors[1]} /><stop offset="1" stopColor={colors[2]} /></linearGradient>
      <linearGradient id={uid + '-glass'} x1="53" y1="44" x2="140" y2="152" gradientUnits="userSpaceOnUse"><stop stopColor="#f7f0da" /><stop offset=".28" stopColor={colors[0]} /><stop offset=".62" stopColor={colors[1]} /><stop offset="1" stopColor="#dce8d5" /></linearGradient>
      <linearGradient id={uid + '-paper'} x1="60" y1="49" x2="128" y2="159" gradientUnits="userSpaceOnUse"><stop stopColor="#fff5dc" /><stop offset=".6" stopColor="#ecdfba" /><stop offset="1" stopColor="#ccb78c" /></linearGradient>
      <radialGradient id={uid + '-light'}><stop stopColor={finish === 4 ? "#f2dcff" : metals[0]} /><stop offset=".4" stopColor={finish === 4 ? "#a958ef" : metals[1]} /><stop offset="1" stopColor={finish === 4 ? "#602dad" : metals[2]} stopOpacity="0" /></radialGradient>
    </defs>
    <ellipse className="award-art__ground" cx="100" cy="220" rx="79" ry="7" fill="#080d18" opacity=".2" />
    {finish === 4 && <ellipse cx="100" cy="116" rx="88" ry="102" fill={paint('light')} opacity=".35" />}
    <g className="award-art__plinth" strokeLinejoin="round">
      <path d="m47 177 106 0 18 22-142 0Z" fill={paint('gold')} stroke={metals[4]} strokeWidth="1.2" />
      <path d="M29 199h142v16H29Z" fill={paint('enamel')} stroke={metals[4]} strokeWidth="1.2" />
      <path d="m29 199 9 3v11l-9 2Zm142 0-9 3v11l9 2Z" fill={metals[2]} />
      <path d="M25 215h150v5H25Z" fill={paint('gold')} stroke={metals[4]} strokeWidth="1" />
      <path d="M47 177h106l7 8H40Z" fill={metals[3]} />
      <path d="M39 200h122M27 216h145" stroke={metals[0]} strokeOpacity=".7" />
      {Array.from({ length: safeTier }, (_, i) => <g key={i} transform={`translate(${100 + (i - (safeTier - 1) / 2) * 14} 207)`}><path d="m0-4 4 4-4 4-4-4Z" fill={finish === 4 ? '#d3a3ff' : metals[0]} stroke={metals[4]} strokeWidth=".8" /></g>)}
    </g>
    <g className="award-art__object" strokeLinejoin="round" strokeLinecap="round"><ObjectArt tier={safeTier} material={material} /></g>
  </svg>;
}
