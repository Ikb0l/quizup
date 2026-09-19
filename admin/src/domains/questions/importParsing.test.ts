import { expect, it } from 'vitest';
import { inferMapping, mapImportRow, parseCsv, rowsFromSheet } from './importParsing';
it('preserves quoted commas, escaped quotes and paragraphs in CSV',()=>{
  expect(parseCsv('question,explanation\r\n"Which, one?","A ""quote""\nand a paragraph"')).toEqual([['question','explanation'],['Which, one?','A "quote"\nand a paragraph']]);
  expect(()=>parseCsv('"unfinished')).toThrow('Unclosed');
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
