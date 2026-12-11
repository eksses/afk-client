import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, Server, Smartphone, Wifi, X } from 'lucide-react';
import { api, type BotInput } from '../lib/api';
import type { AfkPreset, Bot } from '../lib/types';
import { Button, Field, Segmented, Toggle, inputClass } from './ui';
import { useCapabilities } from '../state/CapabilityContext';

interface Props {
  bot?: Bot | null;
  initial?: Partial<BotInput>;
  submitting: boolean;
  error: string | null;
  onSubmit(input: BotInput): void;
  onCancel(): void;
}

const PRESETS: { value: AfkPreset; label: string; hint: string }[] = [
  { value: 'look_jump', label: 'Gentle look + jump', hint: 'Looks around and hops. Safest for keep-alive.' },
  { value: 'sneak_walk', label: 'Sneak and walk', hint: 'Small natural steps. Good for survival servers.' },
  { value: 'auto_swing', label: 'Auto swing', hint: 'Keeps swinging at a mob or XP farm.' },
  { value: 'still', label: 'Stand still', hint: 'No movement at all. Some servers will kick this.' }
];

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const USERNAME = /^[A-Za-z0-9_]{3,16}$/;

type PingState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ok'; detail: string }
  | { state: 'offline'; detail: string };

const STEPS = ['Server', 'Bot account', 'Where it runs'] as const;

/**
 * Add-bot wizard.
 *
 * Three short steps instead of one long form: server, account, hosting. A new
 * player never has to read about proxies, versions or presets to get in game;
 * everything technical lives in "More options".
 */
export function BotForm({ bot, initial, submitting, error, onSubmit, onCancel }: Props) {
  const caps = useCapabilities();
  const editing = Boolean(bot);
  const [step, setStep] = useState(0);

  const [name, setName] = useState(bot?.name ?? initial?.name ?? '');
  const [edition, setEdition] = useState<'java' | 'bedrock'>(bot?.edition ?? initial?.edition ?? 'java');
  const [host, setHost] = useState(bot?.host ?? initial?.host ?? '');
  const [username, setUsername] = useState(bot?.username ?? initial?.username ?? '');
  const [runMode, setRunMode] = useState<'pc' | 'cloud'>(bot?.runMode ?? initial?.runMode ?? 'pc');
  const [advancedOpen, setAdvancedOpen] = useState(editing);

  const [version, setVersion] = useState(bot?.version ?? '');
  const [authType, setAuthType] = useState<'offline' | 'microsoft' | 'xbox'>(bot?.authType ?? 'offline');
  const [password, setPassword] = useState('');
  const [joinCommand, setJoinCommand] = useState(bot?.joinCommand ?? '');
  const [proxyUrl, setProxyUrl] = useState('');
  const [preset, setPreset] = useState<AfkPreset>(
    bot?.afkPreset ?? (initial?.afkPreset as AfkPreset | undefined) ?? 'look_jump'
  );
  const [autoEat, setAutoEat] = useState(bot?.autoEat ?? initial?.autoEat ?? true);
  const [autoReconnect, setAutoReconnect] = useState(bot?.autoReconnect ?? initial?.autoReconnect ?? true);
  const [autoAuth, setAutoAuth] = useState(bot?.autoAuth ?? initial?.autoAuth ?? true);
  const [versions, setVersions] = useState<string[]>([]);
  const [showVersionList, setShowVersionList] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [ping, setPing] = useState<PingState>({ state: 'idle' });

  useEffect(() => {
    api
      .versions()
      .then(({ versions: list }) => setVersions(list))
      .catch(() => setVersions([]));
  }, []);

  const port = edition === 'bedrock' ? 19132 : 25565;

  // Suggest a name and username from the server address the first time around.
  useEffect(() => {
    if (editing) return;
    if (!name && host && !initial?.name) {
      const cleaned = host.replace(/^.*?:\/\//, '').split(':')[0]?.replace(/^www\./, '') ?? '';
      if (cleaned && !USERNAME.test(name)) {
        const base = cleaned.split('.')[0] ?? '';
        if (base && base.length >= 3) {
          setName(`${base.slice(0, 18)} keeper`.trim());
        }
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host]);

  const errors = useMemo(() => {
    const result: Record<string, string> = {};
    if (name.trim().length < 2) result.name = 'Give the bot a name so you can find it later.';
    if (name.trim().length > 40) result.name = 'Keep the name under 40 characters.';

    const rawHost = host.trim().toLowerCase().replace(/^minecraft:\/\//, '').replace(/^https?:\/\//, '');
    const hostOnly = rawHost.split(':')[0] ?? '';
    if (!hostOnly) result.host = 'Enter the address of your server.';
    else if (!IPV4.test(hostOnly) && !HOSTNAME.test(hostOnly)) {
      result.host = 'That does not look like a server address. Try play.example.net';
    } else if (IPV4.test(hostOnly) && hostOnly.split('.').some((part) => Number(part) > 255)) {
      result.host = 'That IP address is not valid.';
    } else if (rawHost.includes(':') && !/:\d{2,5}$/.test(rawHost)) {
      result.host = 'The port needs to be a number, like play.example.net:25566';
    }

    if (!USERNAME.test(username.trim())) {
      result.username = 'Use 3–16 letters, numbers or underscores.';
    }
    return result;
  }, [name, host, username]);

  const stepValid = (index: number): boolean => {
    if (index === 0) return !errors.host;
    if (index === 1) return !errors.username && !errors.name;
    return true;
  };

  const goNext = () => {
    setTouched({ host: true, username: true, name: true });
    if (!stepValid(step)) return;
    setStep((current) => Math.min(STEPS.length - 1, current + 1));
  };

  const checkServer = async () => {
    if (!host.trim()) return;
    setTouched((current) => ({ ...current, host: true }));
    setPing({ state: 'checking' });
    try {
      const result = await api.pingServer({ host: host.trim(), edition });
      if (result.unverified) {
        setPing({ state: 'ok', detail: result.note ?? 'Checked when the bot joins.' });
        return;
      }
      if (result.reachable) {
        const players = result.players ? `${result.players.online}/${result.players.max} players` : '';
        setPing({
          state: 'ok',
          detail: [result.version, players, result.latencyMs ? `${result.latencyMs} ms` : '']
            .filter(Boolean)
            .join(' · ')
        });
      } else {
        setPing({ state: 'offline', detail: result.note ?? 'No answer from that address.' });
      }
    } catch (caught) {
      setPing({ state: 'offline', detail: (caught as Error).message });
    }
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setTouched({ host: true, username: true, name: true });
    if (!stepValid(0) || !stepValid(1)) {
      setStep(!stepValid(0) ? 0 : 1);
      return;
    }
    onSubmit({
      name: name.trim(),
      edition,
      host: host.trim(),
      username: username.trim(),
      runMode,
      version: edition === 'java' ? version || null : null,
      authType,
      password: password ? password : undefined,
      joinCommand: joinCommand.trim() || null,
      proxyUrl: proxyUrl.trim() || null,
      afkPreset: preset,
      autoEat,
      autoReconnect,
      autoAuth
    });
  };

  const showStep = (index: number) => editing || step === index;

  return (
    <form onSubmit={submit} className="space-y-5">
      {!editing ? (
        <ol className="flex items-center gap-1.5" aria-label="Add bot steps">
          {STEPS.map((label, index) => {
            const done = index < step;
            const active = index === step;
            return (
              <li key={label} className="flex min-w-0 flex-1 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => (index < step ? setStep(index) : goNext())}
                  aria-current={active ? 'step' : undefined}
                  className="flex min-h-[32px] min-w-0 items-center gap-1.5 text-left"
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px] font-medium ${
                      done
                        ? 'border-live bg-live-soft text-live'
                        : active
                          ? 'border-brand bg-brand text-white'
                          : 'border-line bg-surface-2 text-muted'
                    }`}
                  >
                    {done ? <Check size={12} /> : index + 1}
                  </span>
                  <span
                    className={`truncate text-[12px] font-medium ${active ? 'text-ink' : done ? 'text-ink-soft' : 'text-muted'}`}
                  >
                    {label}
                  </span>
                </button>
                {index < STEPS.length - 1 ? <span className="h-px flex-1 bg-line" aria-hidden /> : null}
              </li>
            );
          })}
        </ol>
      ) : null}

      {/* ── Step 1: the server ─────────────────────────────────────── */}
      {showStep(0) ? (
        <div className="space-y-4">
          <Field label="Edition" hint="Java for PC servers. Bedrock covers phones, consoles and Geyser servers.">
            <Segmented
              label="Edition"
              value={edition}
              onChange={(next) => {
                setEdition(next);
                setAuthType('offline');
                setPing({ state: 'idle' });
              }}
              options={[
                { value: 'java', label: 'Java', icon: <Server size={15} /> },
                { value: 'bedrock', label: 'Bedrock', icon: <Smartphone size={15} /> }
              ]}
            />
          </Field>

          <Field
            label="Server address"
            htmlFor="bot-host"
            hint={`Port ${port} is used automatically unless you add one, like play.example.net:25566.`}
            error={touched.host ? errors.host : ping.state === 'offline' ? ping.detail : undefined}
          >
            <div className="flex gap-2">
              <input
                id="bot-host"
                className={inputClass}
                value={host}
                onChange={(event) => {
                  setHost(event.target.value);
                  setPing({ state: 'idle' });
                }}
                onBlur={() => setTouched((current) => ({ ...current, host: true }))}
                placeholder={edition === 'bedrock' ? 'play.example.net or 192.168.1.20' : 'play.example.net'}
                autoComplete="off"
                spellCheck={false}
                inputMode="url"
                aria-invalid={Boolean(touched.host && errors.host)}
                required
              />
              <Button type="button" onClick={checkServer} loading={ping.state === 'checking'} icon={<Wifi size={15} />}>
                Check
              </Button>
            </div>
            {ping.state === 'ok' ? (
              <p className="flex items-center gap-1.5 text-[12.5px] text-live">
                <Check size={13} /> Server answered{ping.detail ? ` · ${ping.detail}` : ''}
              </p>
            ) : null}
          </Field>
        </div>
      ) : null}

      {/* ── Step 2: the account ────────────────────────────────────── */}
      {showStep(1) ? (
        <div className="space-y-4">
          <Field
            label="Bot username"
            htmlFor="bot-username"
            hint={
              authType === 'offline' || edition === 'bedrock'
                ? '3–16 letters, numbers or underscores. This is the name in the player list.'
                : 'The Microsoft account email. You will sign in once when it first joins.'
            }
            error={touched.username ? errors.username : undefined}
          >
            <input
              id="bot-username"
              className={inputClass}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, username: true }))}
              placeholder="AFK_Kid"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              aria-invalid={Boolean(touched.username && errors.username)}
              required
            />
          </Field>

          <Field label="Sign-in method">
            {edition === 'java' ? (
              <Segmented
                label="Sign-in method"
                value={authType === 'microsoft' ? 'microsoft' : 'offline'}
                onChange={(next) => setAuthType(next)}
                options={[
                  { value: 'offline', label: 'Just a username' },
                  { value: 'microsoft', label: 'Microsoft account' }
                ]}
              />
            ) : (
              <Segmented
                label="Sign-in method"
                value={authType === 'xbox' ? 'xbox' : 'offline'}
                onChange={(next) => setAuthType(next)}
                options={[
                  { value: 'offline', label: 'Offline username' },
                  { value: 'xbox', label: 'Xbox Live' }
                ]}
              />
            )}
          </Field>

          <Field label="Bot name" htmlFor="bot-name" hint="Only you see this. Example: “Aternos keeper”." error={touched.name ? errors.name : undefined}>
            <input
              id="bot-name"
              className={inputClass}
              value={name}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, name: true }))}
              placeholder="Aternos keeper"
              autoComplete="off"
              maxLength={40}
              aria-invalid={Boolean(touched.name && errors.name)}
              required
            />
          </Field>
        </div>
      ) : null}

      {/* ── Step 3: hosting ────────────────────────────────────────── */}
      {showStep(2) ? (
        <div className="space-y-4">
          <Field
            label="Where should it run?"
            hint={
              runMode === 'cloud'
                ? caps.showBilling
                  ? 'Runs on our server, free for 6 hours a day, unlimited with Pro.'
                  : 'Runs on this server, inside your daily allowance.'
                : 'Free and unlimited. The bot stays in game while this device is on.'
            }
          >
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setRunMode('pc')}
                aria-pressed={runMode === 'pc'}
                className={`flex min-h-[56px] w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                  runMode === 'pc' ? 'border-brand bg-brand-soft' : 'border-line hover:border-line-strong'
                }`}
              >
                <span
                  className={`mt-1 h-4 w-4 shrink-0 rounded-full border-2 ${
                    runMode === 'pc' ? 'border-brand bg-brand' : 'border-line-strong'
                  }`}
                />
                <span>
                  <span className="block text-[13.5px] font-medium text-ink">Run on my PC</span>
                  <span className="block text-[12px] leading-snug text-muted">Free and unlimited. Stops when the computer sleeps.</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => setRunMode('cloud')}
                aria-pressed={runMode === 'cloud'}
                className={`flex min-h-[56px] w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition ${
                  runMode === 'cloud' ? 'border-brand bg-brand-soft' : 'border-line hover:border-line-strong'
                }`}
              >
                <span
                  className={`mt-1 h-4 w-4 shrink-0 rounded-full border-2 ${
                    runMode === 'cloud' ? 'border-brand bg-brand' : 'border-line-strong'
                  }`}
                />
                <span>
                  <span className="block text-[13.5px] font-medium text-ink">Keep online 24/7</span>
                  <span className="block text-[12px] leading-snug text-muted">Stays in game when your phone and PC are off.</span>
                </span>
              </button>
            </div>
          </Field>

          <div className="rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-[12.5px] leading-relaxed text-ink-soft">
            <p className="font-medium text-ink">Ready when you press {editing ? 'save' : 'add'}</p>
            <p className="mt-0.5 text-muted">
              {edition === 'java' ? 'Java' : 'Bedrock'} · {host || 'no address yet'} · plays as {username || 'no username yet'} ·{' '}
              {runMode === 'cloud' ? '24/7 cloud' : 'on this PC'}
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-stop/25 bg-stop-soft px-3 py-2.5 text-[13px] text-stop" role="alert">
          <X size={15} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {/* ── Advanced, collapsed ────────────────────────────────────── */}
      <div className="rounded-lg border border-line">
        <button
          type="button"
          onClick={() => setAdvancedOpen((open) => !open)}
          aria-expanded={advancedOpen}
          className="flex min-h-[48px] w-full items-center justify-between px-3 text-left text-[13px] font-medium text-ink-soft"
        >
          More options
          <span className="flex items-center gap-1 text-[12px] font-normal text-muted">
            auto-login, version, proxy
            <ChevronDown size={15} className={`transition-transform ${advancedOpen ? 'rotate-180' : ''}`} />
          </span>
        </button>

        {advancedOpen ? (
          <div className="space-y-4 border-t border-line px-3 py-4">
            <Field
              label="Auto-login password"
              htmlFor="bot-password"
              hint="For servers that ask for /login or /register. Stored encrypted and never shown again."
            >
              <input
                id="bot-password"
                type="password"
                className={inputClass}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={bot?.hasPassword ? 'Leave empty to keep the saved password' : 'Optional'}
                autoComplete="new-password"
              />
            </Field>

            <Field label="Join command" htmlFor="bot-join" hint="Sent 3 seconds after spawn, for example /server survival.">
              <input
                id="bot-join"
                className={inputClass}
                value={joinCommand}
                onChange={(event) => setJoinCommand(event.target.value)}
                placeholder="/server survival"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>

            {edition === 'java' ? (
              <Field label="Game version" htmlFor="bot-version" hint="Leave empty to detect it automatically.">
                <div className="flex gap-2">
                  <input
                    id="bot-version"
                    className={inputClass}
                    value={version}
                    onChange={(event) => setVersion(event.target.value)}
                    placeholder="Auto"
                    autoComplete="off"
                    spellCheck={false}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setShowVersionList((open) => !open)}
                    aria-expanded={showVersionList}
                  >
                    Pick
                  </Button>
                </div>
                {showVersionList ? (
                  <div className="mt-2 grid max-h-40 grid-cols-3 gap-1 overflow-y-auto rounded-lg border border-line p-1.5">
                    <button
                      type="button"
                      className="rounded px-2 py-1.5 text-left text-[12.5px] hover:bg-surface-2"
                      onClick={() => {
                        setVersion('');
                        setShowVersionList(false);
                      }}
                    >
                      Auto
                    </button>
                    {versions.map((value) => (
                      <button
                        key={value}
                        type="button"
                        className="rounded px-2 py-1.5 text-left font-mono text-[12px] hover:bg-surface-2"
                        onClick={() => {
                          setVersion(value);
                          setShowVersionList(false);
                        }}
                      >
                        {value}
                      </button>
                    ))}
                  </div>
                ) : null}
              </Field>
            ) : null}

            <Field label="Anti-AFK preset">
              <div className="space-y-1.5">
                {PRESETS.map((option) => (
                  <label
                    key={option.value}
                    className={`flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm ${
                      preset === option.value ? 'border-brand bg-brand-soft' : 'border-line'
                    }`}
                  >
                    <input
                      type="radio"
                      name="afk-preset"
                      className="mt-0.5"
                      checked={preset === option.value}
                      onChange={() => setPreset(option.value)}
                    />
                    <span>
                      <span className="block font-medium text-ink">{option.label}</span>
                      <span className="block text-[12px] text-muted">{option.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </Field>

            <Toggle
              checked={autoAuth}
              onChange={setAutoAuth}
              label="Auto-login when asked"
              description="Answers /login or /register prompts with the password above."
            />
            <Toggle
              checked={autoEat}
              onChange={setAutoEat}
              label="Eat when hungry"
              description="Java only. Eats food from the inventory before hunger drops too low."
            />
            <Toggle
              checked={autoReconnect}
              onChange={setAutoReconnect}
              label="Reconnect after a kick"
              description="Waits a little longer each try, up to one minute."
            />

            <Field
              label="SOCKS5 proxy"
              htmlFor="bot-proxy"
              hint={
                caps.showBilling
                  ? 'Pro feature. Route this bot through another IP address.'
                  : 'Route this bot through another IP address.'
              }
            >
              <input
                id="bot-proxy"
                className={inputClass}
                value={proxyUrl}
                onChange={(event) => setProxyUrl(event.target.value)}
                placeholder="socks5://host:1080"
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
        <div>
          {editing || step === 0 ? (
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setStep((current) => current - 1)} icon={<ArrowLeft size={15} />}>
              Back
            </Button>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!editing && step < STEPS.length - 1 ? (
            <Button type="button" variant="primary" onClick={goNext} icon={<ArrowRight size={15} />}>
              Next
            </Button>
          ) : (
            <Button type="submit" variant="primary" loading={submitting}>
              {editing ? 'Save changes' : 'Add bot'}
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
