import type { OperationsPolicy } from '../../../../lib/tournamentOperations';
import { operationsPreset } from '../../../../lib/tournamentOperations';
import { Input, Select } from '../ui';

export default function OperationsPolicyFields({ value, onChange, sharedEventSettings = false }: { value: OperationsPolicy; onChange: (value: OperationsPolicy) => void; sharedEventSettings?: boolean }) {
  const set = <K extends keyof OperationsPolicy>(key: K, val: OperationsPolicy[K]) => onChange({ ...value, [key]: val });
  return <div className="space-y-4">
    <div className="grid gap-x-6 sm:grid-cols-2">
      <label className="workspace-field"><span>Event schedule</span><Select value={value.mode} onChange={e => onChange(operationsPreset(e.target.value as OperationsPolicy['mode'], value.timezone))}><option value="live">Live event</option><option value="multi_day">Multi-day event</option></Select></label>
      {!sharedEventSettings && <label className="workspace-field"><span>Event timezone</span><Input required value={value.timezone} placeholder="Asia/Tashkent" onChange={e => set('timezone', e.target.value)} /></label>}
      {value.mode === 'multi_day' && <><label className="workspace-field"><span>Daily opening</span><Input type="time" required value={value.dayStart} onChange={e => set('dayStart', e.target.value)} /></label><label className="workspace-field"><span>Daily closing</span><Input type="time" required value={value.dayEnd} onChange={e => set('dayEnd', e.target.value)} /></label></>}
      {([['roundsPerDay', 'Rounds per day', 1, 24], ['windowMinutes', 'Round window · minutes', 5, 720], ['restMinutes', 'Minimum rest · minutes', 0, 240], ['checkinMinutes', 'Day check-in opens · minutes before', 0, 1440], ['noShowMinutes', 'Attendance deadline · minutes', 1, 240], ['disconnectSeconds', 'Disconnect grace · seconds', 30, 600], ['appealMinutes', 'Appeal window · minutes', 0, 10080], ['replayBudget', 'Reserved extra games per round', 0, 10]] as const).filter(([key]) => key !== 'roundsPerDay' || value.mode === 'multi_day').map(([key, label, min, max]) => <label className="workspace-field" key={key}><span>{label}</span><Input required type="number" min={min} max={max} value={value[key]} onChange={e => set(key, Number(e.target.value))} /></label>)}
      {!sharedEventSettings && <label className="workspace-field"><span>Publish results</span><Select value={value.publication} onChange={e => set('publication', e.target.value as OperationsPolicy['publication'])}><option value="manual">After organizer review</option><option value="automatic">After appeals close</option></Select></label>}
    </div>
    <details className="text-sm text-slate-600"><summary className="cursor-pointer">Schedule rules</summary><p className="mt-2">Times use the event timezone. Live rounds open as earlier rounds and rest finish; multi-day rounds follow their calendar. Round windows must cover the longest series and reserved replays. Check-in set to zero disables daily check-in. Both players missing creates a referee case. Multi-day events use human players only. Outages freeze attendance until an organizer reviews the schedule.</p></details>
  </div>;
}
