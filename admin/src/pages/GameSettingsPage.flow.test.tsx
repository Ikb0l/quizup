import { StrictMode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GameSettingsPage from './GameSettingsPage';
import { GAME_SETTINGS_QUERY_KEY } from '../domains/gameSettings/api';
import { gameSettingsResponseSchema } from '../domains/gameSettings/contracts';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('../lib/nakama', () => ({ adminNakama: { onAuthLoss: vi.fn() }, default: { rpc } }));
vi.mock('../hooks/useRBAC', () => ({ useRBAC: () => ({ canPerform: () => false }) }));
vi.mock('../domains/jobs/api', () => ({
  fetchRankedResetStatus: vi.fn(),
  useContinueRankedResetMutation: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useStartRankedResetMutation: () => ({ isPending: false, mutateAsync: vi.fn() }),
}));

const profiles = { rankedPreset: 'balanced', practicePreset: 'fast', tournamentPreset: 'classic' };
type SettingsPayload = Record<string, unknown> & {
  flowPacingProfiles: typeof profiles & { revealDelayMs?: number | null; questionReadMs?: number | null; roundIntroMs?: number | null };
};
let saved: SettingsPayload;
let updates: SettingsPayload[];
let loseNextSaveResponse = false;
let completedOperations: Map<string, number>;

function response() {
  const pacing = {
    preset: 'classic',
    countdownSeconds: 3,
    revealDelayMs: saved.flowPacingProfiles.revealDelayMs ?? 3000,
    revealSuspenseMs: 100,
    revealRevealMs: 200,
    revealEffectsMs: 200,
    revealScoresMs: 200,
    roundPulseEnabled: true,
    roundPulseStartDelayMs: 0,
    roundPulseCompleteDelayMs: 300,
  };
  return {
    ...structuredClone(saved),
    flowPacingResolved: { ranked: pacing, practice: pacing, tournament: pacing },
  };
}

beforeEach(() => {
  updates = [];
  loseNextSaveResponse = false;
  completedOperations = new Map();
  saved = {
    configRevision: 0,
    questionsPerMatchNormal: 7,
    questionsPerMatchVocabulary: 9,
    timePerQuestion: 20,
    communityOnlineThreshold: 14,
    flowPacingProfiles: { ...profiles },
  };
  rpc.mockReset();
  rpc.mockImplementation(async (name: string, payload: SettingsPayload) => {
    if (name === 'get_game_settings') return response();
    if (name === 'admin_update_game_settings') {
      updates.push(structuredClone(payload));
      const operationId = String(payload.operationId);
      if (completedOperations.has(operationId)) return { success: true, configRevision: completedOperations.get(operationId) };
      if (payload.expectedConfigRevision !== saved.configRevision) {
        return { success: false, conflict: true, currentRevision: saved.configRevision };
      }
      saved = { ...structuredClone(payload), configRevision: Number(saved.configRevision) + 1 };
      completedOperations.set(operationId, Number(saved.configRevision));
      if (loseNextSaveResponse) { loseNextSaveResponse = false; throw new Error('Network response lost'); }
      return { success: true, configRevision: saved.configRevision };
    }
    throw new Error(`Unexpected RPC: ${name}`);
  });
});

async function openPage(section = 'Match pacing') {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, refetchOnWindowFocus: false },
      mutations: { retry: false },
    },
  });
  const view = render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <GameSettingsPage />
      </QueryClientProvider>
    </StrictMode>
  );
  fireEvent.click(await screen.findByRole('tab', { name: 'Match pacing' }));
  const input = await screen.findByRole<HTMLInputElement>('spinbutton', { name: /Time between rounds/ });
  await waitFor(() =>
    expect(input.value).toBe(
      saved.flowPacingProfiles.revealDelayMs == null
        ? ''
        : String(saved.flowPacingProfiles.revealDelayMs / 1000)
    )
  );
  if (section !== 'Match pacing') fireEvent.click(screen.getByRole('tab', { name: section }));
  return { client, view, input };
}

async function save() {
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
  await screen.findByText('Settings saved successfully!');
}

it('keeps drafts across settings sections and saves them together', async () => {
  const { input } = await openPage();
  fireEvent.change(input, { target: { value: '2' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Ranked conduct' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Reconnect window (seconds)' }), { target: { value: '75' } });
  expect(screen.queryByRole('spinbutton', { name: /Time between rounds/ })).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: 'Match pacing' }));
  expect(input.value).toBe('2');
  await save();
  expect(updates[0].rankedConductPolicy).toMatchObject({ reconnectSeconds: 75 });
  expect(updates[0].flowPacingProfiles.revealDelayMs).toBe(2000);
});

it('uses keyboard navigation and sends the error shortcut to the hidden invalid section', async () => {
  await openPage('Ranked conduct');
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Total disconnect allowance (seconds)' }), { target: { value: '30' } });
  const conductTab = screen.getByRole('tab', { name: 'Ranked conduct' });
  fireEvent.keyDown(conductTab, { key: 'Home' });
  expect(screen.getByRole('tab', { name: 'Match rules' }).getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Match rules' }));
  fireEvent.click(screen.getByRole('button', { name: 'Fix the highlighted fields to save.' }));
  expect(screen.getByRole('tab', { name: 'Ranked conduct' }).getAttribute('aria-selected')).toBe('true');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('spinbutton', { name: 'Total disconnect allowance (seconds)' })));
});

it('keeps the entire editor locked until the saved settings finish reloading', async () => {
  const { input } = await openPage();
  const original = rpc.getMockImplementation()!;
  let finishRead!: () => void;
  const readGate = new Promise<void>(resolve => { finishRead = resolve; });
  rpc.mockImplementation(async (name, payload) => {
    if (name === 'get_game_settings') await readGate;
    return original(name, payload);
  });
  fireEvent.change(input, { target: { value: '2' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
  await waitFor(() => expect(updates).toHaveLength(1));
  // Covers fields outside the new conduct section as well as both save bars.
  for (const field of screen.getAllByRole<HTMLInputElement>('spinbutton')) expect(field.matches(':disabled')).toBe(true);
  for (const button of screen.getAllByRole<HTMLButtonElement>('button', { name: 'Reset Changes' })) expect(button.disabled).toBe(true);
  await act(async () => { finishRead(); });
  await screen.findByText('Settings saved successfully!');
  expect(input.matches(':disabled')).toBe(false);
  expect(input.value).toBe('2');
});

it('preserves the submitted draft and retry identity when saving succeeds but refreshing fails', async () => {
  const { input } = await openPage();
  const original = rpc.getMockImplementation()!;
  let failReads = true;
  rpc.mockImplementation(async (name, payload) => {
    if (name === 'get_game_settings' && failReads) throw new Error('Read unavailable');
    return original(name, payload);
  });
  fireEvent.change(input, { target: { value: '2' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
  await screen.findByText(/Settings saved. Choose Save Settings again to verify/);
  expect(input.value).toBe('2');
  expect(screen.queryByText('Settings saved successfully!')).toBeNull();
  failReads = false;
  await save();
  expect(updates).toHaveLength(2);
  expect(updates[1].operationId).toBe(updates[0].operationId);
  expect(saved.configRevision).toBe(1);
  expect(input.value).toBe('2');
});

it('saves ranked conduct controls together and reloads the persisted policy', async () => {
  const page = await openPage('Ranked conduct');
  const reconnect = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Reconnect window (seconds)' });
  expect(reconnect.value).toBe('60');
  fireEvent.change(reconnect, { target: { value: '45' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: '1st incident' }), { target: { value: '10' } });
  await save();
  expect(updates[0].rankedConductPolicy).toMatchObject({ version: 2, reconnectSeconds: 45, totalDisconnectSeconds: 90,
    cooldownMinutes: [10, 15, 60, 360, 1440], afkWarningQuestions: 2, afkForfeitQuestions: 3 });
  page.view.unmount();
  await openPage('Ranked conduct');
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Reconnect window (seconds)' }).value).toBe('45');
});

describe('Round reveal override contract', () => {
  it.each([undefined, null, 0, 1000, 10000])('retains %s without coercing zero or null', (value) => {
    const data = gameSettingsResponseSchema.parse({
      configRevision: 0,
      flowPacingProfiles: { ...profiles, revealDelayMs: value },
    });
    expect(data.flowPacingProfiles?.revealDelayMs).toBe(value);
  });

  it.each([-1, 10001, 0.5, '1000', NaN])('rejects invalid API delay %s', (value) => {
    expect(
      gameSettingsResponseSchema.safeParse({ configRevision: 0, flowPacingProfiles: { ...profiles, revealDelayMs: value } })
        .success
    ).toBe(false);
  });
});

describe('Time between rounds control', () => {
  it('retries a lost save response with the same operation identity', async () => {
    const { input } = await openPage();
    fireEvent.change(input, { target: { value: '2' } });
    loseNextSaveResponse = true;
    fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
    await screen.findByText(/Connection interrupted/);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
    await screen.findByText('Settings saved successfully!');
    expect(updates[0].operationId).toBe(updates[1].operationId);
    expect(saved.configRevision).toBe(1);
  });
  it('preserves edited input when another admin saved the loaded revision first', async () => {
    const { input } = await openPage();
    fireEvent.change(input, { target: { value: '2' } });
    saved.configRevision = 1;
    fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
    await screen.findByText(/Settings changed in another admin session/);
    expect(input.value).toBe('2');
    expect(updates[0].expectedConfigRevision).toBe(0);
    expect(saved.flowPacingProfiles.revealDelayMs).toBeUndefined();
  });
  it.each([
    ['0', 0],
    ['1', 1000],
    ['0.1', 100],
    ['10', 10000],
  ] as const)(
    'saves %s seconds as %s milliseconds and retains it after reload',
    async (seconds, milliseconds) => {
      const page = await openPage();
      expect(page.input.min).toBe('0');
      expect(page.input.max).toBe('10');
      expect(page.input.step).toBe('0.001');
      fireEvent.change(page.input, { target: { value: seconds } });
      await save();
      expect(updates).toHaveLength(1);
      expect(updates[0].flowPacingProfiles).toEqual({ ...profiles, revealDelayMs: milliseconds });
      expect(updates[0]).toMatchObject({
        questionsPerMatchNormal: 7,
        questionsPerMatchVocabulary: 9,
        timePerQuestion: 20,
        communityOnlineThreshold: 14,
      });
      expect(screen.getByText(`Ranked countdown/reveal: 3s / ${milliseconds}ms`)).toBeTruthy();
      page.view.unmount();
      page.client.clear();
      const reloaded = await openPage();
      expect(reloaded.input.value).toBe(seconds);
    }
  );

  it.each(['blank', 'Use preset'])(
    'clears a saved override with %s and sends explicit null',
    async (method) => {
      saved.flowPacingProfiles.revealDelayMs = 1000;
      const page = await openPage();
      if (method === 'blank') fireEvent.change(page.input, { target: { value: '' } });
      else fireEvent.click(screen.getByRole('button', { name: 'Use preset' }));
      await save();
      expect(updates[0].flowPacingProfiles.revealDelayMs).toBeNull();
      expect(page.input.value).toBe('');
      expect(screen.getByText('Ranked countdown/reveal: 3s / 3000ms')).toBeTruthy();
      page.view.unmount();
      page.client.clear();
      expect((await openPage()).input.value).toBe('');
    }
  );

  it.each(['-0.1', '10.1', '0.0001'])('blocks invalid seconds %s before sending an update', async (value) => {
    const page = await openPage();
    fireEvent.change(page.input, { target: { value } });
    expect(page.input.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toContain('Enter 0–10 seconds');
    for (const button of screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' })) {
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    expect(updates).toHaveLength(0);
  });

  it('retains the delay and preset draft during a server refresh, then saves both', async () => {
    saved.flowPacingProfiles.revealDelayMs = 2500;
    const page = await openPage();
    fireEvent.change(page.input, { target: { value: '1' } });
    const rankedPreset = document.querySelector<HTMLSelectElement>('#settings-flow select')!;
    fireEvent.change(rankedPreset, { target: { value: 'turbo' } });
    expect(page.input.value).toBe('1');
    saved = { ...saved, communityOnlineThreshold: 15 };
    await act(async () => {
      await page.client.invalidateQueries({ queryKey: GAME_SETTINGS_QUERY_KEY });
    });
    expect(page.input.value).toBe('1');
    expect(rankedPreset.value).toBe('turbo');
    await save();
    expect(updates[0].flowPacingProfiles).toEqual({
      ...profiles,
      rankedPreset: 'turbo',
      revealDelayMs: 1000,
    });
  });

  it('accepts a new server override when the draft is clean and Reset Changes restores it', async () => {
    const page = await openPage();
    saved.flowPacingProfiles.revealDelayMs = 0;
    await act(async () => {
      await page.client.invalidateQueries({ queryKey: GAME_SETTINGS_QUERY_KEY });
    });
    await waitFor(() => expect(page.input.value).toBe('0'));
    fireEvent.change(page.input, { target: { value: '1' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset Changes' })[0]);
    expect(page.input.value).toBe('0');
    expect((screen.getAllByRole('button', { name: 'Reset Changes' })[0] as HTMLButtonElement).disabled).toBe(true);
  });
});


describe('Question reading and round introduction timing', () => {
  it('shows fixed two-second reading and saves round timing without changing the answer duration', async () => {
    const page = await openPage();
    const reading = screen.getByLabelText('Question reading time');
    const round = screen.getByRole<HTMLSelectElement>('combobox', { name: /Round introduction/ });
    expect(reading.textContent).toBe('2 seconds'); expect(round.value).toBe('1200');
    expect(screen.queryByRole('combobox', { name: /Question reading time/ })).toBeNull();
    fireEvent.change(round, { target: { value: '800' } });
    await save();
    expect(updates[0].flowPacingProfiles).toMatchObject({ roundIntroMs: 800 });
    expect(updates[0].timePerQuestion).toBe(20);
    page.view.unmount(); page.client.clear(); await openPage();
    expect(screen.getByLabelText('Question reading time').textContent).toBe('2 seconds');
  });
  it('retains explicit zero and rejects malformed sequence timing in the API contract', () => {
    const result = gameSettingsResponseSchema.parse({ configRevision: 0, flowPacingProfiles: { ...profiles, questionReadMs: 0, roundIntroMs: null } });
    expect(result.flowPacingProfiles?.questionReadMs).toBe(0);
    expect(result.flowPacingProfiles?.roundIntroMs).toBeNull();
    expect(gameSettingsResponseSchema.safeParse({ configRevision: 0, flowPacingProfiles: { ...profiles, questionReadMs: -1 } }).success).toBe(false);
  });
});

it('edits cooldowns in readable units and persists exact minutes', async () => {
  await openPage('Ranked conduct');
  const third = screen.getByRole<HTMLInputElement>('spinbutton', { name: '3rd incident' });
  const fourth = screen.getByRole<HTMLInputElement>('spinbutton', { name: '4th incident' });
  const fifth = screen.getByRole<HTMLInputElement>('spinbutton', { name: '5th incident and later' });
  expect(third.value).toBe('1'); expect(fourth.value).toBe('6'); expect(fifth.value).toBe('1');
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '3rd incident unit' }).value).toBe('hours');
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '5th incident and later unit' }).value).toBe('days');
  fireEvent.change(screen.getByRole('combobox', { name: '3rd incident unit' }), { target: { value: 'minutes' } });
  expect(third.value).toBe('1');
  expect(third.getAttribute('aria-invalid')).toBe('true');
  fireEvent.change(third, { target: { value: '90' } });
  fireEvent.change(fourth, { target: { value: '8' } });
  fireEvent.change(fifth, { target: { value: '2' } });
  await save();
  expect(updates[0].rankedConductPolicy).toMatchObject({ cooldownMinutes: [5, 15, 90, 480, 2880] });
});

it('blocks all save controls for invalid conduct and restores the policy on reset', async () => {
  await openPage('Ranked conduct');
  const total = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Total disconnect allowance (seconds)' });
  fireEvent.change(total, { target: { value: '30' } });
  expect(total.getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByText(/total allowance must be at least/)).toBeTruthy();
  for (const button of screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' })) {
    expect(button.disabled).toBe(true); fireEvent.click(button);
  }
  expect(updates).toHaveLength(0);
  fireEvent.click(screen.getAllByRole('button', { name: 'Reset Changes' })[0]);
  expect(total.value).toBe('90'); expect(total.getAttribute('aria-invalid')).toBe('false');
});

it('does not save blank or fractional cooldowns and preserves drafts during a background refresh', async () => {
  const { client } = await openPage('Ranked conduct');
  const first = screen.getByRole<HTMLInputElement>('spinbutton', { name: '1st incident' });
  fireEvent.change(first, { target: { value: '' } });
  expect(first.value).toBe(''); expect(first.getAttribute('aria-invalid')).toBe('true');
  await act(async () => { await client.invalidateQueries({ queryKey: GAME_SETTINGS_QUERY_KEY }); });
  expect(first.value).toBe('');
  fireEvent.change(first, { target: { value: '1.5' } });
  expect(first.getAttribute('aria-invalid')).toBe('true');
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' })[0].disabled).toBe(true);
  fireEvent.change(first, { target: { value: '5' } });
  expect(first.getAttribute('aria-invalid')).toBe('false');
});

it('starts with the existing sound mix and persists feedback presets and sparse mode overrides', async () => {
  const page = await openPage('Match feedback');
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Presentation preset' }).value).toBe('balanced');
  fireEvent.click(screen.getByText('Fire, effects and sound', { exact: true }));
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Feedback sound volume' }).value).toBe('100');
  fireEvent.change(screen.getByRole('combobox', { name: 'Presentation preset' }), { target: { value: 'energetic' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Configure' }), { target: { value: 'friend' } });
  const inherit = screen.getByRole('checkbox', { name: 'Use global settings for friend challenges' });
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Celebration hold' }).disabled).toBe(true);
  fireEvent.click(inherit);
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Celebration hold' }), { target: { value: '2800' } });
  await save();
  expect(updates[0].matchFeedback).toMatchObject({ version: 1, global: { intensity: 'strong', soundGain: 100, personalBests: true }, overrides: { friend: { headlineHoldMs: 2800 } } });
  expect(Object.keys((updates[0].matchFeedback as { overrides: object }).overrides)).toEqual(['friend']);
  page.view.unmount(); await openPage('Match feedback');
  fireEvent.change(screen.getByRole('combobox', { name: 'Configure' }), { target: { value: 'friend' } });
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Celebration hold' }).value).toBe('2800');
});

it('blocks invalid feedback thresholds and milestones without discarding the typed draft', async () => {
  await openPage('Match feedback');
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Lightning threshold' }), { target: { value: '40' } });
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' }).every(button => button.disabled)).toBe(true);
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Lightning threshold' }), { target: { value: '15' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Milestone calculation' }), { target: { value: 'custom' } });
  const milestones = screen.getByRole<HTMLInputElement>('textbox', { name: 'Streak milestones' });
  fireEvent.change(milestones, { target: { value: '3, 3,' } });
  expect(milestones.value).toBe('3, 3,');
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' }).every(button => button.disabled)).toBe(true);
  expect(updates).toHaveLength(0);
  fireEvent.change(milestones, { target: { value: '2, 4, 7' } });
  await save();
  expect(updates[0].matchFeedback).toMatchObject({ global: { milestones: [2, 4, 7] } });
});

it('resets feedback drafts and removes inherited mode overrides', async () => {
  await openPage('Match feedback');
  fireEvent.change(screen.getByRole('combobox', { name: 'Configure' }), { target: { value: 'practice' } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Use global settings for practice' }));
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Celebration hold' }), { target: { value: '2500' } });
  fireEvent.click(screen.getByRole('button', { name: 'Use global' }));
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Celebration hold' }).value).toBe('2000');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Use global settings for practice' }));
  await save();
  expect(updates[0].matchFeedback).toMatchObject({ overrides: {} });
  fireEvent.change(screen.getByRole('combobox', { name: 'Configure' }), { target: { value: 'global' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'Presentation preset' }), { target: { value: 'subtle' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Reset Changes' })[0]);
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Presentation preset' }).value).toBe('balanced');
});

it('uses the same textured SVG fire and point packets in the draft preview and respects reduced motion', async () => {
  const { input } = await openPage();
  fireEvent.change(input, { target: { value: '5' } });
  fireEvent.click(screen.getByRole('tab', { name: 'Match feedback' }));
  expect(document.querySelector('.feedback-headline[data-kind="streak"]')).not.toBeNull();
  expect(document.querySelector('.feedback-fire[data-motion="on"] svg image')).not.toBeNull();
  expect(document.querySelectorAll('.feedback-fire__wisps')).toHaveLength(5);
  expect(document.querySelectorAll('[data-packet-points]')).toHaveLength(3);
  expect(document.querySelector('.feedback-headline__number')?.textContent).toBe('5×');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Reduced motion' }));
  expect(document.querySelector('.feedback-headline')).toBeNull();
  expect(document.querySelector('.feedback-summary')).not.toBeNull();
  expect(document.querySelector('.feedback-fire[data-motion="off"]')).not.toBeNull();
  expect(updates).toHaveLength(0);
});

it('retains feedback drafts on stale revision conflicts', async () => {
  await openPage('Match feedback');
  fireEvent.change(screen.getByRole('spinbutton', { name: 'Celebration hold' }), { target: { value: '2600' } });
  saved.configRevision = 2;
  fireEvent.click(screen.getAllByRole('button', { name: 'Save Settings' })[0]);
  await screen.findByText(/another admin|changed.*saving|newer.*settings/i);
  expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Celebration hold' }).value).toBe('2600');
  expect(screen.queryByText('Settings saved successfully!')).toBeNull();
});

it.each(['reduced motion', 'mute', 'unmount'])('cancels pending score sound previews after %s', async reason => {
  const { view } = await openPage('Match feedback');
  fireEvent.click(screen.getByText('Fire, effects and sound', { exact: true }));
  let finishCue!: () => void;
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementationOnce(() => new Promise<void>(resolve => { finishCue = resolve; }))
    .mockResolvedValue(undefined);
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Listen to cue' }));
    expect(play).toHaveBeenCalledTimes(1);
    if (reason === 'unmount') view.unmount();
    else fireEvent.click(screen.getByRole('checkbox', { name: reason === 'mute' ? 'Answer, streak and score sounds' : 'Reduced motion' }));
    await act(async () => { finishCue(); });
    await act(async () => { vi.advanceTimersByTime(1500); });
    expect(play).toHaveBeenCalledTimes(1);
  } finally {
    view.unmount(); vi.useRealTimers(); play.mockRestore(); pause.mockRestore();
  }
});

it('Reset Changes discards invalid feedback values', async () => {
  await openPage('Match feedback');
  const lightning = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Lightning threshold' });
  const baseline = lightning.value;
  fireEvent.change(lightning, { target: { value: '40' } });
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' }).every(button => button.disabled)).toBe(true);
  fireEvent.click(screen.getAllByRole('button', { name: 'Reset Changes' })[0]);
  expect(lightning.value).toBe(baseline);
});

it('preserves invalid number drafts until corrected, including limits in other sections', async () => {
  await openPage('Match rules');
  const change = (field: string, value: string) => {
    const control = document.getElementById('match-' + field) as HTMLInputElement;
    fireEvent.change(control, { target: { value } });
    return control;
  };
  const saves = () => screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' });
  const count = change('questionsPerMatchNormal', '');
  expect(count.value).toBe('');
  expect(saves().every(button => button.disabled)).toBe(true);
  change('questionsPerMatchNormal', '2.75');
  expect(count.value).toBe('2.75');
  expect(count.getAttribute('aria-invalid')).toBe('true');
  change('questionsPerMatchNormal', '55');
  expect(count.getAttribute('aria-invalid')).toBe('true');
  change('maxQuestionsPerMatchNormal', '56');
  expect(count.hasAttribute('aria-invalid')).toBe(false);
  fireEvent.click(screen.getByRole('tab', { name: 'Bot difficulty' }));
  change('minDelayMs', '2900');
  fireEvent.click(screen.getByRole('tab', { name: 'Notifications' }));
  fireEvent.click(screen.getByText('Fix the highlighted fields to save.'));
  await waitFor(() => expect(document.activeElement?.id).toBe('match-minDelayMs'));
  change('maxDelayMs', '3000');
  expect(saves().every(button => !button.disabled)).toBe(true);
  await save();
  expect(updates[0]).toMatchObject({ questionsPerMatchNormal: 55, tournamentBotMinDelayMs: 2900 });
});

it('validates broadcast links and allows zero Telegram messages per run', async () => {
  await openPage('Notifications');
  const link = screen.getByRole('textbox', { name: /Telegram Mini App/ });
  fireEvent.change(link, { target: { value: 'https://t.me/test_bot?startapp=permanent' } });
  expect(link.getAttribute('aria-invalid')).toBe('true');
  expect(screen.getAllByRole<HTMLButtonElement>('button', { name: 'Save Settings' }).every(button => button.disabled)).toBe(true);
  fireEvent.change(link, { target: { value: 'https://t.me/test_bot?startapp={payload}' } });
  fireEvent.change(screen.getByRole('spinbutton', {name: /Telegram Dispatch/}), {target: {value: '0'}});
  await save();
  expect(updates[0]).toMatchObject({telegramDispatchPerRun: 0, telegramMiniappDeeplinkBase: 'https://t.me/test_bot?startapp={payload}'});
});

it('shows the unsaved countdown and reveal timing before making a request', async () => {
  const { input } = await openPage();
  fireEvent.change(screen.getByLabelText('Ranked Flow'), { target: { value: 'turbo' } });
  expect(screen.getByText('Ranked countdown/reveal: 1s / 250ms')).toBeTruthy();
  fireEvent.change(input, { target: { value: '0.457' } });
  expect(input.validity.stepMismatch).toBe(false);
  expect(screen.getByText('Ranked countdown/reveal: 1s / 457ms')).toBeTruthy();
  expect(updates).toHaveLength(0);
});
