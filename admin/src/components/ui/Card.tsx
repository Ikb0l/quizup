import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';

type CardVariant = 'glass' | 'solid' | 'soft' | 'danger' | 'success';

type CardProps = HTMLAttributes<HTMLDivElement> & {
  variant?: CardVariant;
  children: ReactNode;
};

const variantClasses: Record<CardVariant, string> = {
  glass: 'glass-card',
  solid: 'bg-white border border-slate-200',
  soft: 'bg-slate-50 border border-slate-200',
  danger: 'bg-rose-50 border border-rose-200',
  success: 'bg-emerald-50 border border-emerald-200',
};

export function Card({ className, variant = 'glass', children, ...props }: CardProps) {
  return (
    <div className={cn('admin-card rounded-xl p-5', variantClasses[variant], className)} {...props}>
      {children}
    </div>
  );
}

export default Card;
