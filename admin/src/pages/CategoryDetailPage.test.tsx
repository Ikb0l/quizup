import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { categorySchema } from '../domains/categories/contracts';
import CategoryDetailPage from './CategoryDetailPage';
vi.mock('../domains/categories/api', () => ({
  useCategoriesListQuery: () => ({ data: { categories: [categorySchema.parse({ id: 'root', categoryKey: 'root', name: 'Existing root topic', questionCount: 50 })] } }),
  useCreateCategoryMutation: () => ({}), useUpdateCategoryMutation: () => ({}),
}));
vi.mock('../domains/tournaments/api', () => ({ useTournamentsQuery: () => ({ data: { tournaments: [] } }) }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ can: () => true }) }));
vi.mock('../lib/nakama', () => ({ default: { rpc: vi.fn() } }));
vi.mock('../lib/confirm', () => ({ confirmAction: vi.fn() }));
it('a new topic never inherits the question bank or child list of existing root topics', () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/categories/new']}><CategoryDetailPage/></MemoryRouter></QueryClientProvider>);
  expect(screen.getByText('Not ready for play')).toBeTruthy();
  expect(screen.getByText('0 published questions · 10 required.')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Child topics' })).toBeNull();
});
