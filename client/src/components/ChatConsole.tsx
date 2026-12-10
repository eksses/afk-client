import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Eraser, MessageSquare, Pause, Play } from 'lucide-react';
import type { ChatLine } from '../lib/types';
import { clockTime, parseMinecraftText } from '../lib/format';
import { Button } from './ui';

const QUICK_COMMANDS = ['/spawn', '/home', '/bal', 'Jump'] as const;

interface Props {
  lines: ChatLine[];
  online: boolean;
  sending: boolean;
  onSend(message: string): void;
  onClear(): void;
}

/**
 * The in-game chat, rendered on a dark surface purely so the § colour codes
 * read the way they do in Minecraft. Everything else stays light/neutral.
 */
export function ChatConsole({ lines, online, sending, onSend, onClear }: Props) {
  const [draft, setDraft] = useState('');
  const [following, setFollowing] = useState(true);
  const scroller = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!following) return;
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, following]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onScroll = () => {
      const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      setFollowing(atBottom);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const value = draft.trim();
    if (!value) return;
    onSend(value);
    setDraft('');
  };

  const grouped = useMemo(() => lines.slice(-400), [lines]);

  return (
    <section className="card overflow-hidden" aria-label="In-game chat">
      <header className="flex items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
          <MessageSquare size={15} aria-hidden />
          In-game chat
          <span
            className={`ml-1 inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] ${
              online ? 'border-live/25 bg-live-soft text-live' : 'border-line bg-surface-2 text-muted'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${online ? 'bg-live' : 'bg-muted/60'}`} />
            {online ? 'live' : 'offline'}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setFollowing((value) => !value)}
            className="flex h-9 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted hover:bg-surface-2 hover:text-ink"
            aria-pressed={!following}
          >
            {following ? <Pause size={13} /> : <Play size={13} />}
            {following ? 'Following' : 'Paused'}
          </button>
          <button
            type="button"
            onClick={onClear}
            className="flex h-9 items-center gap-1.5 rounded-md px-2 text-[12px] text-muted hover:bg-surface-2 hover:text-ink"
          >
            <Eraser size={13} /> Clear
          </button>
        </div>
      </header>

      <div
        ref={scroller}
        className="scroll-thin h-[300px] overflow-y-auto bg-[#18181b] px-3 py-2.5 font-mono text-[12.5px] leading-relaxed md:h-[360px]"
        role="log"
        aria-live="polite"
        aria-relevant="additions"
      >
        {grouped.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center">
            <MessageSquare size={20} className="text-zinc-600" aria-hidden />
            <p className="text-[12.5px] text-zinc-400">
              {online ? 'Chat will appear here as players talk.' : 'Join the server to see chat here.'}
            </p>
            <p className="text-[11.5px] text-zinc-500">You can still type commands below.</p>
          </div>
        ) : (
          grouped.map((line) => (
            <div key={line.id} className="flex gap-2 py-[1.5px]">
              <span className="shrink-0 text-[11px] text-zinc-600">{clockTime(line.createdAt)}</span>
              {line.kind === 'chat' ? (
                <span className="min-w-0 break-words text-zinc-300">
                  <span className="text-zinc-500">&lt;</span>
                  <span className="text-[#55FF55]">{line.sender}</span>
                  <span className="text-zinc-500">&gt;</span>{' '}
                  <ChatText text={line.message} />
                </span>
              ) : (
                <span className="min-w-0 break-words">
                  <ChatText text={line.message} />
                </span>
              )}
            </div>
          ))
        )}
      </div>

      <div className="border-t border-line px-3 pb-3 pt-2.5">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {QUICK_COMMANDS.map((command) => (
            <button
              key={command}
              type="button"
              onClick={() => onSend(command)}
              className="inline-flex h-9 items-center rounded-full border border-line bg-surface px-3 text-[12.5px] font-medium text-ink-soft transition hover:border-line-strong hover:bg-surface-2 active:translate-y-px"
            >
              {command}
            </button>
          ))}
        </div>

        <form onSubmit={submit} className="flex items-end gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Send a chat message or command
          </label>
          <input
            id="chat-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            maxLength={256}
            placeholder={online ? 'Message or /command' : 'Bot is offline, so messages will not send'}
            className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/15"
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" variant="primary" size="md" loading={sending} disabled={!draft.trim()} icon={<ArrowUp size={16} />}>
            Send
          </Button>
        </form>
        <p className="mt-1.5 text-[11.5px] text-muted">
          Messages go out as the bot. Start with “/” to run a command.
        </p>
      </div>
    </section>
  );
}

function ChatText({ text }: { text: string }) {
  const segments = useMemo(() => parseMinecraftText(text), [text]);
  return (
    <>
      {segments.map((segment, index) => (
        <span
          key={index}
          style={{
            color: segment.color,
            fontWeight: segment.bold ? 700 : undefined,
            fontStyle: segment.italic ? 'italic' : undefined,
            textDecoration: [segment.underline ? 'underline' : '', segment.strike ? 'line-through' : '']
              .filter(Boolean)
              .join(' ') || undefined
          }}
        >
          {segment.text}
        </span>
      ))}
    </>
  );
}
