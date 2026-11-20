import { cloneElement, isValidElement, useId, type ReactNode } from 'react';
import { getErrorMessage } from '../../lib/errors';
import { Badge, Button, Input, Select, Section, Textarea } from '../../components/ui';

export { Badge, Button, Input, Select, Section, Textarea };
export function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  const id = useId();
  const input = isValidElement<Record<string, unknown>>(children) ? cloneElement(children, { id, 'aria-describedby': help ? `${id}-help` : undefined }) : children;
  return <div className="season-field"><label htmlFor={id}>{label}</label>{input}{help && <small id={`${id}-help`}>{help}</small>}</div>;
}
export function ErrorNotice({ error }: { error: unknown }) {
  if (!error) return null;
  return <div className="season-notice season-notice--error" data-feedback="notice" role="alert">{getErrorMessage(error)}</div>;
}
export function Timestamp({ value }: { value?: number | null }) {
  return value == null ? <span>Unavailable</span> : <time dateTime={new Date(value).toISOString()} title={new Date(value).toISOString()}>{new Date(value).toLocaleString()}</time>;
}
export function Status({ value, label }: { value: string; label?: string }) {
  const variant = /failed|blocked|cancelled|revoked|disqualified/.test(value) ? 'error' : /pending|review|settling|paused|scheduled/.test(value) ? 'warning' : /active|granted|applied|complete|finalized|eligible|published/.test(value) ? 'success' : 'neutral';
  return <Badge variant={variant}>{label || value.replaceAll('_', ' ')}</Badge>;
}
export function JsonEvidence({ value, label = 'Technical evidence' }: { value: unknown; label?: string }) {
  return <details className="season-evidence"><summary>{label}</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>;
}
export function Metric({ label, value }: { label: string; value: string | number | null | undefined }) {
  return <div className="season-metric"><dt>{label}</dt><dd>{value == null ? 'Unavailable' : typeof value === 'number' ? value.toLocaleString() : value}</dd></div>;
}
export function Empty({ children }: { children: ReactNode }) { return <p className="season-empty">{children}</p>; }
