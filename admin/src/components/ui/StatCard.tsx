import type { ReactNode } from 'react';
import { cn } from './cn';

type Tone = 'primary' | 'success' | 'warning' | 'info';

type StatCardProps = {
  title: string;
  value: string | number;
  subtitle?: string;
  icon?: ReactNode;
  tone?: Tone;
  className?: string;
};

const toneClasses: Record<Tone, string> = {
  primary: 'text-primary-700',
  success: 'text-emerald-700',
  warning: 'text-amber-700',
  info: 'text-primary-600',
};

export function StatCard({ title, value, subtitle, icon, tone = 'primary', className }: StatCardProps) {
  return (
    <div className={cn('admin-stat', className)}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-slate-500">{title}</p>
          <p className="mt-2 text-[30px] font-semibold leading-none tracking-tight text-primary-ink tabular-nums">
            <span key={value} className="admin-stat__value">{typeof value === 'number' ? value.toLocaleString() : value}</span>
          </p>
          {subtitle && <p className="mt-1 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {icon && (
          <div className={cn('admin-stat__icon', toneClasses[tone])} aria-hidden="true">
            {icon}
          </div>
        )}
      </div>
    </div>
  );
}

export default StatCard;
