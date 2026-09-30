import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import Button from './Button';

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
