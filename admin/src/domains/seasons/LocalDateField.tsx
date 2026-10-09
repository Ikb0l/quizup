import { useState } from 'react';
import { Field, Input } from './components';
import { fromZonedDateInput, toZonedDateInput } from './dates';

export function LocalDateField({label,value,timezone,onChange,disabled=false}:{label:string;value:number;timezone:string;onChange:(ms:number)=>void;disabled?:boolean}) {
  const [input,setInput] = useState(() => toZonedDateInput(value,timezone));
  const display = Number.isFinite(value) ? toZonedDateInput(value,timezone) : input;
  return <Field label={label} help={!Number.isFinite(value) ? 'Enter a valid local time. Some times do not exist when clocks move forward.' : timezone}><Input type="datetime-local" value={display} disabled={disabled} aria-invalid={!Number.isFinite(value)} onChange={e => {setInput(e.target.value);onChange(fromZonedDateInput(e.target.value,timezone));}}/></Field>;
}
