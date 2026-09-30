import { memo, type CSSProperties } from 'react';
import places from '../../lib/gameplay/searchWorldPins.json';
import '../../styles/search-world.css';

// Decorative illustrated avatars, not a feed of connected players or locations.
// The same Mercator projection is used by scripts/generate-search-globe.py.
const colors = ['#eab05e', '#3dc7d1', '#aa8be7', '#ed767a', '#45cca0'];
const avatars = ['fox', 'planet', 'owl', 'mountain'];
const pins = places.map(({ id, longitude, latitude }, index) => ({
  id,
  x: (longitude + 180) / 360 * 100,
  y: 50 - Math.log(Math.tan(Math.PI / 4 + latitude * Math.PI / 360)) / (2 * Math.PI) * 100,
  color: colors[index % colors.length],
  avatar: avatars[index % avatars.length],
  delay: `${-((index * 2.7) % 12).toFixed(2)}s`,
  arrival: index % 3,
}));
const pairs = [['usa', 'brazil'], ['uk', 'egypt'], ['uzbekistan', 'india'], ['china', 'east-australia']] as const;
const connections = pairs.map(([from, to], index) => {
  const a = pins.find(pin => pin.id === from)!;
  const b = pins.find(pin => pin.id === to)!;
  // Same projection as the map; modest arcs never imply an actual match.
  return { id: from + '-' + to, delay: `${index * -6}s`,
    path: `M${a.x * 10} ${a.y * 10}Q${(a.x + b.x) * 5 - 24} ${Math.min(a.y, b.y) * 10 - 42} ${b.x * 10} ${b.y * 10}` };
});

/** Repeated tiles make a seamless circuit. CSS moves land and pins as one
 * layer; the elapsed timer never re-renders or restarts this decoration. */
export const SearchWorldMap = memo(function SearchWorldMap() {
  return (
    <div className="search-world" aria-hidden="true">
      <div className="search-world__track">
        {[0, 1].map((copy) => (
          <div className="search-world__tile" key={copy}>
            <img className="search-world__land" src="/art/search-globe-map.svg" alt="" width="1000" height="1000" decoding="async" draggable={false} />
            <div className="search-world__light"><span className="search-world__light-band" /></div>
            {connections.map(connection => (
              <div key={connection.id} className="search-world__connection" style={{ '--connection-delay': connection.delay } as CSSProperties}>
                <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" fill="none" focusable="false"><path d={connection.path} /></svg>
              </div>
            ))}
            {pins.map((pin) => (
              <span className="search-world__anchor" key={pin.id} data-pin={pin.id}
                style={{ left: `${pin.x}%`, top: `${pin.y}%`, '--world-pin-color': pin.color, '--world-pin-delay': pin.delay } as CSSProperties}>
                <span className="search-world__player" data-arrival={pin.arrival}>
                  <svg viewBox="0 0 36 44" fill="none" focusable="false">
                    <path d="M18 43C13 35 3 27 3 17a15 15 0 0 1 30 0c0 10-10 18-15 26Z" fill="var(--world-pin-color)" />
                    <path d="M5 17a13 13 0 0 1 26 0" stroke="#fff" strokeOpacity=".2" />
                  </svg>
                  <img src={`/art/avatars/${pin.avatar}.svg`} alt="" width="24" height="24" decoding="async" draggable={false} />
                </span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
});
