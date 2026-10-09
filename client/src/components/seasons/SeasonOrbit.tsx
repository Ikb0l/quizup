/** Decorative competition emblem; all progress and honors come from separate server-backed UI. */
export function SeasonOrbit() {
  return <svg className="season-orbit" viewBox="0 0 240 240" fill="none" aria-hidden="true" focusable="false">
    <g className="season-orbit__rings" stroke="currentColor">
      <circle cx="120" cy="120" r="105" strokeOpacity=".2" />
      <circle cx="120" cy="120" r="89" strokeDasharray="2 12" strokeOpacity=".5" />
      <ellipse cx="120" cy="120" rx="111" ry="54" transform="rotate(-35 120 120)" strokeOpacity=".35" />
      <path d="M120 7v16M120 217v16M7 120h16M217 120h16" strokeOpacity=".5" />
      <circle cx="34" cy="55" r="4" fill="currentColor" stroke="none" />
      <circle cx="207" cy="175" r="3" fill="currentColor" stroke="none" />
    </g>
    <path d="M120 61 168 88v60l-48 29-48-29V88z" fill="currentColor" fillOpacity=".055" stroke="currentColor" strokeOpacity=".45" />
    <path d="M91 103c11-4 21-2 29 5 8-7 18-9 29-5v32c-11-4-21-2-29 5-8-7-18-9-29-5zM120 108v32" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    <path className="season-orbit__spark" d="m180 50 3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="currentColor" />
    <path className="season-orbit__spark" d="m58 177 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="currentColor" />
  </svg>;
}
