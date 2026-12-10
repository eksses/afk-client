import { useEffect, useState } from 'react';
import { ArrowRight, KeyRound, Loader2, Power, Smartphone, Swords } from 'lucide-react';
import { PageHeader } from '../components/AppShell';
import { BotForm } from '../components/BotForm';
import { Card, EditionBadge, EmptyState } from '../components/ui';
import { useToast } from '../state/ToastContext';
import { api, type BotInput } from '../lib/api';
import type { Template } from '../lib/types';
import { useNavigate } from 'react-router-dom';

const ICONS: Record<string, typeof Power> = {
  power: Power,
  swords: Swords,
  key: KeyRound,
  smartphone: Smartphone
};

export function Presets() {
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [selected, setSelected] = useState<Template | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  useEffect(() => {
    api
      .templates()
      .then(({ templates: list }) => setTemplates(list))
      .catch((caught) => {
        setTemplates([]);
        toast.push((caught as Error).message, 'error');
      });
  }, [toast]);

  const createFromTemplate = async (input: BotInput) => {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    try {
      const { bot } = await api.createBot({
        ...input,
        afkPreset: selected.config.afkPreset ?? input.afkPreset,
        joinCommand: input.joinCommand ?? selected.config.joinCommand ?? null,
        autoReconnect: selected.config.autoReconnect ?? input.autoReconnect,
        autoEat: selected.config.autoEat ?? input.autoEat,
        autoAuth: selected.config.autoAuth ?? input.autoAuth
      });
      toast.push(`${bot.name} is ready. Fill in your server address next time you press Join.`, 'success');
      navigate(`/bots/${bot.id}`);
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="AFK presets"
        subtitle="Start from a tested setup instead of tuning options by hand."
      />

      {templates === null ? (
        <div className="flex h-40 items-center justify-center text-muted">
          <Loader2 size={18} className="animate-spin" aria-label="Loading presets" />
        </div>
      ) : templates.length === 0 ? (
        <EmptyState
          icon={<Power size={20} />}
          title="Presets are unavailable"
          body="The server did not return any presets. You can still add a bot from the My bots tab."
          action={null}
        />
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {templates.map((template) => {
            const Icon = ICONS[template.icon] ?? Power;
            const active = selected?.id === template.id;
            return (
              <Card key={template.id} className={`p-4 ${active ? 'border-brand' : ''}`}>
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink-soft">
                    <Icon size={18} aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-[14.5px] font-semibold text-ink">{template.name}</h2>
                      <EditionBadge edition={template.edition} />
                    </div>
                    <p className="mt-1 text-[13px] leading-relaxed text-muted">{template.blurb}</p>
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {template.config.afkPreset ? (
                        <li className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] text-ink-soft">
                          {template.config.afkPreset.replace('_', ' ')}
                        </li>
                      ) : null}
                      {template.config.autoAuth ? (
                        <li className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] text-ink-soft">auto login</li>
                      ) : null}
                      {template.config.autoReconnect ? (
                        <li className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-[11px] text-ink-soft">auto reconnect</li>
                      ) : null}
                      {template.config.joinCommand ? (
                        <li className="rounded-full border border-line bg-surface-2 px-2 py-0.5 font-mono text-[11px] text-ink-soft">
                          {template.config.joinCommand}
                        </li>
                      ) : null}
                    </ul>
                  </div>
                </div>
                <div className="mt-3 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setSelected(active ? null : template)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-line px-3 text-[13px] font-medium text-ink-soft hover:border-line-strong hover:bg-surface-2"
                  >
                    {active ? 'Hide form' : 'Use this preset'}
                    <ArrowRight size={14} />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {selected ? (
        <Card className="mt-4 p-4 md:p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Set up “{selected.name}”</h2>
          <BotForm
            initial={{ edition: selected.edition, afkPreset: selected.config.afkPreset, joinCommand: selected.config.joinCommand ?? '' }}
            submitting={submitting}
            error={error}
            onSubmit={createFromTemplate}
            onCancel={() => {
              setSelected(null);
              setError(null);
            }}
          />
        </Card>
      ) : null}
    </>
  );
}
