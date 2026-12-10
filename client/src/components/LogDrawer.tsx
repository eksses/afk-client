import { useEffect, useRef } from 'react';
import { Terminal, X } from 'lucide-react';

interface Props {
  open: boolean;
  onClose(): void;
  logs: string[];
}

/**
 * Raw engine output, hidden behind "Developer logs".
 * Standard users never see socket codes or stack traces unless they ask.
 */
export function LogDrawer({ open, onClose, logs }: Props) {
  const bottom = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    bottom.current?.scrollIntoView({ block: 'end' });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, logs, onClose]);

  return (
    <div
      className={`fixed inset-0 z-50 ${open ? '' : 'pointer-events-none'}`}
      aria-hidden={!open}
      role="dialog"
      aria-modal="true"
      aria-label="Developer logs"
    >
      <button
        type="button"
        onClick={onClose}
        tabIndex={open ? 0 : -1}
        className={`absolute inset-0 bg-ink/30 transition-opacity ${open ? 'opacity-100' : 'opacity-0'}`}
        aria-label="Close logs"
      />
      <div
        className={`absolute inset-x-0 bottom-0 flex max-h-[75dvh] flex-col rounded-t-xl border-t border-line bg-surface transition-transform duration-200 md:inset-y-0 md:left-auto md:w-[520px] md:rounded-none md:border-l md:border-t-0 ${
          open ? 'translate-y-0 md:translate-x-0' : 'translate-y-full md:translate-y-0 md:translate-x-full'
        }`}
      >
        <header className="flex items-center justify-between border-b border-line px-4 py-2.5">
          <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
            <Terminal size={15} aria-hidden />
            Developer logs
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
            aria-label="Close logs"
          >
            <X size={17} />
          </button>
        </header>
        <div className="scroll-thin flex-1 overflow-y-auto bg-[#18181b] px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-zinc-400">
          {logs.length === 0 ? (
            <p className="text-zinc-500">Nothing yet. Start the bot and lines will appear here.</p>
          ) : (
            logs.map((line, index) => (
              <div key={`${index}-${line.slice(0, 12)}`} className="break-words py-[1px]">
                <span className="text-zinc-600">{line.slice(11, 19)}</span> {line.slice(20)}
              </div>
            ))
          )}
          <div ref={bottom} />
        </div>
        <footer className="border-t border-line px-4 py-2 text-[11.5px] text-muted">
          These lines are for troubleshooting. They never appear on your dashboard.
        </footer>
      </div>
    </div>
  );
}
