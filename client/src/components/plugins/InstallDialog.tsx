import { useRef, useState } from 'react';
import { AlertTriangle, FileArchive, Link2, Loader2, ShieldCheck, X } from 'lucide-react';
import { Button, Field, inputClass } from '../ui';
import { api } from '../../lib/api';
import { useToast } from '../../state/ToastContext';
import type { PluginReview } from '../../lib/plugins';

/**
 * Install flow: choose a source, then review exactly what the plugin asks for
 * before anything is saved. The review step is the point of the whole thing, so
 * it is a separate screen rather than a note at the bottom of a form.
 */
export function InstallDialog({
  open,
  onClose,
  onInstalled
}: {
  open: boolean;
  onClose(): void;
  onInstalled(): void;
}) {
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<'file' | 'url'>('file');
  const [url, setUrl] = useState('');
  const [checksum, setChecksum] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [archive, setArchive] = useState<string | null>(null);
  const [review, setReview] = useState<PluginReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const reset = () => {
    setReview(null);
    setArchive(null);
    setFileName(null);
    setUrl('');
    setChecksum('');
    setError(null);
    setBusy(false);
    if (fileRef.current) fileRef.current.value = '';
  };

  const close = () => {
    reset();
    onClose();
  };

  const tooBig = (size: number) => {
    if (size > 2 * 1024 * 1024) {
      setError('That file is larger than 2 MB. Plugins are small by design.');
      return true;
    }
    return false;
  };

  const pickFile = async (file: File) => {
    setError(null);
    setReview(null);
    if (tooBig(file.size)) return;
    if (!/\.zip$/i.test(file.name)) {
      setError('Choose a .zip file. It should contain manifest.json and your plugin code.');
      return;
    }
    setBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      // btoa needs a binary string; chunk it so large zips do not blow the stack.
      const bytes = new Uint8Array(buffer);
      let binary = '';
      const chunk = 0x8000;
      for (let index = 0; index < bytes.length; index += chunk) {
        binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
      }
      const encoded = btoa(binary);
      setArchive(encoded);
      setFileName(file.name);
      const result = await api.installPluginFile(encoded, false);
      setReview(result.review);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const checkUrl = async () => {
    setError(null);
    setReview(null);
    if (!/^https:\/\//i.test(url.trim())) {
      setError('Use a link that starts with https://');
      return;
    }
    setBusy(true);
    try {
      const result = await api.installPluginUrl(url.trim(), checksum.trim() || undefined, false);
      setReview(result.review);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      if (mode === 'file' && archive) {
        const result = await api.installPluginFile(archive, true);
        toast.push(`${result.plugin?.name ?? 'Plugin'} installed.`, 'success');
        onInstalled();
        close();
        return;
      }
      if (mode === 'url' && url.trim()) {
        const result = await api.installPluginUrl(url.trim(), checksum.trim() || undefined, true);
        toast.push(`${result.plugin?.name ?? 'Plugin'} installed.`, 'success');
        onInstalled();
        close();
      }
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/35 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="install-title">
      <div className="max-h-[90dvh] w-full max-w-lg overflow-y-auto rounded-t-xl border border-line bg-surface p-4 shadow-xl sm:rounded-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="install-title" className="text-[15px] font-semibold text-ink">
              {review ? 'Review this plugin' : 'Install a plugin'}
            </h2>
            <p className="mt-0.5 text-[12.5px] text-muted">
              {review ? 'Nothing has been saved yet. Check what it can do.' : 'Plugins are small packages with a manifest and some code.'}
            </p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-surface-2 hover:text-ink">
            <X size={16} />
          </button>
        </div>

        {error ? (
          <p className="mt-3 flex items-start gap-2 rounded-lg border border-stop/25 bg-stop-soft px-3 py-2 text-[12.5px] leading-snug text-stop">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            {error}
          </p>
        ) : null}

        {!review ? (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('file')}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3 text-[13px] font-medium ${
                  mode === 'file' ? 'border-brand bg-brand-soft text-brand' : 'border-line text-ink-soft hover:border-line-strong'
                }`}
              >
                <FileArchive size={15} /> Zip file
              </button>
              <button
                type="button"
                onClick={() => setMode('url')}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border px-3 text-[13px] font-medium ${
                  mode === 'url' ? 'border-brand bg-brand-soft text-brand' : 'border-line text-ink-soft hover:border-line-strong'
                }`}
              >
                <Link2 size={15} /> From a link
              </button>
            </div>

            {mode === 'file' ? (
              <div className="mt-3">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void pickFile(file);
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  disabled={busy}
                  className="flex w-full flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-line-strong bg-surface-2 px-4 py-6 text-center hover:border-brand"
                >
                  {busy ? (
                    <Loader2 size={18} className="animate-spin text-muted" aria-hidden />
                  ) : (
                    <FileArchive size={18} className="text-muted" aria-hidden />
                  )}
                  <span className="text-[13px] font-medium text-ink">{fileName ?? 'Choose a .zip file'}</span>
                  <span className="text-[11.5px] text-muted">Up to 2 MB</span>
                </button>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <Field label="Manifest or .zip link" hint="Must be https. We download it once and check it before saving." htmlFor="plugin-url">
                  <input
                    id="plugin-url"
                    className={inputClass}
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    placeholder="https://example.com/my-plugin/manifest.json"
                    inputMode="url"
                  />
                </Field>
                <Field label="Checksum (optional)" hint="From the plugin page, so you know you got the right file." htmlFor="plugin-checksum">
                  <input
                    id="plugin-checksum"
                    className={inputClass}
                    value={checksum}
                    onChange={(event) => setChecksum(event.target.value)}
                    placeholder="sha256:…"
                  />
                </Field>
                <Button onClick={() => void checkUrl()} loading={busy} className="w-full">
                  Check it
                </Button>
              </div>
            )}
          </>
        ) : (
          <div className="mt-3 space-y-3">
            <div className="rounded-lg border border-line bg-surface-2 p-3">
              <p className="text-[13px] font-semibold text-ink">{review.manifest.name}</p>
              <p className="mt-0.5 text-[12px] text-muted">
                v{review.manifest.version} · {review.manifest.author} · {Math.max(1, Math.round(review.size / 1024))} KB
              </p>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-soft">{review.manifest.description}</p>
            </div>

            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
                <ShieldCheck size={14} /> What it can do
              </p>
              {review.permissions.length === 0 ? (
                <p className="text-[12.5px] text-muted">Nothing. This plugin does not ask for any access.</p>
              ) : (
                <ul className="space-y-1.5">
                  {review.permissions.map((permission) => (
                    <li key={permission.key} className="rounded-lg border border-line px-3 py-2">
                      <p className="text-[12.5px] font-medium text-ink">{permission.label}</p>
                      <p className="text-[11.5px] leading-snug text-muted">{permission.detail}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {review.warnings.length ? (
              <div className="rounded-lg border border-wait/25 bg-wait-soft px-3 py-2">
                {review.warnings.map((warning) => (
                  <p key={warning} className="text-[12px] leading-snug text-wait">
                    {warning}
                  </p>
                ))}
              </div>
            ) : null}

            <p className="text-[11.5px] leading-relaxed text-muted">
              Installed plugins are not switched on anywhere yet. Add one to a bot when you want it to run. You can
              remove it at any time.
            </p>

            <div className="flex items-center gap-2">
              <Button onClick={() => void confirm()} loading={busy} className="flex-1">
                Install
              </Button>
              <Button variant="ghost" onClick={() => setReview(null)} disabled={busy}>
                Back
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
