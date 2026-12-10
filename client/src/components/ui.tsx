import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import type { BotStatus, RunMode } from '../lib/types';
import { statusCopy } from '../lib/format';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md' | 'lg';

const VARIANT: Record<Variant, string> = {
  primary:
    'bg-brand text-white border border-transparent hover:bg-brand-hover active:translate-y-px shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]',
  secondary: 'bg-surface text-ink border border-line hover:border-line-strong hover:bg-surface-2',
  ghost: 'bg-transparent text-ink-soft border border-transparent hover:bg-surface-2 hover:text-ink',
  danger: 'bg-surface text-stop border border-line hover:border-stop hover:bg-stop-soft'
};

const SIZE: Record<Size, string> = {
  sm: 'h-9 px-3 text-[13px] gap-1.5 rounded-lg',
  md: 'h-11 px-4 text-sm gap-2 rounded-lg',
  lg: 'h-12 px-5 text-[15px] gap-2 rounded-lg'
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
}

/** Every button clears the 44px touch target at md/lg; sm is 36px for dense rows. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, children, className = '', disabled, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={`inline-flex select-none items-center justify-center font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 size={16} className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function IconButton({
  label,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`inline-flex h-11 w-11 items-center justify-center rounded-lg border border-transparent text-muted transition hover:bg-surface-2 hover:text-ink ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`card ${className}`}>{children}</div>;
}

export function SectionTitle({
  title,
  hint,
  action
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-end justify-between gap-4">
      <div>
        <h2 className="text-[15px] font-semibold tracking-tight text-ink">{title}</h2>
        {hint ? <p className="mt-0.5 text-[13px] text-muted">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

const TONE: Record<'live' | 'wait' | 'stop' | 'idle', string> = {
  live: 'border-live/25 bg-live-soft text-live',
  wait: 'border-wait/25 bg-wait-soft text-wait',
  stop: 'border-stop/25 bg-stop-soft text-stop',
  idle: 'border-line bg-surface-2 text-muted'
};

const DOT: Record<'live' | 'wait' | 'stop' | 'idle', string> = {
  live: 'bg-live',
  wait: 'bg-wait',
  stop: 'bg-stop',
  idle: 'bg-muted/60'
};

export function StatusPill({ status, compact = false }: { status: BotStatus; compact?: boolean }) {
  const copy = statusCopy(status);
  return (
    <span
      title={copy.hint}
      className={`inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[11.5px] font-medium ${TONE[copy.tone]}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${DOT[copy.tone]} ${copy.tone === 'wait' ? 'animate-pulse' : ''}`} />
      {compact && copy.tone === 'live' ? 'In game' : copy.label}
    </span>
  );
}

export function ModeBadge({ mode }: { mode: RunMode }) {
  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-full border border-line bg-surface-2 px-2 text-[11.5px] font-medium text-ink-soft">
      {mode === 'cloud' ? '24/7 cloud' : 'On my PC'}
    </span>
  );
}

export function EditionBadge({ edition }: { edition: 'java' | 'bedrock' }) {
  return (
    <span className="inline-flex h-6 items-center rounded-full border border-line bg-surface px-2 text-[11px] font-medium uppercase tracking-wide text-muted">
      {edition === 'java' ? 'Java' : 'Bedrock'}
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled
}: {
  checked: boolean;
  onChange(next: boolean): void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex min-h-[44px] items-center justify-between gap-4 py-1 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}
    >
      <span>
        <span className="block text-sm font-medium text-ink">{label}</span>
        {description ? <span className="mt-0.5 block text-[13px] leading-snug text-muted">{description}</span> : null}
      </span>
      <span className="relative inline-flex shrink-0">
        <input
          type="checkbox"
          className="peer sr-only"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="h-6 w-11 rounded-full border border-line-strong bg-surface-2 transition-colors peer-checked:border-brand peer-checked:bg-brand peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand" />
        <span className="pointer-events-none absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-5" />
      </span>
    </label>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-ink-soft">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-[12.5px] text-stop">{error}</p>
      ) : hint ? (
        <p className="text-[12.5px] leading-snug text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export const inputClass =
  'h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink placeholder:text-muted/70 transition-colors focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15 disabled:opacity-60';

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label
}: {
  value: T;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange(next: T): void;
  label: string;
}) {
  return (
    <div className="grid gap-2" role="radiogroup" aria-label={label} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3 text-sm font-medium transition ${
              active
                ? 'border-brand bg-brand-soft text-brand'
                : 'border-line bg-surface text-ink-soft hover:border-line-strong'
            }`}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** Fixed-height skeleton so nothing shifts when data arrives (CLS = 0). */
export function BotCardSkeleton() {
  return (
    <div className="card min-h-[196px] p-4" aria-hidden>
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="skeleton h-10 w-10 rounded-lg" />
          <div className="space-y-2">
            <div className="skeleton h-3.5 w-28 rounded" />
            <div className="skeleton h-3 w-20 rounded" />
          </div>
        </div>
        <div className="skeleton h-6 w-16 rounded-full" />
      </div>
      <div className="mt-5 space-y-2">
        <div className="skeleton h-3 w-36 rounded" />
        <div className="skeleton h-3 w-24 rounded" />
      </div>
      <div className="mt-5 flex gap-2">
        <div className="skeleton h-11 flex-1 rounded-lg" />
        <div className="skeleton h-11 w-24 rounded-lg" />
      </div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action
}: {
  icon: ReactNode;
  title: string;
  body: string;
  action: ReactNode;
}) {
  return (
    <div className="card flex flex-col items-center px-6 py-14 text-center">
      <div className="flex h-14 w-14 items-center justify-center rounded-xl border border-line bg-surface-2 text-ink-soft">
        {icon}
      </div>
      <h3 className="mt-4 text-base font-semibold text-ink">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted">{body}</p>
      <div className="mt-5">{action}</div>
    </div>
  );
}
