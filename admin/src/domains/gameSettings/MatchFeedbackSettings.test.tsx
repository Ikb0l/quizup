import { createRef, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, onTestFinished, vi } from 'vitest';
import { MatchFeedbackSettings } from './MatchFeedbackSettings';
import { defaultFeedbackPolicy, feedbackPreset } from './matchFeedback';
import leaderFireUrl from '../../../../client/public/art/effects/leader-fire.webp?url';

function openFeedback(questions = 10) {
  const editor = createRef<{ focusFirstInvalid: () => void }>();
  function Harness() {
    const [value, onChange] = useState(() => ({ ...defaultFeedbackPolicy(), global: feedbackPreset('energetic') }));
    return <MatchFeedbackSettings ref={editor} value={value} onChange={onChange} saving={false}
      pacing={{ rankedPreset: 'balanced', practicePreset: 'fast', tournamentPreset: 'classic' }}
      answerSeconds={15} questions={questions} />;
  }
  const { container } = render(<Harness />);
  const choose = (name: string, value: string) => fireEvent.change(screen.getByRole('combobox', { name }), { target: { value } });
  return { container, choose, focus: () => act(() => editor.current?.focusFirstInvalid()) };
}

it('uses the bundled fire art, respects match length, and distinguishes best and final results from answer previews', () => {
  const { container, choose } = openFeedback(4);
  const textures = container.querySelectorAll('.feedback-fire image');
  expect(textures).toHaveLength(6);
  textures.forEach(image => expect(image.getAttribute('href')).toBe(leaderFireUrl));
  const streak = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Streak' });
  expect(streak.value).toBe('4');
  expect(container.querySelector('.feedback-headline[data-perfect="true"] .feedback-wings')).not.toBeNull();
  fireEvent.change(streak, { target: { value: '3' } });
  expect(container.querySelector('.feedback-headline')?.getAttribute('data-kind')).toBe('streak');
  expect(container.querySelector('.feedback-wings')).toBeNull();
  fireEvent.change(streak, { target: { value: '' } });
  expect(streak.value).toBe('');
  fireEvent.change(streak, { target: { value: '2' } });
  expect(container.querySelector('.feedback-streak-badge')?.textContent).toBe('2');
  choose('Moment', 'best');
  expect(container.querySelector('.feedback-headline')?.getAttribute('data-kind')).toBe('fastest');
  choose('Moment', 'close');
  expect(container.querySelector('.feedback-close-finish')?.textContent).toContain('10');
  expect(container.querySelector('.feedback-preview-budget, .feedback-preview-score, .feedback-streak-badge')).toBeNull();
});

function mockAnimations() {
  const animation = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: () => ({ cancel: vi.fn() }) });
  onTestFinished(() => {
    if (animation) Object.defineProperty(Element.prototype, 'animate', animation);
    else Reflect.deleteProperty(Element.prototype, 'animate');
  });
}

it('keeps the confirmed score visible when a replay changes the lead', () => {
  mockAnimations();
  const { container, choose } = openFeedback();
  choose('Moment', 'lead');
  expect(container.querySelector('.feedback-headline')?.getAttribute('data-kind')).toBe('lead');
  fireEvent.click(screen.getByRole('button', { name: 'Replay animation' }));
  expect(container.querySelector('.feedback-preview-score')?.textContent).toBe('250');
});

it('uses the live point layout and restores the score when the preview changes', () => {
  mockAnimations();
  const { container, choose } = openFeedback();
  const replay = screen.getByRole('button', { name: 'Replay animation' });
  fireEvent.click(replay);
  const points = [...container.querySelectorAll<HTMLElement>('.duel-score-flight--points')];
  expect(points).toHaveLength(3);
  expect(new Set(points.map(node => node.style.top)).size).toBe(1);
  expect(new Set(points.map(node => node.style.left)).size).toBe(1);
  expect(container.querySelector('.feedback-preview-score')?.textContent).toBe('100');
  choose('Viewport', '320');
  expect(container.querySelector('.feedback-preview-score')?.textContent).toBe('310');
  choose('Moment', 'correct');
  fireEvent.click(replay);
  choose('Moment', 'wrong');
  expect(container.querySelector('.feedback-preview-score')?.textContent).toBe('100');
});

it('previews the same launch point for all match modes', () => {
  mockAnimations();
  const { container, choose } = openFeedback();
  const origins = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Replay animation' }));
    const points = container.querySelectorAll<HTMLElement>('.duel-score-flight--points');
    expect(points).toHaveLength(3);
    return new Set([...points].map(node => node.style.left)).size;
  };
  choose('Preview pacing', 'practice');
  expect(origins()).toBe(1);
  choose('Configure', 'tournament');
  expect(origins()).toBe(1);
  choose('Configure', 'friend');
  expect(origins()).toBe(1);
  choose('Configure', 'ranked');
  expect(origins()).toBe(1);
  choose('Configure', 'practice');
  expect(origins()).toBe(1);
});

it('pauses invalid drafts without turning sound back on or losing the selected moment', () => {
  const { choose } = openFeedback();
  choose('Moment', 'lead');
  fireEvent.click(screen.getByText('Fire, effects and sound'));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Answer, streak and score sounds' }));
  const threshold = screen.getByRole('spinbutton', { name: 'Lightning threshold' });
  fireEvent.change(threshold, { target: { value: '45' } });
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Listen to cue' }).disabled).toBe(true);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Replay animation' }).disabled).toBe(true);
  choose('Configure', 'ranked');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Listen to cue' }).disabled).toBe(true);
  choose('Configure', 'global');
  fireEvent.change(threshold, { target: { value: '10' } });
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Moment' }).value).toBe('lead');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Replay animation' }).disabled).toBe(false);
  expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Listen to cue' }).disabled).toBe(true);
});

it('focuses the invalid mode and preserves the typed milestone list after changing scopes', async () => {
  const { choose, focus } = openFeedback();
  choose('Configure', 'friend');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Use global settings for friend challenges' }));
  choose('Milestone calculation', 'custom');
  const milestones = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Streak milestones' });
  fireEvent.change(milestones(), { target: { value: '3, 3,' } });
  choose('Configure', 'global');
  focus();
  await waitFor(() => expect(document.activeElement).toBe(milestones()));
  expect(milestones().getAttribute('aria-invalid')).toBe('true');
  expect(milestones().value).toBe('3, 3,');
});

it('opens collapsed groups for invalid overrides and leaves valid global values unmarked', async () => {
  const { choose, focus } = openFeedback();
  choose('Configure', 'practice');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Use global settings for practice' }));
  const summary = screen.getByText('Fire, effects and sound');
  fireEvent.click(summary);
  const volume = screen.getByRole('spinbutton', { name: 'Feedback sound volume' });
  fireEvent.change(volume, { target: { value: '101' } });
  choose('Configure', 'global');
  expect(volume.getAttribute('aria-invalid')).toBe('false');
  fireEvent.click(summary);
  expect(summary.closest('details')?.open).toBe(false);
  focus();
  await waitFor(() => expect(document.activeElement).toBe(volume));
  expect(summary.closest('details')?.open).toBe(true);
  expect(volume.getAttribute('aria-invalid')).toBe('true');
  expect(document.getElementById(volume.getAttribute('aria-describedby')!)?.textContent).toContain('0 to 100');
});
