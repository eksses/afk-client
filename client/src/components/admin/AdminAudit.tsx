import { useEffect, useState } from 'react';
import { Button } from '../ui';
import { Panel, formatWhen } from './shared';
import { describeAction } from './AdminOverview';
import { adminApi, type AdminAuditEntry } from '../../lib/api';

/**
 * Activity log.
 *
 * A plain, append-only list. No editing, no deleting: if an action is not here,
 * it did not go through the admin panel.
 */
export function AdminAudit() {
  const [entries, setEntries] = useState<AdminAuditEntry[] | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async (before?: string) => {
    setLoading(true);
    try {
      const result = await adminApi.audit(100);
      setEntries((current) => (before && current ? [...current, ...result.entries] : result.entries));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <Panel
      title="Admin activity"
      hint="Who changed what, and when. Newest first."
      action={
        <Button size="sm" variant="ghost" onClick={() => void load()} loading={loading}>
          Refresh
        </Button>
      }
    >
      {!entries ? (
        <p className="py-6 text-center text-[12.5px] text-muted">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="py-6 text-center text-[12.5px] text-muted">Nothing recorded yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-baseline justify-between gap-3 py-2 text-[12.5px]">
              <span className="min-w-0">
                <span className="font-medium text-ink">{describeAction(entry.action)}</span>
                {entry.target ? <span className="text-muted"> · {entry.target}</span> : null}
                {entry.detail ? <span className="block text-[11.5px] leading-snug text-muted">{entry.detail}</span> : null}
                <span className="block text-[11px] text-muted/80">{entry.actorEmail}</span>
              </span>
              <span className="shrink-0 whitespace-nowrap text-[11px] text-muted">
                {formatWhen(entry.createdAt)}
                <span className="block text-right text-[10.5px] text-muted/70">
                  {new Date(entry.createdAt).toLocaleTimeString()}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
