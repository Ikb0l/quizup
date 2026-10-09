import { PlayerPortrait } from './SocialUI';
import '../../styles/social-lists.css';

/** A light orbit keeps list portraits related to the challenge stage. */
export function ListPortrait({ name, src, active = false, online = false }: {
  name: string; src?: string; active?: boolean; online?: boolean;
}) {
  return <span className="social-list-portrait" data-active={active} data-online={online} aria-hidden="true">
    <svg className="social-list-portrait__orbit" viewBox="0 0 64 64" fill="none">
      <circle cx="32" cy="32" r="30" />
      <circle className="social-list-portrait__arc" cx="32" cy="32" r="30" pathLength="100" strokeDasharray="24 76" />
    </svg>
    <PlayerPortrait name={name} src={src} />
    {online && <span className="social-list-portrait__presence" />}
  </span>;
}
