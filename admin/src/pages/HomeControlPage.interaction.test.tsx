import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomeControlPage from './HomeControlPage';
import type { HomeControlSnapshot } from '../domains/homeControl/contracts';

const live = vi.hoisted(() => ({ data: null as HomeControlSnapshot | null, publish: vi.fn(), refetch: vi.fn() }));
vi.mock('../lib/confirm', () => ({ confirmAction: vi.fn().mockResolvedValue(true) }));
vi.mock('../lib/toast', () => ({ toastError: vi.fn(), toastSuccess: vi.fn() }));
vi.mock('../domains/homeControl/api', () => ({
  HOME_CONTROL_SNAPSHOT_QUERY_KEY: ['home-control'],
  useHomeControlSnapshot: () => ({ data: live.data, isLoading: false, isFetching: false, refetch: live.refetch }),
  publishHomeDraft: live.publish,
  createBanner: vi.fn(), deleteBanner: vi.fn(), setFeaturedItems: vi.fn(),
  updateBanner: vi.fn(), updateHomeSections: vi.fn(),
}));

function view() {
  const client = new QueryClient();
  return <StrictMode><MemoryRouter><QueryClientProvider client={client}><HomeControlPage /></QueryClientProvider></MemoryRouter></StrictMode>;
}
function sectionRow() {
  const row = screen.getAllByText('quick_match')
    .map(label => label.parentElement?.parentElement)
    .find(element => element?.querySelector('button'));
  if (!row) throw new Error('Missing section editor');
  return within(row);
}
beforeEach(() => {
  live.publish.mockReset();
  live.refetch.mockResolvedValue({});
  live.data = {
    revision: 1, banners: [], featuredItems: [], categories: [], tournaments: [], warnings: [],
    sections: [{ id: 'section-1', sectionKey: 'quick_match', name: 'Quick match', isVisible: true, displayOrder: 1, config: {} }],
  };
});

describe('Home composer snapshot synchronization', () => {
  it('keeps a visibility edit and enables publishing after the initial snapshot', () => {
    const page = render(view());
    fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
    expect((screen.getByRole('button', { name: 'Publish Draft' }) as HTMLButtonElement).disabled).toBe(true);
    const preview = within(screen.getByRole('complementary', { name: 'Draft content preview' }));
    expect(preview.getByText('Quick match')).toBeTruthy();
    fireEvent.click(sectionRow().getByRole('button', { name: 'Visible' }));
    expect(sectionRow().getByRole('button', { name: 'Hidden' })).toBeTruthy();
    expect(preview.queryByText('Quick match')).toBeNull();
    expect(preview.getByText('All sections are hidden in this draft.')).toBeTruthy();
    expect(live.publish).not.toHaveBeenCalled();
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

it('retries an ambiguous atomic publish with the same operation id', async () => {
  live.publish.mockRejectedValue(new Error('Response lost'));
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
  fireEvent.click(sectionRow().getByRole('button', { name: 'Visible' }));
  const publish = () => fireEvent.click(screen.getByRole('button', { name: 'Publish Draft' }));
  publish(); await waitFor(() => expect(live.publish).toHaveBeenCalledTimes(1));
  await waitFor(() => expect((screen.getByRole('button', { name: 'Publish Draft' }) as HTMLButtonElement).disabled).toBe(false));
  publish(); await waitFor(() => expect(live.publish).toHaveBeenCalledTimes(2));
  expect(live.publish.mock.calls[1][0]).toEqual(live.publish.mock.calls[0][0]);
  expect(live.publish.mock.calls[0][0].sections[0].isVisible).toBe(false);
});


it('locks the editor during publication and retains the submitted draft when readback fails', async () => {
  let finish!: () => void;
  live.publish.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  live.refetch.mockResolvedValue({ isSuccess: false, isError: true, data: live.data });
  render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
  fireEvent.click(sectionRow().getByRole('button', { name: 'Visible' }));
  fireEvent.click(screen.getByRole('button', { name: 'Publish Draft' }));
  await waitFor(() => expect(live.publish).toHaveBeenCalledTimes(1));
  expect((sectionRow().getByRole('button', { name: 'Hidden' }).closest('fieldset') as HTMLFieldSetElement).disabled).toBe(true);
  finish();
  await screen.findByText(/latest snapshot could not be verified/);
  expect(sectionRow().getByRole('button', { name: 'Hidden' })).toBeTruthy();
  expect((sectionRow().getByRole('button', { name: 'Hidden' }).closest('fieldset') as HTMLFieldSetElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Publish Draft' }));
  await waitFor(() => expect(live.publish).toHaveBeenCalledTimes(2));
  expect(live.publish.mock.calls[1][0]).toEqual(live.publish.mock.calls[0][0]);
  finish();
});

it('publishes against the draft base revision when another administrator changes Home', async () => {
  live.publish.mockRejectedValue(new Error('HOME_REVISION_CONFLICT'));
  const page = render(view());
  fireEvent.click(screen.getByRole('button', { name: 'Sections' }));
  fireEvent.click(sectionRow().getByRole('button', { name: 'Visible' }));
  live.data = { ...live.data!, revision: 2 };
  page.rerender(view());
  fireEvent.click(screen.getByRole('button', { name: 'Publish Draft' }));
  await waitFor(() => expect(live.publish).toHaveBeenCalledTimes(1));
  expect(live.publish.mock.calls[0][0].expectedRevision).toBe(1);
  expect(sectionRow().getByRole('button', { name: 'Hidden' })).toBeTruthy();
});
