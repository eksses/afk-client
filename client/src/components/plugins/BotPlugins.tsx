import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Loader2, Plus, Puzzle, Settings2 } from 'lucide-react';
import { Button, Card, EmptyState, Toggle } from '../ui';
import { PluginCard, PluginNodes, PluginPlaceholder } from './PluginPanel';
import { PluginEnableToggle, PluginIcon, PluginRuntimePill, PluginSettings } from './PluginSettings';
import { api } from '../../lib/api';
import { useLive } from '../../state/LiveContext';
import { useToast } from '../../state/ToastContext';
import type { BotPlugin, BotPluginsResponse } from '../../lib/plugins';

/**
 * The Plugins area on a bot page.
 *
 * Plugins arrive already installed for the account; here the user chooses which
 * ones run on this bot and edits their settings. Panels update live over the
 * same WebSocket as chat, so nothing polls.
 */
export function BotPlugins({ botId, running }: { botId: string; running: boolean }) {
  const toast = useToast();
  const { subscribe } = useLive();
  const [data, setData] = useState<BotPluginsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [openSettings, setOpenSettings] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await api.botPlugins(botId);
      setData(response);
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setLoading(false);
    }
  }, [botId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live panel updates for whichever plugins are mounted here.
  useEffect(() => {
    return subscribe([botId], (event) => {
      if (event.type !== 'plugin') return;
      const { pluginId, event: payload } = event;
      setData((current) => {
        if (!current) return current;
        const index = current.plugins.findIndex((plugin) => plugin.pluginId === pluginId);
        if (index === -1) return current;

        const next = [...current.plugins];
        const plugin = { ...next[index] };
        const raw = (payload.state ?? {}) as Record<string, unknown> & { __nodes?: unknown };

        if (payload.t === 'plugin:state') {
          const { __nodes, ...flat } = raw;
          plugin.state = flat;
          if (Array.isArray(__nodes)) plugin.nodes = __nodes as BotPlugin['nodes'];
        }
        if (payload.t === 'plugin:error') {
          plugin.runtimeState = 'errored';
          plugin.lastError = payload.message ?? 'This plugin stopped working.';
        }
        if (payload.t === 'plugin:log' && payload.level === 'error') {
          plugin.lastError = payload.message ?? plugin.lastError;
        }
        next[index] = plugin;
        return { ...current, plugins: next };
      });
    });
  }, [botId, subscribe]);

  const enabled = useMemo(() => (data?.plugins ?? []).filter((plugin) => plugin.enabled), [data]);
  const disabled = useMemo(() => (data?.plugins ?? []).filter((plugin) => !plugin.enabled), [data]);
  const addable = useMemo(() => (data?.available ?? []).filter((plugin) => !plugin.installed), [data]);

  const runAction = async (plugin: BotPlugin, action: string, label: string, confirm?: string) => {
    if (confirm && !window.confirm(confirm)) return;
    setBusyAction(action);
    try {
      await api.runPluginAction(botId, plugin.pluginId, action);
      toast.push(`${plugin.name}: ${label}`, 'info');
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const add = async (pluginId: string, name: string) => {
    setBusyAction(`add:${pluginId}`);
    try {
      await api.addBotPlugin(botId, pluginId);
      toast.push(`${name} is now on this bot.`, 'success');
      setAdding(false);
      await load();
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading) {
    return (
      <Card className="p-4">
        <div className="flex items-center gap-2 text-[12.5px] text-muted">
          <Loader2 size={14} className="animate-spin" aria-hidden /> Loading plugins
        </div>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="p-4">
        <PluginPlaceholder text="" error={error} />
        <Button size="sm" className="mt-2" onClick={() => void load()}>
          Try again
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-ink">Plugins</h2>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Extras running alongside this bot. They only see what they ask for, and only for this bot.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => setAdding((open) => !open)} icon={<Plus size={14} />}>
          Add plugin
        </Button>
      </div>

      {!running && enabled.length ? (
        <p className="rounded-lg border border-line bg-surface px-3 py-2 text-[12.5px] leading-relaxed text-muted">
          These start automatically the next time you join a server. Buttons work while the bot is in game.
        </p>
      ) : null}

      {adding ? (
        <Card className="p-3">
          {addable.length === 0 ? (
            <div className="space-y-2">
              <p className="text-[12.5px] text-muted">
                Everything installed is already on this bot. Browse the library to add more.
              </p>
              <Link to="/plugins" className="inline-flex text-[12.5px] font-medium text-brand hover:underline">
                Open the plugin library
              </Link>
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {addable.map((plugin) => (
                <li key={plugin.id} className="flex items-start justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                      <PluginIcon name={plugin.icon} size={13} />
                      {plugin.name}
                      <span className="text-[11px] font-normal text-muted">v{plugin.version}</span>
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-muted">{plugin.description}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    loading={busyAction === `add:${plugin.id}`}
                    onClick={() => void add(plugin.id, plugin.name)}
                  >
                    Add
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {data && data.plugins.length === 0 ? (
        <EmptyState
          icon={<Puzzle size={22} />}
          title="No plugins on this bot yet"
          body="Plugins add small jobs like eating, replying in chat or moving now and then. Pick one to start."
          action={
            <Button onClick={() => setAdding(true)} icon={<Plus size={15} />}>
              Add a plugin
            </Button>
          }
        />
      ) : null}

      {[...enabled, ...disabled].map((plugin) => {
        const settingsOpen = openSettings === plugin.pluginId;
        const hasSettings = plugin.configFields.length > 0;
        return (
          <PluginCard
            key={plugin.pluginId}
            title={plugin.name}
            subtitle={plugin.description}
            icon={<PluginIcon name={plugin.icon} />}
            status={
              <div className="flex items-center gap-2">
                <PluginRuntimePill plugin={plugin} running={running} />
                <PluginEnableToggle botId={botId} plugin={plugin} onChanged={() => void load()} />
              </div>
            }
            footer={
              hasSettings ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setOpenSettings(settingsOpen ? null : plugin.pluginId)}
                    aria-expanded={settingsOpen}
                    className="flex min-h-[36px] w-full items-center justify-between text-left text-[12.5px] font-medium text-ink-soft hover:text-ink"
                  >
                    <span className="flex items-center gap-1.5">
                      <Settings2 size={13} /> Settings
                    </span>
                    <ChevronDown size={14} className={`text-muted transition-transform ${settingsOpen ? 'rotate-180' : ''}`} />
                  </button>
                  {settingsOpen ? (
                    <PluginSettings botId={botId} plugin={plugin} onSaved={() => void load()} />
                  ) : null}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void api.removeBotPlugin(botId, plugin.pluginId).then(load).catch((cause) => toast.push((cause as Error).message, 'error'))}
                  className="text-[12px] font-medium text-muted hover:text-stop"
                >
                  Remove from this bot
                </button>
              )
            }
          >
            {plugin.lastError ? (
              <PluginPlaceholder text="" error={plugin.lastError} />
            ) : !plugin.enabled ? (
              <PluginPlaceholder text="Turned off. Switch it on to let it run with this bot." />
            ) : plugin.nodes.length === 0 ? (
              <PluginPlaceholder
                text={running ? 'Waiting for its first update…' : 'Starts with the bot. Panels fill in once it is in game.'}
              />
            ) : (
              <PluginNodes
                nodes={plugin.nodes}
                busyAction={busyAction}
                onAction={(action, label, confirm) => void runAction(plugin, action, label, confirm)}
              />
            )}
          </PluginCard>
        );
      })}

      {data && data.plugins.length > 0 ? (
        <p className="text-[11.5px] leading-relaxed text-muted">
          Plugin buttons only work while the bot is in game.{' '}
          <Link to="/plugins" className="font-medium text-brand hover:underline">
            Manage installed plugins
          </Link>
        </p>
      ) : null}
    </div>
  );
}

/** Compact enable list reused by the bot form ("Plugins" step). */
export function BotPluginToggleList({ botId }: { botId: string }) {
  const [plugins, setPlugins] = useState<BotPlugin[] | null>(null);
  const toast = useToast();

  useEffect(() => {
    api
      .botPlugins(botId)
      .then((response) => setPlugins(response.plugins))
      .catch(() => setPlugins([]));
  }, [botId]);

  if (!plugins) return <p className="text-[12.5px] text-muted">Loading plugins…</p>;
  if (plugins.length === 0) return <p className="text-[12.5px] text-muted">No plugins on this bot yet.</p>;

  return (
    <div className="divide-y divide-line">
      {plugins.map((plugin) => (
        <Toggle
          key={plugin.pluginId}
          checked={plugin.enabled}
          label={plugin.name}
          description={plugin.description}
          onChange={(next) => {
            setPlugins((current) =>
              (current ?? []).map((entry) => (entry.pluginId === plugin.pluginId ? { ...entry, enabled: next } : entry))
            );
            api
              .updateBotPlugin(botId, plugin.pluginId, { enabled: next })
              .catch((cause) => toast.push((cause as Error).message, 'error'));
          }}
        />
      ))}
    </div>
  );
}
