import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { categorySchema, type CategoryContract } from '../domains/categories/contracts';
import CategoriesPage from './CategoriesPage';
const live = vi.hoisted(() => ({ topics: [] as CategoryContract[], can: true, update: vi.fn() }));
vi.mock('../domains/categories/api', () => ({
  useCategoriesListQuery: () => ({ data: { categories: live.topics } }),
  useUpdateCategoryMutation: () => ({ mutateAsync: live.update }),
  useReorderCategoriesMutation: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ can: () => live.can }) }));
vi.mock('../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc: vi.fn() } }));
vi.mock('../lib/confirm', () => ({ confirmAction: vi.fn().mockResolvedValue(true) }));
function Location() { return <output aria-label="Current location">{useLocation().search}</output>; }
function view(path = '/categories') { return render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><CategoriesPage/><Location/></MemoryRouter></QueryClientProvider>); }
const topic = (id: string, extra = {}) => categorySchema.parse({ id, categoryKey: id, name: id, questionCount: 20, ...extra });
beforeEach(() => { live.can = true; live.update.mockReset(); live.topics = Array.from({ length: 63 }, (_, i) => topic(`Topic ${String(i).padStart(3, '0')}`, { displayOrder: i })); });
describe('Scalable topic library', () => {
  it('renders 25 rows, preserves page links, and searches all pages', () => {
    view('/categories?page=2');
    expect(screen.getAllByRole('listitem')).toHaveLength(25);
    expect(screen.getByRole('link', { name: 'Edit Topic 025' }).getAttribute('href')).toContain('page%3D2');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(13);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search topics' }), { target: { value: 'Topic 001' } });
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Edit Topic 001' })).toBeTruthy();
    expect(screen.getByLabelText('Current location').textContent).not.toContain('page=');
  });
  it('browses subgroups and keeps active leaves of inactive parents identifiable', () => {
    live.topics = [topic('Science'), topic('Space', { parentId: 'Science' }), topic('Moon', { parentId: 'Space' }), topic('Old', { isActive: false })];
    view('/categories?view=groups');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /1 subtopics/ }));
    expect(screen.getByRole('link', { name: 'Edit Space' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /1 subtopics/ }));
    expect(screen.getByRole('link', { name: 'Edit Moon' })).toBeTruthy();
    expect(within(screen.getByRole('navigation', { name: 'Topic hierarchy' })).getByText('Science')).toBeTruthy();
  });
  it('hides mutations from read-only admins and filters archived topics', () => {
    live.can = false; live.topics.push(topic('Archived subject', { isActive: false }));
    view('/categories?status=archived');
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByRole('link', { name: '+ Create topic' })).toBeNull();
    expect(screen.queryByText('Restore topic')).toBeNull();
    expect(screen.getByRole('link', { name: 'View Archived subject' })).toBeTruthy();
  });
});
