import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createDefaultSeasonRules } from '../../../../server/src/shared/seasons';
import { CosmeticLibrary } from './CosmeticLibrary';

function Fixture() { const [rules,setRules]=useState(createDefaultSeasonRules); return <><CosmeticLibrary rules={rules} onAdd={patch=>setRules({...rules,...patch})}/><output>{rules.rewards.length} selected · {rules.rewardRules.length} rules</output></>; }
it('filters the full installed collection and adds a theme once with visible feedback', () => {
  render(<Fixture/>);
  expect(screen.getByText('7 rewards shown')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Reward theme'),{target:{value:''}});
  expect(screen.getByText('70 rewards shown')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Reward type'),{target:{value:'frame'}});
  expect(screen.getByText('20 rewards shown')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search rewards'),{target:{value:'Dreamkeeper'}});
  expect(screen.getByText('1 rewards shown')).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Add Dreamkeeper'}));
  expect(screen.getByText('1 selected · 1 rules')).toBeTruthy();
  expect((screen.getByRole('button',{name:'Dreamkeeper added'}) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Reward theme'),{target:{value:'nocturne'}});
  fireEvent.click(screen.getByRole('button',{name:'Add theme rewards'}));
  expect(screen.getByText('7 selected · 7 rules')).toBeTruthy();
  expect((screen.getByRole('button',{name:'Add theme rewards'}) as HTMLButtonElement).disabled).toBe(true);
});
