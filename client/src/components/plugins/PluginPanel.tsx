import { AlertTriangle, Loader2, Puzzle } from 'lucide-react';
import { Button } from '../ui';
import type { PluginNode, PluginTone } from '../../lib/plugins';

/**
 * Draws one plugin panel.
 *
 * The node list is produced by the server from a closed schema, and every type
 * below maps to a fixed component here. There is no dynamic HTML, no inline
 * style from plugin data and no links, so a plugin cannot draw anything it was
 * not given a shape for.
 */

const TONE_TEXT: Record<PluginTone, string> = {
  default: 'text-ink',
  live: 'text-live',
  wait: 'text-wait',
  stop: 'text-stop'
};

const TONE_BG: Record<PluginTone, string> = {
  default: 'bg-muted/70',
  live: 'bg-live',
  wait: 'bg-wait',
  stop: 'bg-stop'
};

const TONE_CHIP: Record<PluginTone, string> = {
  default: 'border-line bg-surface-2 text-muted',
  live: 'border-live/25 bg-live-soft text-live',
  wait: 'border-wait/25 bg-wait-soft text-wait',
  stop: 'border-stop/25 bg-stop-soft text-stop'
};

function progressPercent(value: number | string, max: number): number {
  const numeric = typeof value === 'number' ? value : Number(String(value).match(/-?\d+(\.\d+)?/)?.[0] ?? NaN);
  if (!Number.isFinite(numeric) || max <= 0) return 0;
  return Math.max(0, Math.min(100, (numeric / max) * 100));
}

export function PluginNodes({
  nodes,
  onAction,
  busyAction
}: {
  nodes: PluginNode[];
  onAction(action: string, label: string, confirm?: string): void;
  busyAction: string | null;
}) {
  return (
    <div className="space-y-2.5">
      {nodes.map((node, index) => {
        switch (node.type) {
          case 'row':
            return (
              <div key={index} className="flex items-baseline justify-between gap-3 text-[12.5px]">
                <span className="text-muted">{node.label}</span>
                <span className={`text-right font-medium ${TONE_TEXT[node.tone ?? 'default']}`}>{node.value}</span>
              </div>
            );

          case 'text':
            return (
              <p key={index} className={`text-[12.5px] leading-relaxed ${node.muted ? 'text-muted' : 'text-ink-soft'}`}>
                {node.value}
              </p>
            );

          case 'badge':
            return (
              <div key={index} className="flex items-center justify-between gap-3">
                <span className="text-[12.5px] text-muted">{node.label}</span>
                <span
                  className={`inline-flex h-6 items-center rounded-full border px-2 text-[11.5px] font-medium ${
                    TONE_CHIP[node.tone ?? 'default']
                  }`}
                >
                  {node.value ?? node.label}
                </span>
              </div>
            );

          case 'progress': {
            const max = node.max ?? 100;
            const percent = progressPercent(node.value, max);
            return (
              <div key={index}>
                <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                  <span className="text-muted">{node.label}</span>
                  <span className={`font-medium ${TONE_TEXT[node.tone ?? 'default']}`}>
                    {node.value}
                    {node.max !== undefined ? ` / ${node.max}` : ''}
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div
                    className={`h-full rounded-full transition-all ${TONE_BG[node.tone ?? 'default']}`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </div>
            );
          }

          case 'divider':
            return <div key={index} className="border-t border-line" />;

          case 'list':
            return (
              <div key={index}>
                {node.items.length === 0 ? (
                  <p className="text-[12px] text-muted">{node.empty ?? 'Nothing here yet.'}</p>
                ) : (
                  <ul className="divide-y divide-line rounded-lg border border-line">
                    {node.items.map((item, itemIndex) => (
                      <li key={itemIndex} className="flex items-baseline justify-between gap-3 px-2.5 py-1.5">
                        <span className="min-w-0">
                          <span className="block truncate text-[12.5px] font-medium text-ink">{item.label}</span>
                          {item.detail ? (
                            <span className="block truncate text-[11.5px] text-muted">{item.detail}</span>
                          ) : null}
                        </span>
                        {item.value ? <span className="shrink-0 text-[11px] text-muted">{item.value}</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );

          case 'stat':
            return (
              <div key={index} className="rounded-lg border border-line bg-surface-2 px-3 py-2">
                <p className="text-[11.5px] text-muted">{node.label}</p>
                <p className="mt-0.5 text-lg font-semibold leading-none tracking-tight text-ink">{node.value}</p>
                {node.hint ? <p className="mt-1 text-[11px] leading-snug text-muted">{node.hint}</p> : null}
              </div>
            );

          case 'button':
            return (
              <Button
                key={index}
                size="sm"
                variant={node.variant === 'primary' ? 'primary' : 'secondary'}
                loading={busyAction === node.action}
                onClick={() => onAction(node.action, node.label, node.confirm)}
                className="w-full"
              >
                {node.label}
              </Button>
            );

          default:
            return null;
        }
      })}
    </div>
  );
}

/** Shared chrome for one plugin panel, with the enable switch and settings. */
export function PluginCard({
  title,
  subtitle,
  icon,
  children,
  footer,
  status
}: {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  status?: React.ReactNode;
}) {
  return (
    <section className="card p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink-soft">
            {icon ?? <Puzzle size={15} />}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold text-ink">{title}</h2>
            {subtitle ? <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-muted">{subtitle}</p> : null}
          </div>
        </div>
        {status}
      </header>
      <div className="mt-3">{children}</div>
      {footer ? <div className="mt-3 border-t border-line pt-3">{footer}</div> : null}
    </section>
  );
}

/** Empty panel body used while a plugin is starting or switched off. */
export function PluginPlaceholder({ text, error }: { text: string; error?: string | null }) {
  if (error) {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-stop/25 bg-stop-soft px-3 py-2 text-[12.5px] text-stop">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" />
        <span className="leading-snug">{error}</span>
      </div>
    );
  }
  return <p className="text-[12.5px] leading-relaxed text-muted">{text}</p>;
}

export function PluginBusy({ label = 'Loading panel' }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 py-2 text-[12.5px] text-muted">
      <Loader2 size={13} className="animate-spin" aria-hidden />
      {label}
    </div>
  );
}
