import { describe, expect, it } from 'vitest';
import { fromZonedDateInput, monthlySeasonDates, toZonedDateInput } from './dates';
describe('season local dates', () => {
  it('round trips independently of the browser timezone, including fractional offsets', () => {
    for (const zone of ['Asia/Tashkent','Asia/Kathmandu','America/New_York','Australia/Lord_Howe']) {
      const ms=Date.parse('2027-01-22T15:15:00Z');
      expect(fromZonedDateInput(toZonedDateInput(ms,zone),zone)).toBe(ms);
    }
  });
  it('rejects invalid dates and nonexistent daylight-saving hours', () => {
    expect(fromZonedDateInput('2027-02-30T12:00','Asia/Tashkent')).toBeNaN();
    expect(fromZonedDateInput('2027-03-14T02:30','America/New_York')).toBeNaN();
    expect(fromZonedDateInput('2027-01-01T12:00','invalid')).toBeNaN();
  });
  it('uses the later occurrence of a repeated daylight-saving hour', () => {
    expect(fromZonedDateInput('2027-11-07T01:30','America/New_York')).toBe(Date.parse('2027-11-07T06:30:00Z'));
  });
  it('keeps the original calendar anchor, leap day and settlement gap', () => {
    const anchor=fromZonedDateInput('2028-01-31T10:00','Asia/Tashkent');
    expect(toZonedDateInput(monthlySeasonDates(anchor,'Asia/Tashkent',1).startsAtMs,'Asia/Tashkent')).toBe('2028-02-29T10:00');
    expect(toZonedDateInput(monthlySeasonDates(anchor,'Asia/Tashkent',2).startsAtMs,'Asia/Tashkent')).toBe('2028-03-31T10:00');
    expect(toZonedDateInput(monthlySeasonDates(anchor,'Asia/Tashkent',0).endsAtMs,'Asia/Tashkent')).toBe('2028-02-28T10:00');
  });
});
