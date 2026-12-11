import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, RefreshCw, Server, WifiOff } from 'lucide-react';
import { AdSlot } from '../components/AdSlot';
import { SponsorSlot } from '../components/SponsorSlot';
import { useSite } from '../state/SiteContext';
import { useCapabilities } from '../state/CapabilityContext';
import { BotCard } from '../components/BotCard';
import { BotForm } from '../components/BotForm';
import { BotCardSkeleton, Button, Card, EmptyState } from '../components/ui';
import { PageHeader } from '../components/AppShell';

import { useLive } from '../state/LiveContext';
import { useToast } from '../state/ToastContext';
import { api, type BotInput } from '../lib/api';
import type { Bot, Quota } from '../lib/types';
import { durationSince, formatMinutes } from '../lib/format';

export function Dashboard() {
  const { site } = useSite();
  const caps = useCapabilities();
  const { subscribe, connected } = useLive();
  const toast = useToast();

  const [bots, setBots] = useState<Bot[]>([]);
  const [quota, setQuota] = useState<Quota | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      const result = await api.listBots();
      setBots(result.bots);
      setQuota(result.quota);
    } catch (error) {
      toast.push((error as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void load();
  }, [load]);

  // Live status/chat for every visible bot. Keyed by a stable string so a
  // status update does not tear down and rebuild the subscription.
  const botKey = bots.map((bot) => bot.id).join(',');
  const botIds = useMemo(() => (botKey ? botKey.split(',') : []), [botKey]);
  useEffect(() => {
    if (!botIds.length) return;
    return subscribe(botIds, (event) => {
      setBots((current) =>
        current.map((bot) => {
          if (bot.id !== event.botId) return bot;
          if (event.type === 'live') return { ...bot, status: event.live.status, live: event.live };
          if (event.type === 'status') {
            return {
              ...bot,
              status: event.status,
              live: bot.live ? { ...bot.live, status: event.status, detail: event.detail } : bot.live
            };
          }
          return bot;
        })
      );
    });
  }, [botIds, subscribe]);

  const setBusy = (id: string, busy: boolean) =>
    setBusyIds((current) => {
      const next = new Set(current);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });

  /** Optimistic toggle: the pill flips immediately, then settles on the server truth. */
  const toggle = async (bot: Bot, action: 'start' | 'stop') => {
    const optimistic = action === 'start' ? 'connecting' : 'offline';
    setBots((current) => current.map((item) => (item.id === bot.id ? { ...item, status: optimistic } : item)));
    setBusy(bot.id, true);
    try {
      const result = action === 'start' ? await api.startBot(bot.id) : await api.stopBot(bot.id);
      setBots((current) => current.map((item) => (item.id === bot.id ? result.bot : item)));
      toast.push(
        action === 'start' ? `Joining ${bot.address}…` : `${bot.name} left the server.`,
        'success'
      );
    } catch (error) {
      setBots((current) => current.map((item) => (item.id === bot.id ? bot : item)));
      toast.push((error as Error).message, 'error');
    } finally {
      setBusy(bot.id, false);
      void api
        .listBots()
        .then((result) => {
          setBots(result.bots);
          setQuota(result.quota);
        })
        .catch(() => {});
    }
  };

  const createBot = async (input: BotInput) => {
    setSubmitting(true);
    setCreateError(null);
    try {
      await api.createBot(input);
      setCreating(false);
      toast.push(`${input.name} was added. Press Join when you are ready.`, 'success');
      await load();
    } catch (error) {
      setCreateError((error as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const onlineCount = bots.filter((bot) => (bot.live?.status ?? bot.status) === 'online').length;
  const cloudBot = bots.find((bot) => bot.runMode === 'cloud');
  const cloudRemaining = quota?.minutesLimit != null ? Math.max(0, quota.minutesLimit - quota.minutesUsedToday) : null;

  return (
    <>
      <PageHeader
        title="My bots"
        subtitle={
          bots.length
            ? `${bots.length} bot${bots.length > 1 ? 's' : ''} · ${onlineCount} in game right now`
            : 'Add a bot and keep your server from going to sleep.'
        }
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="md"
              onClick={() => void load()}
              icon={<RefreshCw size={15} className={loading ? 'animate-spin' : ''} />}
              aria-label="Refresh bots"
            >
              <span className="hidden sm:inline">Refresh</span>
            </Button>
            <Button variant="primary" onClick={() => setCreating(true)} icon={<Plus size={16} />}>
              Add bot
            </Button>
          </div>
        }
      />

      {site.adsEnabled || site.advertiseWith ? (
        <div className="mb-4">
          <SponsorSlot variant="inline" />
        </div>
      ) : caps.showSponsors && !caps.isPaid ? (
        <div className="mb-4">
          <AdSlot
            variant="inline"
            title="Sponsor slot"
            body="One quiet line under the cards. Upgrade to Pro and it disappears."
            cta="See Pro"
            href="#/hosting"
          />
        </div>
      ) : null}

      {quota && !quota.unlimited ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-lg border border-line bg-surface px-4 py-3 text-[12.5px] text-muted">
          <span className="flex items-center gap-1.5">
            <Server size={14} />
            Cloud bots: {quota.cloudBotsUsed} of {quota.cloudBotSlots} used
          </span>
          <span className="flex items-center gap-1.5">
            <span className={`h-1.5 w-1.5 rounded-full ${cloudRemaining === 0 ? 'bg-stop' : 'bg-live'}`} />
            {cloudRemaining === 0
              ? 'Daily cloud time used up, resets at midnight UTC'
              : `${formatMinutes(cloudRemaining ?? 0)} of cloud time left today`}
          </span>
          {cloudBot && (cloudBot.live?.status ?? cloudBot.status) === 'online' ? (
            <span>Cloud session: {durationSince(cloudBot.live?.sessionStartedAt ?? null)}</span>
          ) : null}
          {caps.showBilling ? (
            <a href="#/hosting" className="ml-auto font-medium text-brand hover:underline">
              Upgrade
            </a>
          ) : null}
        </div>
      ) : null}

      {creating ? (
        <Card className="mb-4 p-4 md:p-5">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold text-ink">Add a Minecraft bot</h2>
            <span className="text-[12px] text-muted">Four fields is all you need</span>
          </div>
          <BotForm
            submitting={submitting}
            error={createError}
            onSubmit={createBot}
            onCancel={() => {
              setCreating(false);
              setCreateError(null);
            }}
          />
        </Card>
      ) : null}

      {loading ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((index) => (
            <BotCardSkeleton key={index} />
          ))}
        </div>
      ) : bots.length === 0 && !creating ? (
        <EmptyState
          icon={<Server size={22} />}
          title="No bots yet"
          body="Add your server address, pick a username, and press Join. It takes about a minute, and you never need to type a command."
          action={
            <Button variant="primary" onClick={() => setCreating(true)} icon={<Plus size={16} />}>
              Add your first bot
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {bots.map((bot) => (
            <BotCard
              key={bot.id}
              bot={bot}
              busy={busyIds.has(bot.id)}
              onStart={(target) => void toggle(target, 'start')}
              onStop={(target) => void toggle(target, 'stop')}
            />
          ))}
        </div>
      )}

      {bots.length > 0 ? (
        <p className="mt-4 flex items-center gap-1.5 text-[12px] text-muted">
          {connected ? (
            <>
              <span className="h-1.5 w-1.5 rounded-full bg-live" /> Status updates arrive live. You can close this tab.
            </>
          ) : (
            <>
              <WifiOff size={13} /> Reconnecting to live updates. Bots keep running on the server.
            </>
          )}
        </p>
      ) : null}
    </>
  );
}
