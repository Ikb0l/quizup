import { useState } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Sidebar from './Sidebar';
import { useAdminAuthStore } from '../../stores/authStore';

function Fixture() {
  const [open, setOpen] = useState(false);
  return <MemoryRouter initialEntries={['/users']}>
    <button onClick={() => setOpen(true)}>Open navigation</button>
    <Sidebar open={open} onClose={() => setOpen(false)} />
  </MemoryRouter>;
}

beforeEach(() => {
  useAdminAuthStore.setState({ admin: { isAdmin: true, adminLevel: 'admin', roleKey: 'admin', userId: 'admin',
    telegramId: 1, displayName: 'Operator', capabilities: ['dashboard.view', 'users.view'], featureFlags: [] } });
});

it('mobile navigation keeps capability filtering and closes after choosing a page', async () => {
  const user = userEvent.setup();
  render(<Fixture />);
  await user.click(screen.getByRole('button', { name: 'Open navigation' }));
  const dialog = screen.getByRole('dialog', { name: 'Admin navigation' });
  expect(within(dialog).getByRole('link', { name: 'Users' }).getAttribute('aria-current')).toBe('page');
  expect(within(dialog).queryByRole('link', { name: 'Game Settings' })).toBeNull();
  await user.click(within(dialog).getByRole('link', { name: 'Dashboard' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('Escape closes the mobile menu and returns focus to its opener', async () => {
  const user = userEvent.setup();
  render(<Fixture />);
  const opener = screen.getByRole('button', { name: 'Open navigation' });
  await user.click(opener);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(opener);
});
