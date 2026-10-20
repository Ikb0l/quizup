import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import MatchDetailPage from './MatchDetailPage';

vi.mock('../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc: vi.fn(async () => ({ match: {
  matchId: 'match-1', player1Name: 'Player One', player2Name: 'Player Two',
  questionsData: [{ questionId: 'q', questionText: 'O‘zbekiston: to‘g‘ri javob?', correctIndex: 0,
    player1Answer: null, player1TimeMs: null, player2Answer: 0, player2TimeMs: 1234 }],
} })) } }));

it('renders the match with unanswered and correct answers distinguished', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/matches/match-1']}><Routes>
    <Route path="/matches/:id" element={<MatchDetailPage />} />
  </Routes></MemoryRouter></QueryClientProvider>);
  const text = await screen.findByText('O‘zbekiston: to‘g‘ri javob?');
  const row = within(text.closest('tr')!);
  expect(row.getByText('No answer')).toBeTruthy();
  expect(row.getAllByText('Correct')).toHaveLength(1);
  expect(row.getByText('1.2s')).toBeTruthy();
  expect(screen.queryByText('Back to Matches')).toBeNull();
});
