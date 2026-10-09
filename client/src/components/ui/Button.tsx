import { forwardRef, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';
import { cn } from '../../lib/utils/cn';
import { buttonVariants, primaryButtonVariants, pulsingButtonVariants } from '../../lib/animations/variants';
import { useMotionEnabled } from '../../hooks/useMotionEnabled';
import '../../styles/button-feedback.css';

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'success' | 'danger' | 'gaming';
type ButtonSize = 'sm' | 'md' | 'lg' | 'xl' | 'icon';

interface ButtonProps extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  loading?: boolean;
  pulsing?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  children: ReactNode;
}

const variantStyles: Record<ButtonVariant, string> = {
  primary: 'bk-button--primary',
  secondary: 'bk-button--secondary',
  ghost: 'bk-button--ghost',
  success: 'bk-button--success',
  danger: 'bk-button--danger',
  gaming: 'bk-button--primary',
};

const sizeStyles: Record<ButtonSize, string> = {
  sm: 'min-h-11 px-3 py-2 text-sm rounded-md gap-1.5',
  md: 'min-h-11 px-4 py-2 text-base rounded-md gap-2',
  lg: 'min-h-12 px-6 py-3 text-lg rounded-md gap-2',
  xl: 'min-h-14 px-8 py-3 text-xl rounded-md gap-3 font-bold',
  icon: 'h-11 w-11 rounded-full',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      variant = 'primary',
      size = 'md',
      fullWidth = false,
      loading = false,
      pulsing = false,
      leftIcon,
      rightIcon,
      children,
      className,
      disabled,
      type = 'button',
      ...props
    },
    ref
  ) => {
    const motionEnabled = useMotionEnabled();
    const unavailable = disabled || loading;
    const motionVariants = variant === 'primary' || variant === 'gaming'
      ? (pulsing ? pulsingButtonVariants : primaryButtonVariants)
      : buttonVariants;

    return (
      <motion.button
        ref={ref}
        type={type}
        variants={motionVariants}
        initial={false}
        animate={motionEnabled && pulsing && !unavailable ? 'animate' : 'initial'}
        whileHover={motionEnabled && !unavailable ? 'hover' : undefined}
        whileTap={motionEnabled && !unavailable ? 'tap' : undefined}
        transition={motionEnabled ? { type: 'spring', stiffness: 500, damping: 32 } : { duration: 0 }}
        className={cn(
          'bk-button relative inline-flex items-center justify-center font-body font-medium',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          'no-select',
          variantStyles[variant],
          sizeStyles[size],
          fullWidth && 'w-full',
          className
        )}
        disabled={unavailable}
        aria-busy={loading || undefined}
        data-motion={motionEnabled ? 'running' : 'reduced'}
        {...props}
      >
        <span className="bk-button__content" style={{ opacity: loading ? 0 : 1 }}>
          {leftIcon && <span className="flex-shrink-0">{leftIcon}</span>}
          <span>{children}</span>
          {rightIcon && <span className="flex-shrink-0">{rightIcon}</span>}
        </span>
        {loading && (
          <svg
            className="bk-button__spinner h-5 w-5"
            aria-hidden="true"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
            />
          </svg>
        )}
      </motion.button>
    );
  }
);

Button.displayName = 'Button';

export default Button;
