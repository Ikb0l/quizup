import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import Button from './Button';

it('secondary form actions do not submit while an explicit submit still does', async () => {
  const user = userEvent.setup();
  const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
  render(<form onSubmit={submit}><Button variant="secondary">Clear filter</Button><Button type="submit">Search</Button></form>);
  await user.click(screen.getByRole('button', { name: 'Clear filter' }));
  expect(submit).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Search' }));
  expect(submit).toHaveBeenCalledOnce();
});

it('keeps the button name and content while busy, blocks repeats, and enables retry when finished', async () => {
  const user = userEvent.setup();
  const save = vi.fn();
  const icon = <svg aria-hidden="true"><title>Save icon</title></svg>;
  const { rerender } = render(<Button variant="secondary" loading leftIcon={icon} onClick={save}>Save Settings</Button>);
  const button = screen.getByRole('button', { name: 'Save Settings' });
  const label = button.querySelector('.btn__label');
  const originalIcon = button.querySelector('svg');
  expect(button.getAttribute('aria-busy')).toBe('true');
  await user.click(button);
  expect(save).not.toHaveBeenCalled();
  rerender(<Button variant="secondary" leftIcon={icon} onClick={save}>Save Settings</Button>);
  expect(button.querySelector('.btn__label')).toBe(label);
  expect(button.querySelector('svg')).toBe(originalIcon);
  expect(button.getAttribute('aria-busy')).toBeNull();
  await user.click(button);
  expect(save).toHaveBeenCalledOnce();
});
