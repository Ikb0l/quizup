/** Shared visual signature for the introduction and the final score. */
export function MatchMedallion() {
  return <svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
    <circle cx="60" cy="60" r="54" fill="#000" />
    <circle className="match-medallion__ring" cx="60" cy="60" r="54" stroke="currentColor" strokeWidth="7" pathLength="1" />
    <path className="match-medallion__bolt" d="m64 27-26 39h20l-3 29 28-43H63z" fill="currentColor" />
  </svg>;
}
