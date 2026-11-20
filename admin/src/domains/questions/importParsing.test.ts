import { expect, it } from 'vitest';
import { inferMapping, mapImportRow, parseCsv, rowsFromSheet } from './importParsing';
it('preserves quoted commas, escaped quotes and paragraphs in CSV',()=>{
  expect(parseCsv('question,explanation\r\n"Which, one?","A ""quote""\nand a paragraph"')).toEqual([['question','explanation'],['Which, one?','A "quote"\nand a paragraph']]);
  expect(()=>parseCsv('"unfinished')).toThrow('Add the missing closing quote in the CSV file.');
});
it('requires unambiguous headers and ignores empty worksheet rows',()=>{
  expect(()=>rowsFromSheet([['question','question']])).toThrow('unique');
  expect(rowsFromSheet([['questionText','correctIndex'],[null,null],['Question',0]])).toEqual([{questionText:'Question',correctIndex:0}]);
});
it('maps snake case fields and converts one-based or textual answers only when explicitly chosen',()=>{
  const row={question_text:'Which?',category:'science',options:'["False","True"]',correct_index:1,isActive:false};
  expect(mapImportRow(row,inferMapping(row),'','one')).toMatchObject({questionText:'Which?',correctIndex:0,options:['False','True'],isActive:false});
  const named={...row,correct_index:'True'};expect(mapImportRow(named,inferMapping(named),'','text').correctIndex).toBe(1);
});

it('maps archived spreadsheet content without treating the string false as active', () => {
  const row = { question_text: 'Archived?', options: '["Yes","No"]', correct_index: '1', is_active: 'FALSE' };
  const mapped = mapImportRow(row, inferMapping(row), 'science', 'one');
  expect(mapped.isActive).toBe(false);
  expect(mapped.correctIndex).toBe(0);
});

it('preserves the answer identity when numbered option slots have gaps', () => {
  for (const mode of ['zero', 'one']) {
    const row = { questionText: 'Which?', option1: 'A', option2: '', option3: 'C', option4: 'D',
      correctIndex: mode === 'one' ? 3 : 2 };
    const mapped = mapImportRow(row, inferMapping(row), 'science', mode);
    expect(mapped.options).toEqual(['A', 'C', 'D']);
    expect(mapped.correctIndex).toBe(1);
  }
  const missing = { questionText: 'Missing?', option1: 'A', option2: '', option3: 'C', correctIndex: 1 };
  expect(mapImportRow(missing, inferMapping(missing), 'science', 'zero').correctIndex).toBe(-1);
});
it('keeps the authored answer across all numbered slots and one-based or zero-based indexes', () => {
  for (const slots of [2, 3, 4, 5, 6]) {
    for (let missing = 0; missing < slots; missing++) {
      const row: Record<string, unknown> = { questionText: 'Choose the answer' };
      for (let slot = 0; slot < slots; slot++) row['option' + (slot + 1)] = slot === missing ? '' : 'Answer ' + slot;
      for (let answer = 0; answer < slots; answer++) {
        for (const mode of ['zero', 'one']) {
          row.correctIndex = answer + (mode === 'one' ? 1 : 0);
          const mapped = mapImportRow(row, inferMapping(row), 'science', mode);
          const choices = mapped.options as string[];
          if (answer === missing) expect(mapped.correctIndex).toBe(-1);
          else expect(choices[mapped.correctIndex as number]).toBe('Answer ' + answer);
        }
      }
    }
  }
});
