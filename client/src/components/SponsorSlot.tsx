import { useEffect, useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import { useSite } from '../state/SiteContext';
import { useAuth } from '../state/AuthContext';
import type { SponsorUnit } from '../lib/api';

/**
 * A sponsor card, filled from the admin panel.
 *
 * Rules kept by design (and by the panel's own validation):
 *  - fixed height, so nothing shifts while it loads or after it renders;
 *  - no popups, no interstitials, no auto-playing media;
 *  - hidden for Pro accounts unless the admin explicitly chose "everyone";
 *  - dismissal is remembered for the session, quietly;
 *  - links are https only and open in a new tab, marked `sponsored`.
 *
 * When no unit is configured it falls back to a plain invitation to advertise,
 * which is what most self-hosted installs will show.
 */
export function SponsorSlot({
  variant = 'sidebar',
  className = ''
}: {
  variant: 'sidebar' | 'inline';
  className?: string;
}) {
  const { site } = useSite();
  const { user } = useAuth();
  const [dismissed, setDismissed] = useState(() => sessionStorage.getItem('afk.ad.hidden') === '1');
  const [visible, setVisible] = useState(true);

  const unit: SponsorUnit | null = site.sponsor[variant];

  // If an ad blocker removes the frame, collapse instead of leaving a hole.
  useEffect(() => {
    const element = document.getElementById(`sponsor-${variant}`);
    if (!element) return;
    const timer = window.setTimeout(() => {
      if (element.offsetHeight === 0) setVisible(false);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [variant, unit]);

  // No paid tier means nobody can pay the sponsor away, so the slot is not
  // shown at all: an ad with no escape is worse than no ad.
  const isPro = user?.isPro ?? false;
  if (isPro && unit?.audience === 'free') return null;
  if (!visible || dismissed) return null;

  const dismiss = () => {
    sessionStorage.setItem('afk.ad.hidden', '1');
    setDismissed(true);
  };

  const linkProps = /^https:\/\//i.test(unit?.href ?? '')
    ? { target: '_blank', rel: 'noopener noreferrer sponsored' }
    : {};

  if (!unit) {
    // No sponsor sold yet: a small, dismissible invitation rather than empty space.
    return (
      <div id={`sponsor-${variant}`} className={`${variant === 'inline' ? 'h-[76px]' : 'h-[92px]'} card flex items-center gap-3 p-3 ${className}`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
          <Megaphone size={14} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[12.5px] font-medium text-ink">Sponsor this space</p>
          <p className="truncate text-[11.5px] text-muted">
            {site.advertiseWith ? 'A quiet, fixed-size card. No popups.' : 'Ads can be switched on by the admin.'}
          </p>
        </div>
        {site.advertiseWith ? (
          <a
            href={`mailto:${site.advertiseWith}?subject=Sponsorship%20enquiry`}
            className="shrink-0 rounded-md border border-line px-2.5 py-1 text-[11.5px] font-medium text-ink-soft hover:border-line-strong"
          >
            Ask
          </a>
        ) : null}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Hide sponsor card"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-surface-2 hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>
    );
  }

  if (variant === 'inline') {
    return (
      <div
        id={`sponsor-${variant}`}
        className={`flex h-[90px] items-center gap-3 rounded-lg border border-line bg-surface px-4 ${className}`}
        aria-label="Sponsor"
      >
        {unit.imageUrl ? (
          <img
            src={unit.imageUrl}
            alt=""
            width={36}
            height={36}
            loading="lazy"
            className="h-9 w-9 shrink-0 rounded-md object-cover"
          />
        ) : (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-surface-2 text-muted">
            <Megaphone size={16} aria-hidden />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10.5px] font-medium uppercase tracking-wider text-muted">Sponsored</p>
          <p className="truncate text-[13px] font-medium text-ink">{unit.title}</p>
          {unit.body ? <p className="truncate text-[12px] text-muted">{unit.body}</p> : null}
        </div>
        {unit.href ? (
          <a
            href={unit.href}
            {...linkProps}
            className="shrink-0 rounded-md border border-line px-2.5 py-1 text-[12px] font-medium text-ink-soft hover:border-line-strong"
          >
            {unit.cta || 'Learn more'}
          </a>
        ) : null}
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
    <div id={`sponsor-${variant}`} className={`card flex h-[152px] flex-col overflow-hidden p-3 ${className}`} aria-label="Sponsor">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 text-[10.5px] font-medium uppercase tracking-wider text-muted">
          <Megaphone size={12} aria-hidden /> Sponsored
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
      {unit.imageUrl ? (
        <img
          src={unit.imageUrl}
          alt=""
          loading="lazy"
          className="mt-2 h-20 w-full rounded-md border border-line object-cover"
        />
      ) : null}
      <p className="mt-1.5 line-clamp-2 text-[12.5px] font-medium leading-snug text-ink">{unit.title}</p>
      {unit.body ? <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted">{unit.body}</p> : null}
      {unit.href ? (
        <a href={unit.href} {...linkProps} className="mt-auto inline-block pt-2 text-[12px] font-medium text-brand hover:underline">
          {unit.cta || 'Learn more'}
        </a>
      ) : null}
    </div>
  );
}
