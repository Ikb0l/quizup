import { useId } from 'react';

/** The folded feathers and ruby crown from the arcade artwork. Keep the wings
 * separate from the number so the same emblem fits every confirmed margin. */
export function ArcadeWings() {
  const id = useId().replace(/:/g, '');
  return <svg className="feedback-wings" viewBox="-210 -108 420 160" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={id} x1=".42" y1="1" x2=".56" y2="0">
        <stop stopColor="#652100" /><stop offset=".34" stopColor="#db6910" />
        <stop offset=".68" stopColor="#ffda6d" /><stop offset="1" stopColor="#ffffdb" />
      </linearGradient>
      <g id={id + 'wing'}>
        {[4, 3, 2, 1, 0].map(i => <g key={i} transform={`rotate(${i * 7.33 - 6}) scale(${1 - 9 * i / 161} ${1 - 6 * i / 74})`}>
          <path d="M34 5Q87-45 161-74Q140-32 111-18L123-35Q83-2 34 5Z" fill={`url(#${id})`} stroke="#fdbe42" strokeWidth="1.1" />
          <path d="M39 3Q116-38 161-74Q119-30 83-14L90-20Z" fill="#ffefd0" />
          <path d="M50 2Q113-35 161-74Q108-14 50 2Z" fill="#dc7612" />
        </g>)}
      </g>
    </defs>
    <use href={'#' + id + 'wing'} transform="translate(30 0)" />
    <use href={'#' + id + 'wing'} transform="translate(-30 0) scale(-1 1)" />
  </svg>;
}

export function ArcadeCrest({ kind }: { kind: 'lead' | 'fastest' | 'lightning' | 'fast' }) {
  const id = useId().replace(/:/g, '');
  if (kind === 'lead') return <svg viewBox="-55 -53 110 75" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor="#fff195" /><stop offset=".42" stopColor="#ffbe38" />
        <stop offset=".76" stopColor="#ce5d05" /><stop offset="1" stopColor="#ffca48" />
      </linearGradient>
    </defs>
    <path d="M-40 9L-49-26L-23-10L0-42L23-10L49-26L40 9Q0 3-40 9Z" fill={`url(#${id})`} stroke="#fff3a9" strokeWidth="2" />
    {[1, -1].map(d => <g key={d} transform={`scale(${d} 1)`}>
      <path d="M0-39V2L22-9Z" fill="#ffe268" />
      <path d="M23-8L46-23L36 5Z" fill="#fff3ba" />
      <path d="M0-39L22-9L13-11Z" fill="#fffef4" />
    </g>)}
    <path d="M-41 8Q0 1 41 8L39 17Q0 12-39 17Z" fill={`url(#${id})`} stroke="#ffdc63" strokeWidth="2" />
    <path d="M0-24L11-8L0 7L-11-8Z" fill="#ee3020" stroke="#fff5b1" strokeWidth="2" />
    <path d="M0-22L8-8L0-4L-8-8Z" fill="#ff9976" /><path d="M0-4L8-8L0 5Z" fill="#ae0611" />
    <path d="M0-53L2-44L9-42L2-40L0-31L-2-40L-9-42L-2-44Z" fill="#fff" />
  </svg>;
  if (kind === 'fastest') return <svg viewBox="-40 -46 80 84" fill="none" stroke="#f6eaff" strokeWidth="5" strokeLinecap="round" aria-hidden="true">
    <circle cy="2" r="30" /><path d="M-8-40H8M0-32V-39M26-17L31-24M0 2L12-15" />
    <path d="M0 6L-4 2L0-16L4 2Z" stroke="none" fill="white" />
  </svg>;
  return <svg viewBox="-42 -59 84 118" fill={`url(#${id})`} aria-hidden="true">
    <defs>
      <linearGradient id={id} x2="0" y2="1">
        <stop stopColor="#fffefb" /><stop offset=".32" stopColor="#c7ffff" />
        <stop offset=".68" stopColor="#38dffc" /><stop offset="1" stopColor="#fcffff" />
      </linearGradient>
    </defs>
    {kind === 'fast' ? [-23, 2].map(dx => <path key={dx} transform={`translate(${dx} 0)`} d="M-9-31L17 0L-9 31H7L34 0L7-31Z" stroke="#073649" strokeWidth="2" />) : <>
      <path d="M-5-53H33L4-10H32L-24 57L-10 12H-37Z" fill="#006db1" stroke="#033469" strokeWidth="4" />
      <path d="M-5-55H33L4-13H32L-24 53L-10 8H-37Z" stroke="#b5faff" strokeWidth="2" />
      <path d="M-37 8L0-3L33-55L4-13L32-13L-10 8Z" fill="#89fdff" />
      <path d="M-24 53L0-3L32-13ZM-37 8L-5-55H4L-23 3Z" fill="white" />
    </>}
  </svg>;
}

/** A bounded set of streaks and electrical forks, drawn on the same clock as
 * the headline. The lightning travels outwards once without strobing. */
export function ArcadeOrbit({ kind }: { kind: string }) {
  const fire = kind === 'streak' || kind === 'longest';
  const electric = kind === 'fastest' || kind === 'lightning';
  return <svg className="feedback-headline__orbit" viewBox="-210 -135 420 270" fill="none" stroke="currentColor" aria-hidden="true">
    {kind !== 'lead' && <g transform="rotate(-18)">
      <ellipse rx="153" ry="94" strokeWidth="2.5" strokeDasharray="174 50 23 65" />
      <ellipse rx="159" ry="99" strokeWidth="1.6" strokeDasharray="210 156" />
      <ellipse rx="166" ry="104" strokeDasharray="40 90 168 140" opacity=".65" />
      {fire && <g stroke="#ff721b" strokeWidth="4">
        <ellipse rx="143" ry="97" strokeDasharray="80 36 4 33 27 118" />
        <ellipse rx="154" ry="102" strokeDasharray="51 27 4 16 18 11" />
      </g>}
    </g>}
    {[-1, 1].map(dir => <g key={dir} transform={`scale(${dir})`}>
      {electric && <path className="feedback-fork" d="M10 4L75-20L72-27L86-25L85-33L109-31L124-58L129-52L145-76L159-68L157-78L181-88L193-107L205-111M124-58L144-53L149-60L178-48M145-76L136-84L138-97L126-112" strokeWidth="2.4" />}
      {kind === 'fast' && [0, 1, 2, 3].map(i => <path key={i} transform={`translate(${i * 27} ${i * 18})`} d="M-204-22L-66-56L-100-44Z" stroke="none" fill="currentColor" />)}
      <path d="M-81-109L-78-100L-70-97L-78-95L-81-85L-84-95L-92-97L-84-100Z" fill="#fffdeb" />
    </g>)}
  </svg>;
}
