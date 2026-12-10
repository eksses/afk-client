import { useEffect, useState } from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import { Button, Field, Toggle, inputClass } from '../ui';
import { Notice, Panel, Saving } from './shared';
import { adminApi, type AdUnitForm, type AdsForm } from '../../lib/api';
import { useToast } from '../../state/ToastContext';

/**
 * Sponsors.
 *
 * The product rule is no popups, no interstitials, no layout-shifting units, so
 * the panel only offers the two slots the app already reserves: the sidebar and
 * the inline card under the console. Both are fixed height.
 *
 * Each unit can have a schedule, an audience and a weight, which is enough to
 * run more than one sponsor without touching code. An AdSense client fills the
 * same boxes for installs that would rather use it.
 */

const EMPTY_UNIT: AdUnitForm = {
  title: '',
  body: '',
  cta: 'Learn more',
  href: '',
  imageUrl: '',
  slot: 'sidebar',
  audience: 'free',
  weight: 1,
  enabled: true,
  startAt: '',
  endAt: ''
};

export function AdminAds() {
  const toast = useToast();
  const [ads, setAds] = useState<AdsForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<AdUnitForm | null>(null);
  const [enquiries, setEnquiries] = useState<{ id: string; actorEmail: string; target: string | null; detail: string | null; createdAt: string }[]>([]);

  useEffect(() => {
    adminApi
      .ads()
      .then(({ ads: next }) => setAds(next))
      .catch((cause) => toast.push((cause as Error).message, 'error'));
    adminApi
      .audit(100)
      .then(({ entries }) => setEnquiries(entries.filter((entry) => entry.action === 'ads.enquiry')))
      .catch(() => setEnquiries([]));
  }, [toast]);

  if (!ads) return <p className="py-8 text-center text-[13px] text-muted">Loading sponsor settings…</p>;

  const set = <K extends keyof AdsForm>(key: K, value: AdsForm[K]) => setAds({ ...ads, [key]: value });

  const save = async (next: AdsForm = ads, message = 'Sponsor settings saved.') => {
    setSaving(true);
    try {
      const result = await adminApi.saveAds(next);
      setAds(result.ads);
      toast.push(message, 'success');
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const saveUnit = () => {
    if (!draft || !ads) return;
    if (!draft.title.trim()) {
      toast.push('Give the sponsor card a title.', 'error');
      return;
    }
    const units = [...ads.units];
    const index = draft.id ? units.findIndex((unit) => unit.id === draft.id) : -1;
    if (index >= 0) units[index] = draft;
    else units.push(draft);
    const next = { ...ads, units };
    setAds(next);
    setDraft(null);
    void save(next, index >= 0 ? 'Sponsor card updated.' : 'Sponsor card added.');
  };

  const removeUnit = (id?: string) => {
    if (!id || !ads) return;
    const next = { ...ads, units: ads.units.filter((unit) => unit.id !== id) };
    setAds(next);
    void save(next, 'Sponsor card removed.');
  };

  return (
    <div className="space-y-4">
      <Panel
        title="Sponsor cards"
        hint="Fixed-height cards in the two places the app already reserves. They never cover content and never move the page."
        action={<Saving active={saving} />}
      >
        <div className="mb-3 space-y-1.5 border-b border-line pb-3">
          <Toggle
            checked={ads.enabled}
            onChange={(next) => {
              const updated = { ...ads, enabled: next };
              setAds(updated);
              void save(updated, next ? 'Sponsor cards are on.' : 'Sponsor cards are off.');
            }}
            label="Show sponsor cards"
            description="Pro accounts never see them unless you set the card to everyone."
          />
        </div>

        {ads.units.length === 0 ? (
          <p className="py-2 text-[12.5px] text-muted">
            No sponsor cards yet. Free accounts see a small "sponsor this space" card instead.
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {ads.units.map((unit) => (
              <li key={unit.id} className="flex items-start justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-ink">
                    {unit.title}
                    <span className="rounded-full border border-line bg-surface-2 px-1.5 text-[10.5px] font-normal text-muted">
                      {unit.slot === 'sidebar' ? 'Sidebar' : 'Under console'}
                    </span>
                    <span className="rounded-full border border-line bg-surface-2 px-1.5 text-[10.5px] font-normal text-muted">
                      {unit.audience === 'free' ? 'Free accounts' : 'Everyone'}
                    </span>
                    {!unit.enabled ? (
                      <span className="rounded-full border border-wait/25 bg-wait-soft px-1.5 text-[10.5px] text-wait">
                        Hidden
                      </span>
                    ) : null}
                  </p>
                  <p className="truncate text-[11.5px] text-muted">
                    {unit.body || 'No body text'} · weight {unit.weight}
                    {unit.endAt ? ` · ends ${new Date(unit.endAt).toLocaleDateString()}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const next = {
                        ...ads,
                        units: ads.units.map((item) =>
                          item.id === unit.id ? { ...item, enabled: !item.enabled } : item
                        )
                      };
                      setAds(next);
                      void save(next, unit.enabled ? 'Card hidden.' : 'Card shown.');
                    }}
                    aria-label={unit.enabled ? 'Hide card' : 'Show card'}
                    className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink"
                  >
                    {unit.enabled ? <Eye size={14} /> : <EyeOff size={14} />}
                  </button>
                  <Button size="sm" variant="ghost" onClick={() => setDraft({ ...EMPTY_UNIT, ...unit })}>
                    Edit
                  </Button>
                  <button
                    type="button"
                    onClick={() => removeUnit(unit.id)}
                    aria-label={`Remove ${unit.title}`}
                    className="rounded-md p-1.5 text-muted hover:bg-stop-soft hover:text-stop"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        {!draft ? (
          <Button
            size="sm"
            variant="secondary"
            className="mt-2"
            onClick={() => setDraft({ ...EMPTY_UNIT })}
            icon={<Plus size={14} />}
          >
            Add a sponsor card
          </Button>
        ) : (
          <div className="mt-3 rounded-lg border border-line p-3">
            <p className="mb-2 text-[13px] font-medium text-ink">{draft.id ? 'Edit card' : 'New card'}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Title" htmlFor="ad-title">
                <input
                  id="ad-title"
                  className={inputClass}
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  maxLength={60}
                  placeholder="Gaming chair sponsor"
                />
              </Field>
              <Field label="Button text" htmlFor="ad-cta">
                <input
                  id="ad-cta"
                  className={inputClass}
                  value={draft.cta}
                  onChange={(event) => setDraft({ ...draft, cta: event.target.value })}
                  maxLength={30}
                  placeholder="Learn more"
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label="One line of copy" hint="Keep it short; the card is two lines tall." htmlFor="ad-body">
                  <input
                    id="ad-body"
                    className={inputClass}
                    value={draft.body}
                    onChange={(event) => setDraft({ ...draft, body: event.target.value })}
                    maxLength={160}
                    placeholder="Support the server that keeps your bots online."
                  />
                </Field>
              </div>
              <Field label="Link" hint="https:// or mailto:" htmlFor="ad-href">
                <input
                  id="ad-href"
                  className={inputClass}
                  value={draft.href}
                  onChange={(event) => setDraft({ ...draft, href: event.target.value })}
                  maxLength={300}
                  placeholder="https://sponsor.example.com"
                />
              </Field>
              <Field label="Image (optional)" hint="An https image, 1:1 or 16:9 works best." htmlFor="ad-image">
                <input
                  id="ad-image"
                  className={inputClass}
                  value={draft.imageUrl}
                  onChange={(event) => setDraft({ ...draft, imageUrl: event.target.value })}
                  maxLength={300}
                  placeholder="https://sponsor.example.com/logo.png"
                />
              </Field>
              <Field label="Placement" htmlFor="ad-slot">
                <select
                  id="ad-slot"
                  className={inputClass}
                  value={draft.slot}
                  onChange={(event) => setDraft({ ...draft, slot: event.target.value as AdUnitForm['slot'] })}
                >
                  <option value="sidebar">Sidebar (desktop)</option>
                  <option value="inline">Under the chat console</option>
                </select>
              </Field>
              <Field label="Who sees it" htmlFor="ad-audience">
                <select
                  id="ad-audience"
                  className={inputClass}
                  value={draft.audience}
                  onChange={(event) => setDraft({ ...draft, audience: event.target.value as AdUnitForm['audience'] })}
                >
                  <option value="free">Free accounts only</option>
                  <option value="everyone">Everyone, including Pro</option>
                </select>
              </Field>
              <Field label="Weight" hint="Chance of being picked when several fit. 1–100." htmlFor="ad-weight">
                <input
                  id="ad-weight"
                  className={inputClass}
                  type="number"
                  min={1}
                  max={100}
                  value={draft.weight}
                  onChange={(event) => setDraft({ ...draft, weight: Number(event.target.value) || 1 })}
                />
              </Field>
              <Field label="Starts (optional)" htmlFor="ad-start">
                <input
                  id="ad-start"
                  className={inputClass}
                  type="datetime-local"
                  value={draft.startAt ? draft.startAt.slice(0, 16) : ''}
                  onChange={(event) =>
                    setDraft({ ...draft, startAt: event.target.value ? new Date(event.target.value).toISOString() : '' })
                  }
                />
              </Field>
              <Field label="Ends (optional)" htmlFor="ad-end">
                <input
                  id="ad-end"
                  className={inputClass}
                  type="datetime-local"
                  value={draft.endAt ? draft.endAt.slice(0, 16) : ''}
                  onChange={(event) =>
                    setDraft({ ...draft, endAt: event.target.value ? new Date(event.target.value).toISOString() : '' })
                  }
                />
              </Field>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <Button size="sm" onClick={saveUnit} loading={saving}>
                {draft.id ? 'Save card' : 'Add card'}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Panel>

      <Panel title="Where enquiries go" hint="Shown on the public sponsor card and used for the advertise form.">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Sponsorship contact" hint="An email address. Leave blank if you are not selling slots." htmlFor="ad-contact">
            <input
              id="ad-contact"
              className={inputClass}
              value={ads.contactEmail}
              onChange={(event) => set('contactEmail', event.target.value)}
              inputMode="email"
              placeholder="ads@example.com"
            />
          </Field>
          <Field label="Note on the card" htmlFor="ad-note">
            <input
              id="ad-note"
              className={inputClass}
              value={ads.contactNote}
              onChange={(event) => set('contactNote', event.target.value)}
              maxLength={200}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Button size="sm" variant="secondary" onClick={() => void save()} loading={saving}>
            Save contact details
          </Button>
        </div>
      </Panel>

      <Panel
        title="AdSense (optional)"
        hint="Only used if you would rather not sell slots yourself. Units render inside the same fixed boxes."
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Client id" htmlFor="ad-client">
            <input
              id="ad-client"
              className={inputClass}
              value={ads.adsenseClient}
              onChange={(event) => set('adsenseClient', event.target.value)}
              placeholder="ca-pub-1234567890123456"
            />
          </Field>
          <Field label="Sidebar slot id" htmlFor="ad-slot-side">
            <input
              id="ad-slot-side"
              className={inputClass}
              value={ads.adsenseSlotSidebar}
              onChange={(event) => set('adsenseSlotSidebar', event.target.value)}
            />
          </Field>
          <Field label="Inline slot id" htmlFor="ad-slot-inline">
            <input
              id="ad-slot-inline"
              className={inputClass}
              value={ads.adsenseSlotInline}
              onChange={(event) => set('adsenseSlotInline', event.target.value)}
            />
          </Field>
        </div>
        <div className="mt-3">
          <Button size="sm" variant="secondary" onClick={() => void save()} loading={saving}>
            Save AdSense
          </Button>
        </div>
      </Panel>

      <Panel title="Sponsorship enquiries" hint="Submitted through the public advertise form.">
        {enquiries.length === 0 ? (
          <p className="text-[12.5px] text-muted">Nothing yet.</p>
        ) : (
          <ul className="divide-y divide-line">
            {enquiries.map((entry) => (
              <li key={entry.id} className="py-2 text-[12.5px]">
                <p className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-ink">{entry.target ?? 'Someone'}</span>
                  <span className="text-[11px] text-muted">{new Date(entry.createdAt).toLocaleString()}</span>
                </p>
                <p className="text-[11.5px] text-muted">{entry.actorEmail}</p>
                {entry.detail ? <p className="mt-1 leading-snug text-ink-soft">{entry.detail}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Notice tone="info">
        Sponsor cards are never shown above the fold, never overlay the app and never resize as they load. If you would
        rather run none at all, turn them off above — nothing else changes.
      </Notice>
    </div>
  );
}
