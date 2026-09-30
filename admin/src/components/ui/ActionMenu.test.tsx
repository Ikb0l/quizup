import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { ActionMenu } from './ActionMenu';

it('secondary tools support Escape, outside dismissal and focus after an action', async () => {
  const user = userEvent.setup();
  const action = vi.fn();
  render(<><ActionMenu label="Question tools"><button onClick={action}>Preview</button></ActionMenu><button>Outside</button></>);
  const trigger = screen.getByRole('button', { name: 'Question tools' });
  await user.click(trigger);
  await user.click(within(screen.getByRole('group', { name: 'Question tools' })).getByRole('button', { name: 'Preview' }));
  expect(action).toHaveBeenCalledOnce();
  expect(screen.queryByRole('group')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  await user.click(trigger);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('group')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  await user.click(trigger);
  await user.click(screen.getByRole('button', { name: 'Outside' }));
  expect(screen.queryByRole('group')).toBeNull();
});
