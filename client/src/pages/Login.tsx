import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Moon, Sun } from 'lucide-react';
import { useAuth } from '../state/AuthContext';
import { useSite } from '../state/SiteContext';
import { Button, Field, inputClass } from '../components/ui';

export function Login() {
  const { login, signup } = useAuth();
  const { site } = useSite();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'signin') await login(email.trim(), password);
      else await signup(email.trim(), password, displayName.trim());
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle('dark', next);
    localStorage.setItem('afk.theme', next ? 'dark' : 'light');
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas">
      <header className="flex h-16 items-center justify-between px-5">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" aria-hidden>
              <rect x="4" y="7" width="16" height="11" rx="2.5" />
              <path d="M9 12h.01M15 12h.01M9.5 15.5h5" />
            </svg>
          </span>
          <span className="text-[15px] font-semibold tracking-tight">{site.appName}</span>
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          className="flex h-11 w-11 items-center justify-center rounded-lg text-muted hover:bg-surface-2"
          aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {dark ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </header>

      <main className="flex flex-1 items-start justify-center px-4 pt-6 md:items-center md:pt-0">
        <div className="w-full max-w-[860px] overflow-hidden rounded-xl border border-line bg-surface md:grid md:grid-cols-[1.05fr_1fr]">
          <div className="hidden flex-col justify-between border-r border-line bg-surface-2 p-8 md:flex">
            <div>
              <h1 className="text-[22px] font-semibold leading-snug tracking-tight text-ink">
                Keep your server awake while you sleep.
              </h1>
              <p className="mt-2 text-[13.5px] leading-relaxed text-muted">
                Run a Minecraft bot on this computer for free, or keep it online 24/7. Read in-game chat and type
                commands from your phone.
              </p>
            </div>
            <ul className="space-y-3 text-[13px] text-ink-soft">
              {[
                'Java and Bedrock servers',
                'Auto login for AuthMe servers',
                'Reconnects after a kick or restart',
                'Works offline on your own PC'
              ].map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-live" />
                  {item}
                </li>
              ))}
            </ul>
            <p className="text-[12px] text-muted">No credit card. No terminal.</p>
          </div>

          <div className="p-6 md:p-8">
            <div className="mb-5 inline-flex rounded-lg border border-line p-0.5">
              {(site.allowSignups ? (['signin', 'signup'] as const) : (['signin'] as const)).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    setMode(value);
                    setError(null);
                  }}
                  className={`h-9 rounded-md px-3 text-[13px] font-medium transition ${
                    mode === value ? 'bg-surface-2 text-ink' : 'text-muted'
                  }`}
                >
                  {value === 'signin' ? 'Sign in' : 'Create account'}
                </button>
              ))}
            </div>

            <form onSubmit={submit} className="space-y-4">
              {mode === 'signup' ? (
                <Field label="Your name" htmlFor="displayName">
                  <input
                    id="displayName"
                    className={inputClass}
                    value={displayName}
                    onChange={(event) => setDisplayName(event.target.value)}
                    autoComplete="name"
                    required
                    placeholder="Alex"
                  />
                </Field>
              ) : null}

              <Field
                label={mode === 'signin' ? 'Email or username' : 'Email'}
                htmlFor="email"
                hint={mode === 'signin' ? undefined : 'You will sign in with this.'}
              >
                <input
                  id="email"
                  type={mode === 'signin' ? 'text' : 'email'}
                  className={inputClass}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  autoComplete={mode === 'signin' ? 'username' : 'email'}
                  required
                  placeholder={mode === 'signin' ? 'you@example.com or admin' : 'you@example.com'}
                />
              </Field>

              <Field
                label="Password"
                htmlFor="password"
                hint={mode === 'signup' ? 'At least 8 characters.' : undefined}
              >
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    className={`${inputClass} pr-11`}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    minLength={8}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center text-muted hover:text-ink"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </Field>

              {error ? (
                <p role="alert" className="rounded-lg border border-stop/25 bg-stop-soft px-3 py-2 text-[13px] text-stop">
                  {error}
                </p>
              ) : null}

              <Button type="submit" variant="primary" size="lg" loading={busy} className="w-full" icon={<ArrowRight size={16} />}>
                {mode === 'signin' ? 'Sign in' : 'Create account'}
              </Button>
            </form>

            {site.loginNote ? (
              <p className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[12.5px] leading-relaxed text-ink-soft">
                {site.loginNote}
              </p>
            ) : null}

            {!site.allowSignups ? (
              <p className="mt-3 text-center text-[12px] leading-relaxed text-muted">
                New accounts are closed on this server.
                {site.supportEmail ? (
                  <>
                    {' '}
                    Ask{' '}
                    <a href={`mailto:${site.supportEmail}`} className="font-medium text-brand hover:underline">
                      {site.supportEmail}
                    </a>{' '}
                    for access.
                  </>
                ) : null}
              </p>
            ) : null}

            <p className="mt-4 text-center text-[12px] leading-relaxed text-muted">
              Your server password is encrypted before it is stored and is never shown again.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
