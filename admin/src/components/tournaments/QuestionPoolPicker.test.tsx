import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import QuestionPoolPicker from './QuestionPoolPicker';
vi.mock('../../hooks/useCategories',()=>({useCategories:()=>({categories:[]})}));
vi.mock('../../domains/questions/api',()=>({useQuestionsQuery:()=>({isFetching:false,data:{total:1,items:[{id:'next-question',category:'private',difficulty:'easy',questionText:'Question 601',options:['A','B']}]}})}));
it('can add a question after more than 500 have already been selected',()=>{
  const onChange=vi.fn(),value=Array.from({length:600},(_,i)=>`question-${i}`);
  render(<QuestionPoolPicker value={value} onChange={onChange}/>);
  expect(screen.getByText('600 selected')).toBeTruthy();
  const checkbox=screen.getByRole('checkbox') as HTMLInputElement;
  expect(checkbox.disabled).toBe(false);fireEvent.click(checkbox);
  expect(onChange).toHaveBeenCalledWith([...value,'next-question']);
});
