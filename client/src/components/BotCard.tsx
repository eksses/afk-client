import { useNavigate } from 'react-router-dom';
import { Loader2, MessageSquare, Play, ScrollText, Square } from 'lucide-react';
import type { Bot } from '../lib/types';
import { durationSince } from '../lib/format';
import { Button, EditionBadge, ModeBadge, StatusPill } from './ui';

interface Props {
  bot: Bot;
  busy: boolean;
  onStart(bot: Bot): void;
  onStop(bot: Bot): void;
}

/**
 * Max four data points: identity, status, address, hosting mode.
 * Primary action is a single toggle on the right of the footer.
 */
export function BotCard({ bot, busy, onStart, onStop }: Props) {
  const navigate = useNavigate();
  const status = bot.live?.status ?? bot.status;
  const running = status === 'online' || status === 'connecting' || status === 'reconnecting';
  const hint = bot.live?.detail ?? bot.statusDetail;

  return (
    <article
      className="card flex min-h-[196px] flex-col p-4 transition-colors hover:border-line-strong"
      aria-labelledby={`bot-${bot.id}-name`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border text-sm font-semibold ${
              bot.edition === 'java'
                ? 'border-line bg-surface-2 text-ink-soft'
                : 'border-line bg-surface-2 text-ink-soft'
            }`}
            aria-hidden
          >
            {bot.name.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h3 id={`bot-${bot.id}-name`} className="truncate text-[15px] font-semibold leading-tight text-ink">
              {bot.name}
            </h3>
            <p className="mt-0.5 truncate font-mono text-[12px] text-muted">{bot.address}</p>
          </div>
        </div>
        <StatusPill status={status} />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <EditionBadge edition={bot.edition} />
        <ModeBadge mode={bot.runMode} />
        <span className="inline-flex h-6 items-center rounded-full border border-line bg-surface-2 px-2 text-[11.5px] text-muted">
          {running ? `up ${durationSince(bot.live?.sessionStartedAt ?? null)}` : `seen ${bot.lastSeenAt ? 'recently' : 'never'}`}
        </span>
      </div>

      <p className="mt-3 line-clamp-2 min-h-[36px] text-[12.5px] leading-relaxed text-muted">
        {running ? hint || 'Connected to the server' : hint || `Plays as ${bot.username}`}
      </p>

      <div className="mt-auto flex items-center gap-2 pt-3">
        <Button
          variant="ghost"
          size="sm"
          icon={<MessageSquare size={15} />}
          onClick={() => navigate(`/bots/${bot.id}`)}
          className="px-2.5"
        >
          Console
        </Button>
        <Button
          variant="ghost"
          size="sm"
          icon={<ScrollText size={15} />}
          onClick={() => navigate(`/bots/${bot.id}?logs=1`)}
          className="hidden px-2.5 sm:inline-flex"
        >
          Logs
        </Button>
        <div className="ml-auto">
          {running ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onStop(bot)}
              loading={busy}
              icon={<Square size={14} />}
              className="min-w-[104px]"
            >
              Leave
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              onClick={() => onStart(bot)}
              loading={busy}
              icon={busy ? <Loader2 size={14} /> : <Play size={14} />}
              className="min-w-[104px]"
            >
              Join
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}
