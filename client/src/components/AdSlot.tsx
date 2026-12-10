import { useEffect, useState } from 'react';
import { Megaphone, X } from 'lucide-react';

interface AdSlotProps {
  variant?: 'sidebar' | 'inline';
  /** Sponsor copy. Swap for AdSense markup by rendering the ad unit here. */
  title?: string;
  body?: string;
  cta?: string;
  href?: string;
}

/**
 * A sponsor card, not an ad wall.
 *
 * Rules built in:
 *  - fixed height (no layout shift while it loads)
 *  - collapses quietly if an ad blocker removes it or the user dismissed it
 *  - hidden entirely for Pro accounts (the parent never mounts it when isPro)
 *  - no popups, no interstitials, no auto-play
 */
export function AdSlot({
  variant = 'sidebar',
  title = 'Sponsored',
  body = 'Your ad could sit here, quietly, without blocking anything.',
  cta = 'Learn more',
  href = 'https://example.com'
}: AdSlotProps) {
  const [visible, setVisible] = useState(true);
  const [dismissed, setDismissed] = useState(
    () => sessionStorage.getItem('afk.ad.hidden') === '1'
  );

  // Detect an ad blocker removing the element (or a browser hiding it).
  useEffect(() => {
    const el = document.getElementById(`ad-slot-${variant}`);
    if (!el) return;
    const timer = window.setTimeout(() => {
      if (el.offsetHeight === 0) setVisible(false);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [variant]);

  if (!visible || dismissed) return null;

  // In-app destinations (like #/hosting) stay in the SPA.
  const linkProps = href.startsWith('#')
    ? {}
    : { target: '_blank', rel: 'noopener noreferrer sponsored' };

  const dismiss = () => {
    sessionStorage.setItem('afk.ad.hidden', '1');
    setDismissed(true);
  };

  if (variant === 'inline') {
    return (
      <div
        id={`ad-slot-${variant}`}
        className="flex h-[90px] items-center gap-3 rounded-lg border border-line bg-surface px-4"
        aria-label="Sponsor"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
          <Megaphone size={16} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium text-ink">{title}</p>
          <p className="truncate text-[12.5px] text-muted">{body}</p>
        </div>
        <a
          href={href}
          {...linkProps}
          className="shrink-0 rounded-md border border-line px-2.5 py-1 text-[12px] font-medium text-ink-soft hover:border-line-strong"
        >
          {cta}
        </a>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Hide sponsor card"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-ink"
        >
          <X size={14} />
        </button>
      </div>
    );
  }

  return (
    <div id={`ad-slot-${variant}`} className="min-h-[90px] rounded-lg border border-line bg-surface p-3" aria-label="Sponsor">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-muted">
          <Megaphone size={12} aria-hidden /> Sponsor
        </span>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Hide sponsor card"
          className="flex h-7 w-7 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>
      <p className="mt-1.5 text-[12.5px] font-medium leading-snug text-ink">{title}</p>
      <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted">{body}</p>
      <a
        href={href}
        {...linkProps}
        className="mt-2 inline-block text-[12px] font-medium text-brand hover:underline"
      >
        {cta}
      </a>
    </div>
  );
}
