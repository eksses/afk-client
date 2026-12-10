import type { ReactNode } from 'react';
import { AlertTriangle, Check, Info, Loader2 } from 'lucide-react';
import { Card } from '../ui';

/** Small helpers shared by the admin tabs. Kept plain on purpose. */

export function Panel({
  title,
  hint,
  action,
  children
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-[14px] font-semibold tracking-tight text-ink">{title}</h2>
          {hint ? <p className="mt-0.5 text-[12.5px] leading-snug text-muted">{hint}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </Card>
  );
}

export function Notice({
  tone = 'info',
  title,
  children,
  action
}: {
  tone?: 'info' | 'warn' | 'stop' | 'ok';
  title?: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  const styles: Record<string, string> = {
    info: 'border-line bg-surface-2 text-ink-soft',
    warn: 'border-wait/30 bg-wait-soft text-wait',
    stop: 'border-stop/30 bg-stop-soft text-stop',
    ok: 'border-live/30 bg-live-soft text-live'
  };
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[12.5px] leading-snug ${styles[tone]}`}>
      {tone === 'ok' ? (
        <Check size={14} className="mt-0.5 shrink-0" />
      ) : tone === 'info' ? (
        <Info size={14} className="mt-0.5 shrink-0 text-muted" />
      ) : (
        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
      )}
      <div className="flex-1">
        {title ? <p className="font-medium">{title}</p> : null}
        <div className={title ? 'mt-0.5 opacity-90' : ''}>{children}</div>
      </div>
      {action}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = 'default'
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'live' | 'wait' | 'stop';
}) {
  const colour =
    tone === 'live' ? 'text-live' : tone === 'wait' ? 'text-wait' : tone === 'stop' ? 'text-stop' : 'text-ink';
  return (
    <div className="rounded-lg border border-line bg-surface p-3">
      <p className="text-[11.5px] text-muted">{label}</p>
      <p className={`mt-1 text-xl font-semibold leading-none tracking-tight ${colour}`}>{value}</p>
      {hint ? <p className="mt-1.5 text-[11px] leading-snug text-muted">{hint}</p> : null}
    </div>
  );
}

export function Saving({ active, label = 'Saving' }: { active: boolean; label?: string }) {
  if (!active) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
      <Loader2 size={12} className="animate-spin" aria-hidden /> {label}
    </span>
  );
}

export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return 'never';
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} h ago`;
  if (diff < 7 * 86_400_000) return `${Math.round(diff / 86_400_000)} d ago`;
  return date.toLocaleDateString();
}
