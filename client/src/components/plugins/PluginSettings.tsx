import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Loader2, Puzzle, Settings2, Trash2 } from 'lucide-react';
import { Button, Field, Toggle, inputClass } from '../ui';
import { api } from '../../lib/api';
import { useToast } from '../../state/ToastContext';
import type { BotPlugin, PluginConfigField } from '../../lib/plugins';

/**
 * Settings form generated from a plugin's manifest.
 *
 * Every control comes from a declared field, so a plugin never draws its own
 * form and cannot ask for anything its manifest does not describe.
 */
function ConfigForm({
  fields,
  values,
  errors,
  onChange
}: {
  fields: PluginConfigField[];
  values: Record<string, unknown>;
  errors: string[];
  onChange(next: Record<string, unknown>): void;
}) {
  return (
    <div className="space-y-3">
      {fields.map((field) => {
        const value = values[field.key];
        const set = (next: unknown) => onChange({ ...values, [field.key]: next });

        if (field.type === 'boolean') {
          return (
            <Toggle
              key={field.key}
              checked={value === true}
              onChange={(next) => set(next)}
              label={field.label}
              description={field.hint}
            />
          );
        }

        if (field.type === 'select') {
          return (
            <Field key={field.key} label={field.label} hint={field.hint} htmlFor={`cfg-${field.key}`}>
              <select
                id={`cfg-${field.key}`}
                className={inputClass}
                value={String(value ?? '')}
                onChange={(event) => set(event.target.value)}
              >
                {(field.options ?? []).map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
          );
        }

        if (field.type === 'number') {
          return (
            <Field key={field.key} label={field.label} hint={field.hint} htmlFor={`cfg-${field.key}`}>
              <input
                id={`cfg-${field.key}`}
                className={inputClass}
                type="number"
                inputMode="numeric"
                min={field.min}
                max={field.max}
                step={field.step}
                value={value === undefined || value === null ? '' : String(value)}
                onChange={(event) => set(event.target.value === '' ? '' : Number(event.target.value))}
              />
            </Field>
          );
        }

        return (
          <Field key={field.key} label={field.label} hint={field.hint} htmlFor={`cfg-${field.key}`}>
            <input
              id={`cfg-${field.key}`}
              className={inputClass}
              type={field.type === 'password' ? 'password' : field.type === 'url' ? 'url' : 'text'}
              placeholder={field.placeholder}
              value={value === undefined || value === null ? '' : String(value)}
              onChange={(event) => set(event.target.value)}
            />
          </Field>
        );
      })}

      {errors.length ? (
        <div className="rounded-lg border border-stop/25 bg-stop-soft px-3 py-2">
          {errors.map((error) => (
            <p key={error} className="text-[12.5px] leading-snug text-stop">
              {error}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function PluginSettings({
  botId,
  plugin,
  onSaved
}: {
  botId: string;
  plugin: BotPlugin;
  onSaved(): void;
}) {
  const toast = useToast();
  const [values, setValues] = useState<Record<string, unknown>>(plugin.config);
  const [saved, setSaved] = useState<Record<string, unknown>>(plugin.config);
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  // A live event may replace config defaults server-side; follow it unless the
  // form has unsaved edits.
  useEffect(() => {
    if (JSON.stringify(values) === JSON.stringify(saved)) {
      setValues(plugin.config);
      setSaved(plugin.config);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plugin.config]);

  const dirty = useMemo(() => JSON.stringify(values) !== JSON.stringify(saved), [values, saved]);

  const save = async () => {
    setSaving(true);
    setErrors([]);
    try {
      await api.updateBotPlugin(botId, plugin.pluginId, { config: values });
      setSaved(values);
      toast.push(`${plugin.name} settings saved.`, 'success');
      onSaved();
    } catch (error) {
      const message = (error as Error).message;
      setErrors([message]);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await api.removeBotPlugin(botId, plugin.pluginId);
      toast.push(`${plugin.name} removed from this bot.`, 'success');
      onSaved();
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      {plugin.configFields.length ? (
        <ConfigForm fields={plugin.configFields} values={values} errors={errors} onChange={setValues} />
      ) : (
        <p className="text-[12.5px] text-muted">This plugin has no settings.</p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={save} loading={saving} disabled={!dirty} icon={<Check size={14} />}>
          Save settings
        </Button>
        {dirty ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setValues(saved);
              setErrors([]);
            }}
          >
            Undo
          </Button>
        ) : null}
        <span className="flex-1" />
        {confirmRemove ? (
          <>
            <Button size="sm" variant="danger" onClick={remove} loading={saving} icon={<Trash2 size={14} />}>
              Remove from this bot
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(false)}>
              Keep it
            </Button>
          </>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(true)} icon={<Trash2 size={14} />}>
            Remove
          </Button>
        )}
      </div>
    </div>
  );
}

/** Enable switch used on the panel header; keeps a local optimistic state. */
export function PluginEnableToggle({
  botId,
  plugin,
  onChanged
}: {
  botId: string;
  plugin: BotPlugin;
  onChanged(): void;
}) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(plugin.enabled);
  const [busy, setBusy] = useState(false);

  useEffect(() => setEnabled(plugin.enabled), [plugin.enabled]);

  const change = async (next: boolean) => {
    setEnabled(next);
    setBusy(true);
    try {
      await api.updateBotPlugin(botId, plugin.pluginId, { enabled: next });
      onChanged();
    } catch (error) {
      setEnabled(!next);
      toast.push((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`${enabled ? 'Turn off' : 'Turn on'} ${plugin.name}`}
      disabled={busy}
      onClick={() => void change(!enabled)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
        enabled ? 'border-brand bg-brand' : 'border-line-strong bg-surface-2'
      } ${busy ? 'opacity-60' : ''}`}
    >
      <span
        className={`h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`}
      />
    </button>
  );
}

/** Small runtime label: active / idle / stopped / needs attention. */
export function PluginRuntimePill({
  plugin,
  running
}: {
  plugin: BotPlugin;
  running: boolean;
}) {
  const state = !plugin.enabled
    ? { label: 'Off', className: 'border-line bg-surface-2 text-muted' }
    : plugin.runtimeState === 'errored'
      ? { label: 'Needs attention', className: 'border-stop/25 bg-stop-soft text-stop' }
      : !running
        ? { label: 'Starts with the bot', className: 'border-line bg-surface-2 text-muted' }
        : plugin.runtimeState === 'active'
          ? { label: 'Running', className: 'border-live/25 bg-live-soft text-live' }
          : { label: 'Starting', className: 'border-wait/25 bg-wait-soft text-wait' };

  return (
    <span className={`inline-flex h-6 shrink-0 items-center rounded-full border px-2 text-[11px] font-medium ${state.className}`}>
      {state.label}
    </span>
  );
}

export function PluginIcon({ name, size = 15 }: { name?: string; size?: number }) {
  // Icons are decorative only: the manifest picks a shape, never an image URL.
  const key = String(name ?? '').toLowerCase();
  if (key.includes('heart') || key.includes('health')) return <span aria-hidden>♥</span>;
  if (key.includes('message') || key.includes('chat')) return <span aria-hidden>💬</span>;
  if (key.includes('foot')) return <span aria-hidden>👣</span>;
  if (key.includes('loader')) return <Loader2 size={size} aria-hidden />;
  if (key.includes('settings')) return <Settings2 size={size} aria-hidden />;
  if (key.includes('alert')) return <AlertTriangle size={size} aria-hidden />;
  return <Puzzle size={size} aria-hidden />;
}
