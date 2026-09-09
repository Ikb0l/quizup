import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ReportedMessageContent } from './ReportedMessageContent';
import type { ReportedMessage } from '../domains/reports/contracts';

it('renders saved sticker and reaction evidence, and retries only a failed image', () => {
  const message: ReportedMessage = { id: 'message', conversationId: 'chat', sequence: 1, body: '', kind: 'sticker', createdAt: new Date().toISOString(),
    sender: { userId: 'actor', username: 'actor', displayName: 'Actor' }, sticker: { id: 'fluent-books', version: 1, pack: 'study',
      assetPath: '/stickers/fluent-v1/books.png', description: { en: 'books', uz: 'kitoblar' }, width: 256, height: 256 },
    reactions: [{ userId: 'reader', displayName: 'Reader', emoji: '📚', version: 1 }] };
  render(<ReportedMessageContent message={message} />);
  expect(screen.getByRole('img', { name: 'books' }).getAttribute('src')).toBe('/stickers/fluent-v1/books.png');
  expect(screen.getByText(/kitoblar/)).toBeTruthy(); expect(screen.getByRole('list').textContent).toContain('Reader');
  fireEvent.error(screen.getByRole('img'));
  fireEvent.click(screen.getByRole('button', { name: 'Retry sticker image' }));
  expect(screen.getByRole('img').getAttribute('src')).toBe('/stickers/fluent-v1/books.png?retry=1');
});
