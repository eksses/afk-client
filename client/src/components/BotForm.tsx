import { useEffect, useState } from 'react';
import { ChevronDown, Check, Server, Smartphone, Wifi, X } from 'lucide-react';
import { api, type BotInput } from '../lib/api';
import type { AfkPreset, Bot } from '../lib/types';
import { Button, Field, Segmented, Toggle, inputClass } from './ui';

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

type PingState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'ok'; detail: string }
  | { state: 'offline'; detail: string };

export function BotForm({ bot, initial, submitting, error, onSubmit, onCancel }: Props) {
  const [name, setName] = useState(bot?.name ?? initial?.name ?? '');
  const [edition, setEdition] = useState<'java' | 'bedrock'>(bot?.edition ?? initial?.edition ?? 'java');
  const [host, setHost] = useState(bot?.host ?? initial?.host ?? '');
  const [username, setUsername] = useState(bot?.username ?? initial?.username ?? '');
  const [runMode, setRunMode] = useState<'pc' | 'cloud'>(bot?.runMode ?? initial?.runMode ?? 'pc');
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(bot));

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

  const [ping, setPing] = useState<PingState>({ state: 'idle' });

  useEffect(() => {
    api
      .versions()
      .then(({ versions: list }) => setVersions(list))
      .catch(() => setVersions([]));
  }, []);

  const port = edition === 'bedrock' ? 19132 : 25565;

  const checkServer = async () => {
    if (!host.trim()) return;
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

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Bot name" htmlFor="bot-name" hint="Anything you will recognise, like “Aternos keeper”.">
        <input
          id="bot-name"
          className={inputClass}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Aternos keeper"
          autoComplete="off"
          required
          maxLength={40}
        />
      </Field>

      <Field label="Edition" hint="Java is for PCs. Bedrock covers phones, consoles and Geyser servers.">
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
        hint={`Port ${port} is used automatically. Add :port only if your server is different.`}
        error={ping.state === 'offline' ? ping.detail : undefined}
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
            placeholder={edition === 'bedrock' ? 'play.example.net or 192.168.1.20' : 'play.example.net'}
            autoComplete="off"
            spellCheck={false}
            inputMode="url"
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

      <Field
        label="Bot username"
        htmlFor="bot-username"
        hint={
          authType === 'offline'
            ? '3–16 letters, numbers or underscores. This name appears in the player list.'
            : 'Use the Xbox or Microsoft account email and sign in on this device when asked.'
        }
      >
        <input
          id="bot-username"
          className={inputClass}
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          placeholder="AFK_Kid"
          autoComplete="off"
          spellCheck={false}
          maxLength={40}
          required
        />
      </Field>

      {edition === 'java' ? (
        <Field label="Sign-in method">
          <Segmented
            label="Sign-in method"
            value={authType === 'microsoft' ? 'microsoft' : 'offline'}
            onChange={(next) => setAuthType(next)}
            options={[
              { value: 'offline', label: 'Just a username' },
              { value: 'microsoft', label: 'Microsoft account' }
            ]}
          />
        </Field>
      ) : (
        <Field label="Sign-in method">
          <Segmented
            label="Sign-in method"
            value={authType === 'xbox' ? 'xbox' : 'offline'}
            onChange={(next) => setAuthType(next)}
            options={[
              { value: 'offline', label: 'Offline username' },
              { value: 'xbox', label: 'Xbox Live' }
            ]}
          />
        </Field>
      )}

      <Field label="Run mode" hint={runMode === 'cloud' ? 'Free plan includes 6 hours a day in the cloud.' : 'Free and unlimited, works while this computer is on.'}>
        <Segmented
          label="Run mode"
          value={runMode}
          onChange={(next) => setRunMode(next)}
          options={[
            { value: 'pc', label: 'Run on my PC' },
            { value: 'cloud', label: 'Keep online 24/7' }
          ]}
        />
      </Field>

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-stop/25 bg-stop-soft px-3 py-2.5 text-[13px] text-stop">
          <X size={15} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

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

            <Field label="SOCKS5 proxy" htmlFor="bot-proxy" hint="Pro feature. Route this bot through another IP address.">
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

      <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel} className="sm:w-auto">
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={submitting}>
          {bot ? 'Save changes' : 'Add bot'}
        </Button>
      </div>
    </form>
  );
}
