/** Shared visual signature for the introduction and the final score. */
export function MatchMedallion({ versus = false }: { versus?: boolean }) {
  return <svg viewBox="0 0 120 120" fill="none" aria-hidden="true">
    <circle cx="60" cy="60" r="54" fill="#000" />
    <circle className="match-medallion__ring" cx="60" cy="60" r="54" stroke="currentColor" strokeWidth="7" pathLength="1" />
    {versus ? <g className="match-medallion__bolt">
      <path d="M54 12a49 49 0 0 0 0 96" stroke="#5be7ff" strokeWidth="3" />
      <path d="M66 12a49 49 0 0 1 0 96" stroke="#ffce67" strokeWidth="3" />
      <text x="50%" y="64%" textAnchor="middle" fill="white" fontFamily="Outfit,sans-serif" fontSize="49" fontWeight="900" fontStyle="italic">VS</text>
    </g> : <path className="match-medallion__bolt" d="m64 27-26 39h20l-3 29 28-43H63z" fill="currentColor" />}
  </svg>;
}
