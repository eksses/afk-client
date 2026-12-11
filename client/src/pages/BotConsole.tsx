import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronDown,
  Heart,
  Loader2,
  MapPin,
  Pencil,
  Play,
  Send,
  Settings2,
  Square,
  Terminal,
  Timer,
  Trash2,
  Users,
  Utensils
} from 'lucide-react';
import { AdSlot } from '../components/AdSlot';
import { SponsorSlot } from '../components/SponsorSlot';
import { useSite } from '../state/SiteContext';
import { BotForm } from '../components/BotForm';
import { BotPlugins } from '../components/plugins/BotPlugins';
import { ChatConsole } from '../components/ChatConsole';
import { LogDrawer } from '../components/LogDrawer';
import { PageHeader } from '../components/AppShell';
import {
  Button,
  Card,
  EditionBadge,
  ModeBadge,
  Segmented,
  StatusPill,
  Toggle,
  inputClass
} from '../components/ui';
import { useLive } from '../state/LiveContext';
import { useToast } from '../state/ToastContext';
import { useCapabilities } from '../state/CapabilityContext';
import { api, type BotInput } from '../lib/api';
import type { AfkPreset, Bot, ChatLine } from '../lib/types';
import { durationSince, statusCopy } from '../lib/format';

const PRESET_OPTIONS: { value: AfkPreset; label: string; hint: string }[] = [
  { value: 'look_jump', label: 'Gentle look + jump', hint: 'Looks around, hops now and then' },
  { value: 'sneak_walk', label: 'Sneak & walk', hint: 'Natural small steps' },
  { value: 'auto_swing', label: 'Auto swing', hint: 'For mob and XP farms' },
  { value: 'still', label: 'Stand still', hint: 'No movement at all' }
];

export function BotConsole() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { subscribe } = useLive();
  const { site } = useSite();
  const caps = useCapabilities();
  const toast = useToast();

  const [bot, setBot] = useState<Bot | null>(null);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [logs, setLogs] = useState<string[]>([]);
  const [logsOpen, setLogsOpen] = useState(params.get('logs') === '1');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [testOpen, setTestOpen] = useState(false);
  const [testDraft, setTestDraft] = useState('hello from AFK Studio');
  const [testReply, setTestReply] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const loadedRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const [{ bot: fresh }, { lines: history }, { logs: recent }] = await Promise.all([
        api.getBot(id),
        api.chatHistory(id, 200).catch(() => ({ lines: [] as ChatLine[] })),
        api.logs(id).catch(() => ({ logs: [] as string[] }))
      ]);
      setBot(fresh);
      if (!loadedRef.current) setLines(history);
      setLogs(recent);
      loadedRef.current = true;
    } catch (error) {
      toast.push((error as Error).message, 'error');
      navigate('/');
    } finally {
      setLoading(false);
    }
  }, [id, navigate, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!id) return;
    return subscribe([id], (event) => {
      if (event.type === 'live') {
        setBot((current) =>
          current ? { ...current, status: event.live.status, live: event.live, statusDetail: event.live.detail } : current
        );
      }
      if (event.type === 'status') {
        setBot((current) =>
          current
            ? {
                ...current,
                status: event.status,
                live: current.live ? { ...current.live, status: event.status, detail: event.detail } : current.live
              }
            : current
        );
      }
      if (event.type === 'chat') {
        setLines((current) => [...current.slice(-499), event.line]);
      }
      if (event.type === 'log') {
        setLogs((current) => [...current.slice(-399), `${new Date().toISOString()} ${event.line}`]);
      }
      if (event.type === 'session' && event.kind === 'kicked') {
        toast.push(event.message, 'error');
      }
      if (event.type === 'session' && event.kind === 'joined') {
        toast.push(event.message, 'success');
      }
    });
  }, [id, subscribe, toast]);

  const status = bot?.live?.status ?? bot?.status ?? 'offline';
  const running = status === 'online' || status === 'connecting' || status === 'reconnecting';
  const copy = statusCopy(status);

  const toggle = async () => {
    if (!bot) return;
    const next = running ? 'offline' : 'connecting';
    setBot({ ...bot, status: next });
    setBusy(true);
    try {
      const result = running ? await api.stopBot(bot.id) : await api.startBot(bot.id);
      setBot(result.bot);
      toast.push(running ? `${bot.name} left the server.` : `Joining ${bot.address}…`, 'success');
    } catch (error) {
      setBot(bot);
      toast.push((error as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const send = async (message: string) => {
    if (!bot) return;
    // Show it straight away; the server echoes the confirmed line back.
    const optimistic: ChatLine = {
      id: `local-${Date.now()}`,
      botId: bot.id,
      kind: 'chat',
      sender: bot.username,
      message,
      createdAt: new Date().toISOString()
    };
    setLines((current) => [...current, optimistic]);
    setSending(true);
    try {
      if (!running) {
        toast.push('Start the bot first, then messages reach the server.', 'info');
        return;
      }
      await api.sendChat(bot.id, message);
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setSending(false);
    }
  };

  const saveEdit = async (input: BotInput) => {
    if (!bot) return;
    setSaving(true);
    setEditError(null);
    try {
      const { bot: updated } = await api.updateBot(bot.id, input);
      setBot(updated);
      setEditing(false);
      toast.push('Saved.', 'success');
    } catch (error) {
      setEditError((error as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const changePreset = async (preset: AfkPreset) => {
    if (!bot) return;
    setBot({ ...bot, afkPreset: preset });
    try {
      const { bot: updated } = await api.updateBot(bot.id, { name: bot.name, edition: bot.edition, host: bot.host, username: bot.username, runMode: bot.runMode, afkPreset: preset });
      setBot(updated);
      toast.push('AFK preset updated.', 'success');
    } catch (error) {
      toast.push((error as Error).message, 'error');
    }
  };

  const toggleFlag = async (flag: 'autoEat' | 'autoAuth' | 'autoReconnect', value: boolean) => {
    if (!bot) return;
    setBot({ ...bot, [flag]: value });
    try {
      await api.updateBot(bot.id, {
        name: bot.name,
        edition: bot.edition,
        host: bot.host,
        username: bot.username,
        runMode: bot.runMode,
        [flag]: value
      });
    } catch (error) {
      toast.push((error as Error).message, 'error');
    }
  };

  const switchRunMode = async (mode: 'pc' | 'cloud') => {
    if (!bot || mode === bot.runMode) return;
    const previous = bot.runMode;
    setBot({ ...bot, runMode: mode });
    try {
      const { bot: updated } = await api.updateBot(bot.id, {
        name: bot.name,
        edition: bot.edition,
        host: bot.host,
        username: bot.username,
        runMode: mode
      });
      setBot(updated);
      toast.push(
        mode === 'cloud' ? 'Saved. This bot will run in the cloud on its next start.' : 'Saved. This bot will run on your PC on its next start.',
        'success'
      );
      if (running) toast.push('Restart the bot to apply the new run mode.', 'info');
    } catch (error) {
      setBot({ ...bot, runMode: previous });
      toast.push((error as Error).message, 'error');
    }
  };

  const remove = async () => {
    if (!bot) return;
    try {
      await api.deleteBot(bot.id);
      toast.push(`${bot.name} was removed.`, 'success');
      navigate('/');
    } catch (error) {
      toast.push((error as Error).message, 'error');
    }
  };

  const runTest = async () => {
    if (!bot) return;
    setTesting(true);
    try {
      const result = await api.testMessage(bot.id, testDraft);
      setTestReply(result.reply);
    } catch (error) {
      setTestReply((error as Error).message);
    } finally {
      setTesting(false);
    }
  };

  useEffect(() => {
    if (logsOpen) params.set('logs', '1');
    else params.delete('logs');
    setParams(params, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logsOpen]);

  const vitals = bot?.live;
  const position = vitals?.position;

  const healthPct = useMemo(() => (vitals?.health != null ? Math.max(0, Math.min(100, (vitals.health / 20) * 100)) : 0), [vitals?.health]);
  const foodPct = useMemo(() => (vitals?.food != null ? Math.max(0, Math.min(100, (vitals.food / 20) * 100)) : 0), [vitals?.food]);

  if (loading || !bot) {
    return (
      <div className="flex h-[60vh] items-center justify-center text-muted">
        <Loader2 size={20} className="animate-spin" aria-label="Loading bot" />
      </div>
    );
  }

  return (
    <>
      <div className="pt-4">
        <Link to="/" className="inline-flex min-h-[36px] items-center gap-1.5 text-[13px] font-medium text-muted hover:text-ink">
          <ArrowLeft size={15} /> My bots
        </Link>
      </div>

      <PageHeader
        title={bot.name}
        subtitle={`${bot.address} · ${bot.edition === 'java' ? 'Java' : 'Bedrock'} · plays as ${bot.username}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={running ? 'secondary' : 'primary'}
              onClick={toggle}
              loading={busy}
              icon={running ? <Square size={15} /> : <Play size={15} />}
              className="min-w-[132px]"
            >
              {running ? 'Leave server' : 'Join server'}
            </Button>
            <Button variant="ghost" onClick={() => setEditing((value) => !value)} icon={<Pencil size={15} />}>
              <span className="hidden sm:inline">Edit</span>
            </Button>
            <Button variant="ghost" onClick={() => setLogsOpen(true)} icon={<Terminal size={15} />}>
              <span className="hidden sm:inline">Logs</span>
            </Button>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <StatusPill status={status} />
        <EditionBadge edition={bot.edition} />
        <ModeBadge mode={bot.runMode} />
        {running ? (
          <span className="inline-flex h-6 items-center gap-1 rounded-full border border-line bg-surface-2 px-2 text-[11.5px] text-muted">
            <Timer size={11} /> up {durationSince(vitals?.sessionStartedAt ?? null)}
          </span>
        ) : null}
      </div>

      {status !== 'online' ? (
        <div
          className={`mb-4 rounded-lg border px-3.5 py-3 text-[13px] ${
            copy.tone === 'stop'
              ? 'border-stop/25 bg-stop-soft text-stop'
              : copy.tone === 'wait'
                ? 'border-wait/25 bg-wait-soft text-wait'
                : 'border-line bg-surface text-muted'
          }`}
        >
          <p className="font-medium">{copy.hint}</p>
          {bot.live?.detail && bot.live.detail !== copy.hint ? (
            <p className="mt-0.5 opacity-90">{bot.live.detail}</p>
          ) : bot.statusDetail ? (
            <p className="mt-0.5 opacity-90">{bot.statusDetail}</p>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div className="space-y-4">
          <ChatConsole
            lines={lines}
            online={status === 'online'}
            sending={sending}
            onSend={send}
            onClear={() => {
              setLines([]);
              toast.push('Chat cleared on this screen. History on the server is unchanged.', 'info');
            }}
          />

          {site.adsEnabled || site.advertiseWith ? (
            <SponsorSlot variant="inline" />
          ) : caps.showSponsors && !caps.isPaid ? (
            <AdSlot
              variant="inline"
              title="Sponsor slot"
              body="Shown below the console on the free plan. Pro removes it everywhere."
              cta="Go Pro"
              href="#/hosting"
            />
          ) : null}

          <Card className="p-3">
            <button
              type="button"
              onClick={() => setTestOpen((open) => !open)}
              aria-expanded={testOpen}
              className="flex min-h-[40px] w-full items-center justify-between text-left"
            >
              <span className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <Send size={14} /> Test your bot
              </span>
              <ChevronDown size={15} className={`text-muted transition-transform ${testOpen ? 'rotate-180' : ''}`} />
            </button>
            {testOpen ? (
              <div className="mt-2 space-y-2">
                <p className="text-[12.5px] leading-relaxed text-muted">
                  Sends a message as a check. If the bot is offline it only verifies the setup and nothing reaches the
                  server.
                </p>
                <div className="flex gap-2">
                  <input
                    className={inputClass}
                    value={testDraft}
                    onChange={(event) => setTestDraft(event.target.value)}
                    maxLength={200}
                    aria-label="Test message"
                  />
                  <Button onClick={runTest} loading={testing}>
                    Test
                  </Button>
                </div>
                {testReply ? (
                  <p className="rounded-md border border-line bg-surface-2 px-3 py-2 text-[12.5px] text-ink-soft">
                    {testReply}
                  </p>
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>

        <div className="space-y-4">
          <Card className="p-4">
            <h2 className="text-[13px] font-semibold text-ink">In game now</h2>
            <dl className="mt-3 space-y-3">
              <div>
                <div className="flex items-center justify-between text-[12.5px]">
                  <dt className="flex items-center gap-1.5 text-muted">
                    <Heart size={13} className="text-stop" /> Health
                  </dt>
                  <dd className="font-medium text-ink">
                    {vitals?.health != null ? `${vitals.health} / 20` : '—'}
                  </dd>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-stop/80 transition-all" style={{ width: `${healthPct}%` }} />
                </div>
              </div>
              <div>
                <div className="flex items-center justify-between text-[12.5px]">
                  <dt className="flex items-center gap-1.5 text-muted">
                    <Utensils size={13} className="text-wait" /> Food
                  </dt>
                  <dd className="font-medium text-ink">{vitals?.food != null ? `${vitals.food} / 20` : '—'}</dd>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                  <div className="h-full rounded-full bg-wait/80 transition-all" style={{ width: `${foodPct}%` }} />
                </div>
              </div>
              <div className="flex items-center justify-between text-[12.5px]">
                <dt className="flex items-center gap-1.5 text-muted">
                  <MapPin size={13} /> Position
                </dt>
                <dd className="font-mono text-[12px] text-ink">
                  {position ? `${position.x}, ${position.y}, ${position.z}` : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between text-[12.5px]">
                <dt className="flex items-center gap-1.5 text-muted">
                  <Users size={13} /> Players nearby
                </dt>
                <dd className="font-medium text-ink">{vitals?.playersOnline ? vitals.playersOnline : '—'}</dd>
              </div>
              {vitals?.reconnects ? (
                <div className="flex items-center justify-between text-[12.5px]">
                  <dt className="text-muted">Reconnect attempts</dt>
                  <dd className="font-medium text-ink">{vitals.reconnects}</dd>
                </div>
              ) : null}
            </dl>
          </Card>

          <Card className="p-4">
            <h2 className="text-[13px] font-semibold text-ink">AFK activity</h2>
            <p className="mt-0.5 text-[12px] text-muted">Changes apply immediately, even while running.</p>
            <div className="mt-2 space-y-1.5">
              {PRESET_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => void changePreset(option.value)}
                  aria-pressed={bot.afkPreset === option.value}
                  className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-[13px] transition ${
                    bot.afkPreset === option.value
                      ? 'border-brand bg-brand-soft text-brand'
                      : 'border-line text-ink-soft hover:border-line-strong'
                  }`}
                >
                  <span>
                    <span className="block font-medium">{option.label}</span>
                    <span className="block text-[11.5px] text-muted">{option.hint}</span>
                  </span>
                  {bot.afkPreset === option.value ? <span className="h-2 w-2 rounded-full bg-brand" /> : null}
                </button>
              ))}
            </div>
          </Card>

          <Card className="p-4">
            <h2 className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
              <Settings2 size={14} /> Behaviour
            </h2>
            <div className="mt-1 divide-y divide-line">
              <Toggle checked={bot.autoReconnect} onChange={(value) => void toggleFlag('autoReconnect', value)} label="Reconnect after a kick" />
              <Toggle checked={bot.autoAuth} onChange={(value) => void toggleFlag('autoAuth', value)} label="Auto-login when asked" />
              <Toggle checked={bot.autoEat} onChange={(value) => void toggleFlag('autoEat', value)} label="Eat when hungry" />
            </div>
            <div className="mt-3 border-t border-line pt-3">
              <p className="mb-1.5 text-[12px] text-muted">Where this bot runs</p>
              <Segmented
                label="Run mode"
                value={bot.runMode}
                onChange={(mode) => void switchRunMode(mode)}
                options={[
                  { value: 'pc', label: 'This PC' },
                  { value: 'cloud', label: '24/7 cloud' }
                ]}
              />
              <p className="mt-1.5 text-[11.5px] leading-snug text-muted">
                {bot.runMode === 'cloud'
                  ? 'Runs on the cloud server, even when this device is off.'
                  : 'Runs here, free and unlimited, while this computer is on.'}
              </p>
            </div>
            <dl className="mt-3 space-y-1.5 border-t border-line pt-3 text-[12.5px]">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Password saved</dt>
                <dd className="text-right text-ink">{bot.hasPassword ? 'Yes, encrypted' : 'No'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Join command</dt>
                <dd className="truncate font-mono text-right text-[11.5px] text-ink">{bot.joinCommand ?? '—'}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Proxy</dt>
                <dd className="text-right text-ink">{bot.hasProxy ? 'Enabled' : 'None'}</dd>
              </div>
            </dl>
          </Card>

          <Card className="p-4">
            <h2 className="text-[13px] font-semibold text-ink">Remove bot</h2>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted">
              Deletes this bot and its chat history. The Minecraft account itself is untouched.
            </p>
            <div className="mt-2.5 flex items-center gap-2">
              {confirmDelete ? (
                <>
                  <Button variant="danger" size="sm" onClick={remove} icon={<Trash2 size={14} />}>
                    Yes, remove it
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </Button>
                </>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(true)} icon={<Trash2 size={14} />}>
                  Remove
                </Button>
              )}
            </div>
          </Card>
        </div>
      </div>

      <div className="mt-6">
        <BotPlugins botId={bot.id} running={running} />
      </div>

      {editing ? (
        <Card className="mt-4 p-4 md:p-5">
          <h2 className="mb-3 text-[15px] font-semibold text-ink">Edit {bot.name}</h2>
          <BotForm
            bot={bot}
            submitting={saving}
            error={editError}
            onSubmit={saveEdit}
            onCancel={() => {
              setEditing(false);
              setEditError(null);
            }}
          />
        </Card>
      ) : null}

      <LogDrawer open={logsOpen} onClose={() => setLogsOpen(false)} logs={logs} />
    </>
  );
}
