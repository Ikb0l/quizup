import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeControlPage from './HomeControlPage';
import type { HomeControlSnapshot } from '../domains/homeControl/contracts';

const live = vi.hoisted(() => ({ data: null as HomeControlSnapshot | null }));
vi.mock('../domains/homeControl/api', () => ({
  HOME_CONTROL_SNAPSHOT_QUERY_KEY: ['home-control'],
  useHomeControlSnapshot: () => ({ data: live.data, isLoading: false, isFetching: false, refetch: vi.fn() }),
  createBanner: vi.fn(), deleteBanner: vi.fn(), setFeaturedItems: vi.fn(),
  updateBanner: vi.fn(), updateHomeSections: vi.fn(),
}));

function view() {
  const client = new QueryClient();
  return <StrictMode><QueryClientProvider client={client}><HomeControlPage /></QueryClientProvider></StrictMode>;
}
function sectionRow() {
  const row = screen.getAllByText('quick_match')
    .map(label => label.parentElement?.parentElement)
    .find(element => element?.querySelector('button'));
  if (!row) throw new Error('Missing section editor');
  return within(row);
}
beforeEach(() => {
  live.data = {
    banners: [], featuredItems: [], categories: [], tournaments: [], warnings: [],
    sections: [{ id: 'section-1', sectionKey: 'quick_match', name: 'Quick match', isVisible: true, displayOrder: 1, config: {} }],
  };
});

describe('Home composer snapshot synchronization', () => {
  it('keeps a visibility edit and enables publishing after the initial snapshot', () => {
    const page = render(view());
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    expect((screen.getByRole('button', { name: 'Publish Draft' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(sectionRow().getByRole('button', { name: 'Visible' }));
    expect(sectionRow().getByRole('button', { name: 'Hidden' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Publish Draft' }) as HTMLButtonElement).disabled).toBe(false);
    live.data = { ...live.data!, sections: [...live.data!.sections] };
    page.rerender(view());
    expect(sectionRow().getByRole('button', { name: 'Hidden' })).toBeTruthy();
  });

  it('updates a pristine draft when a new server snapshot arrives', () => {
    const page = render(view());
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    live.data = { ...live.data!, sections: live.data!.sections.map(section => ({ ...section, isVisible: false })) };
    page.rerender(view());
    expect(sectionRow().getByRole('button', { name: 'Hidden' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Publish Draft' }) as HTMLButtonElement).disabled).toBe(true);
  });
});
