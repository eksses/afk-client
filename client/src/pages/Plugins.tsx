import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Boxes, Download, Loader2, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { PageHeader } from '../components/AppShell';
import { Button, Card, Field, SectionTitle, inputClass } from '../components/ui';
import { InstallDialog } from '../components/plugins/InstallDialog';
import { PluginIcon } from '../components/plugins/PluginSettings';
import { api } from '../lib/api';
import { useToast } from '../state/ToastContext';
import type { InstalledPlugin, PluginRepository } from '../lib/plugins';

/**
 * The plugin library: what is installed, where it came from, and how to add
 * more. Installing is separate from switching a plugin on for a bot, which
 * happens on that bot's page.
 */
export function Plugins() {
  const toast = useToast();
  const [plugins, setPlugins] = useState<InstalledPlugin[] | null>(null);
  const [repos, setRepos] = useState<PluginRepository[]>([]);
  const [installOpen, setInstallOpen] = useState(false);
  const [repoUrl, setRepoUrl] = useState('');
  const [repoBusy, setRepoBusy] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const response = await api.listPlugins();
      setPlugins(response.plugins);
      setRepos(response.repositories);
      setError(null);
    } catch (cause) {
      setError((cause as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const official = useMemo(() => (plugins ?? []).filter((plugin) => plugin.sourceType === 'official'), [plugins]);
  const own = useMemo(() => (plugins ?? []).filter((plugin) => plugin.sourceType !== 'official'), [plugins]);

  const addRepo = async () => {
    if (!/^https:\/\//i.test(repoUrl.trim())) {
      toast.push('Use a link that starts with https://', 'error');
      return;
    }
    setRepoBusy(true);
    try {
      const result = await api.addPluginRepository(repoUrl.trim());
      setRepoUrl('');
      toast.push(`${result.repository.name} added, ${result.repository.pluginCount} plugin(s) listed.`, 'success');
      await load();
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setRepoBusy(false);
    }
  };

  const syncRepo = async (repo: PluginRepository) => {
    setBusyId(repo.id);
    try {
      const result = await api.syncPluginRepository(repo.id);
      toast.push(`${repo.name} refreshed, ${result.plugins} plugin(s).`, 'success');
      await load();
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const removeRepo = async (repo: PluginRepository) => {
    setBusyId(repo.id);
    try {
      await api.removePluginRepository(repo.id);
      toast.push(`${repo.name} removed. Installed plugins stay.`, 'success');
      await load();
    } catch (cause) {
      toast.push((cause as Error).message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const removePlugin = async (plugin: InstalledPlugin, force = false) => {
    setBusyId(plugin.id);
    try {
      await api.deletePlugin(plugin.id, force);
      toast.push(`${plugin.name} removed.`, 'success');
      await load();
    } catch (cause) {
      const message = (cause as Error).message;
      if (!force && /switched on for/.test(message)) {
        if (window.confirm(`${message}\n\nRemove it anyway and turn it off everywhere?`)) {
          await removePlugin(plugin, true);
          return;
        }
      } else {
        toast.push(message, 'error');
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Plugins"
        subtitle="Small add-ons for your bots: keep food up, answer chat, move around. Installed once, switched on per bot."
        action={
          <Button onClick={() => setInstallOpen(true)} icon={<Plus size={15} />}>
            Install from file
          </Button>
        }
      />

      {error ? (
        <Card className="mb-4 flex items-start gap-2 p-3 text-[12.5px] text-stop">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <span className="flex-1 leading-snug">{error}</span>
          <Button size="sm" variant="ghost" onClick={() => void load()}>
            Retry
          </Button>
        </Card>
      ) : null}

      {!plugins ? (
        <div className="flex items-center gap-2 py-10 text-[13px] text-muted">
          <Loader2 size={15} className="animate-spin" aria-hidden /> Loading the library
        </div>
      ) : (
        <div className="space-y-6">
          <section>
            <SectionTitle
              title="Included with the app"
              hint="Reviewed plugins that ship with the app and update along with it."
            />
            <div className="grid gap-3 md:grid-cols-2">
              {official.map((plugin) => (
                <PluginTile
                  key={plugin.id}
                  plugin={plugin}
                  busy={busyId === plugin.id}
                  onRemove={undefined}
                />
              ))}
            </div>
          </section>

          <section>
            <SectionTitle
              title="Your plugins"
              hint="Installed from a file, a link, or a community repository."
              action={
                <Button size="sm" variant="ghost" onClick={() => setInstallOpen(true)} icon={<Download size={14} />}>
                  Install
                </Button>
              }
            />
            {own.length === 0 ? (
              <Card className="p-4">
                <p className="text-[12.5px] leading-relaxed text-muted">
                  Nothing installed by you yet. Install a .zip from a plugin author, or add a repository below and
                  browse what it lists.
                </p>
              </Card>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {own.map((plugin) => (
                  <PluginTile
                    key={plugin.id}
                    plugin={plugin}
                    busy={busyId === plugin.id}
                    onRemove={() => void removePlugin(plugin)}
                  />
                ))}
              </div>
            )}
          </section>

          <section>
            <SectionTitle
              title="Repositories"
              hint="A repository is one https link to a registry.json. Nothing is downloaded until you install a plugin."
            />
            <div className="space-y-2">
              {repos.map((repo) => (
                <Card key={repo.id} className="flex flex-wrap items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                      {repo.name}
                      {repo.isBuiltIn ? (
                        <span className="inline-flex h-5 items-center rounded-full border border-brand/25 bg-brand-soft px-1.5 text-[10.5px] font-medium text-brand">
                          Built in
                        </span>
                      ) : null}
                    </p>
                    <p className="truncate text-[11.5px] text-muted">
                      {repo.pluginCount} plugin(s)
                      {repo.lastSyncedAt ? ` · checked ${new Date(repo.lastSyncedAt).toLocaleDateString()}` : ''}
                      {repo.lastError ? ` · ${repo.lastError}` : ''}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void syncRepo(repo)}
                    loading={busyId === repo.id}
                    icon={<RefreshCw size={13} />}
                  >
                    Refresh
                  </Button>
                  {repo.isBuiltIn ? null : (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void removeRepo(repo)}
                      disabled={busyId === repo.id}
                      icon={<Trash2 size={13} />}
                      aria-label={`Remove ${repo.name}`}
                    >
                      Remove
                    </Button>
                  )}
                </Card>
              ))}
            </div>

            <Card className="mt-3 p-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <Field label="Add a repository" hint="For example https://example.com/plugins/registry.json" htmlFor="repo-url">
                    <input
                      id="repo-url"
                      className={inputClass}
                      value={repoUrl}
                      onChange={(event) => setRepoUrl(event.target.value)}
                      placeholder="https://…/registry.json"
                      inputMode="url"
                    />
                  </Field>
                </div>
                <Button onClick={() => void addRepo()} loading={repoBusy} className="sm:w-auto">
                  Add
                </Button>
              </div>
            </Card>

            <p className="mt-2 flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted">
              <ShieldCheck size={13} className="mt-0.5 shrink-0" />
              Community plugins are not reviewed by us. Read the permissions on the install screen before you confirm.
            </p>
          </section>
        </div>
      )}

      <InstallDialog open={installOpen} onClose={() => setInstallOpen(false)} onInstalled={() => void load()} />
    </>
  );
}

function PluginTile({
  plugin,
  busy,
  onRemove
}: {
  plugin: InstalledPlugin;
  busy: boolean;
  onRemove?: () => void;
}) {
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-2 text-ink-soft">
            <PluginIcon name={plugin.icon} size={16} />
          </span>
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-semibold text-ink">
              {plugin.name}
              <span className="text-[11px] font-normal text-muted">v{plugin.version}</span>
              {plugin.verified ? (
                <span className="inline-flex h-5 items-center gap-0.5 rounded-full border border-live/25 bg-live-soft px-1.5 text-[10.5px] font-medium text-live">
                  <ShieldCheck size={10} /> Reviewed
                </span>
              ) : null}
            </p>
            <p className="text-[11.5px] text-muted">by {plugin.author}</p>
          </div>
        </div>
      </div>

      <p className="mt-2 flex-1 text-[12.5px] leading-relaxed text-ink-soft">{plugin.description}</p>

      <div className="mt-2 flex flex-wrap gap-1">
        {plugin.permissions.map((permission) => (
          <span
            key={permission.key}
            title={permission.detail}
            className="inline-flex h-5 items-center rounded-full border border-line bg-surface-2 px-1.5 text-[10.5px] text-muted"
          >
            {permission.label}
          </span>
        ))}
        {plugin.permissions.length === 0 ? (
          <span className="text-[11px] text-muted">No access requested</span>
        ) : null}
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-2.5">
        <span className="text-[11.5px] text-muted">
          {plugin.bindings === 0
            ? 'Not on any bot yet'
            : `On ${plugin.bindings} bot${plugin.bindings === 1 ? '' : 's'}`}
        </span>
        {onRemove ? (
          <Button size="sm" variant="ghost" onClick={onRemove} loading={busy} icon={<Trash2 size={13} />}>
            Remove
          </Button>
        ) : (
          <span className="inline-flex items-center gap-1 text-[11px] text-muted">
            <Boxes size={12} /> Included
          </span>
        )}
      </div>
    </Card>
  );
}
