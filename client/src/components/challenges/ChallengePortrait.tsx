import { PlayerPortrait } from '../social/SocialUI';

/** Vector ornaments stay separate from the real profile image and never intercept input. */
export function ChallengePortrait({ name, src }: { name: string; src?: string }) {
  return <span className="saved-orbit" aria-hidden="true">
    <span className="saved-orbit__light" />
    <svg className="saved-orbit__track" viewBox="0 0 120 120" fill="none">
      <circle cx="60" cy="60" r="53" stroke="currentColor" strokeOpacity=".2" strokeWidth=".75" />
      <circle cx="60" cy="60" r="46" stroke="currentColor" strokeOpacity=".12" strokeWidth="5" />
      <path d="M17 83A49 49 0 0 1 83 17M103 37A49 49 0 0 1 37 103" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
    <svg className="saved-orbit__satellites" viewBox="0 0 120 120" fill="none">
      <path d="m60 3 3 4-3 4-3-4Z" fill="currentColor" />
      <circle cx="14" cy="86" r="2" fill="currentColor" />
      <circle cx="105" cy="87" r="1.5" fill="currentColor" />
    </svg>
    <PlayerPortrait name={name} src={src} />
  </span>;
}

export function ChallengeVersus() {
  return <span className="saved-versus__middle" aria-hidden="true">
    <svg className="saved-versus__slash" viewBox="0 0 54 90" fill="none"><path d="M40 2 15 41h23L13 88" stroke="currentColor" strokeWidth="1" /><path d="m34 18-9 18m1 21-9 18" stroke="currentColor" strokeWidth="3" /></svg>
    <svg className="saved-versus__letters" viewBox="0 0 48 24" fill="currentColor"><path d="M1 3h5l4 14 9-14h5L11 23H6L1 3Zm44 1-2 4c-2-1-4-2-6-2-3 0-4 1-4 2 0 1 1 2 4 3 4 1 6 3 6 6 0 4-4 7-10 7-4 0-7-1-10-3l2-4c3 2 5 3 8 3 3 0 5-1 5-3 0-1-1-2-4-3-4-1-6-3-6-6 0-4 4-7 9-7 3 0 6 1 8 3Z" /></svg>
  </span>;
}
