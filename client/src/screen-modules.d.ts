declare module 'virtual:quizup-screen-urls' {
  export const manifestUrl: string | null;
  const urls: Record<'friends' | 'leaderboard' | 'settings' | 'profile' | 'activity' | 'tournaments', string>;
  export default urls;
}
