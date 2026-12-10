import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config.js';
import { encryptSecret, decryptSecret } from '../lib/secrets.js';
import type { Database } from '../db/index.js';

/**
 * Outbound email.
 *
 * Settings live in `app_settings` and are edited in the admin panel, so a
 * self-hosted install can send signup/notification mail without touching the
 * environment. The password is encrypted at rest with the same key as bot
 * passwords, and it is never returned to the browser.
 *
 * When SMTP is not configured, `send()` reports that plainly instead of
 * throwing. Nothing in the product depends on mail arriving.
 */

export interface SmtpSettings {
  enabled: boolean;
  host: string;
  port: number;
  secure: boolean;
  username: string;
  passwordEnc: string | null;
  fromName: string;
  fromEmail: string;
  replyTo: string;
  /** Optional STARTTLS toggle for servers on port 587 that require it. */
  requireTls: boolean;
}

export const SMTP_DEFAULTS: SmtpSettings = {
  enabled: false,
  host: '',
  port: 587,
  secure: false,
  username: '',
  passwordEnc: null,
  fromName: config.appName,
  fromEmail: '',
  replyTo: '',
  requireTls: false
};

const KEYS = {
  enabled: 'smtp.enabled',
  host: 'smtp.host',
  port: 'smtp.port',
  secure: 'smtp.secure',
  username: 'smtp.username',
  password: 'smtp.password',
  fromName: 'smtp.fromName',
  fromEmail: 'smtp.fromEmail',
  replyTo: 'smtp.replyTo',
  requireTls: 'smtp.requireTls'
} as const;

const truthy = (value: string | null | undefined) => value === '1' || value === 'true';

/** Reads the current SMTP configuration (decrypted) for use by the mailer. */
export async function readSmtp(db: Database): Promise<SmtpSettings> {
  const store = db.store.admin;
  const values = store ? await store.settings.all() : {};
  return {
    enabled: truthy(values[KEYS.enabled]),
    host: values[KEYS.host] ?? '',
    port: Number(values[KEYS.port] ?? SMTP_DEFAULTS.port),
    secure: truthy(values[KEYS.secure]),
    username: values[KEYS.username] ?? '',
    passwordEnc: values[KEYS.password] ?? null,
    fromName: values[KEYS.fromName] || SMTP_DEFAULTS.fromName,
    fromEmail: values[KEYS.fromEmail] ?? '',
    replyTo: values[KEYS.replyTo] ?? '',
    requireTls: truthy(values[KEYS.requireTls])
  };
}

/** Public view for the admin form: everything except the password value. */
export function publicSmtp(settings: SmtpSettings): Omit<SmtpSettings, 'passwordEnc'> & { hasPassword: boolean } {
  const { passwordEnc, ...rest } = settings;
  return { ...rest, hasPassword: Boolean(passwordEnc) };
}

export async function saveSmtp(
  db: Database,
  input: Partial<SmtpSettings> & { password?: string | null; clearPassword?: boolean }
): Promise<SmtpSettings> {
  const store = db.store.admin;
  if (!store) throw new Error('Admin settings are not available on this installation.');

  const current = await readSmtp(db);
  const write = (key: string, value: string) => store.settings.set(key, value);

  if (input.enabled !== undefined) await write(KEYS.enabled, input.enabled ? '1' : '0');
  if (input.host !== undefined) await write(KEYS.host, input.host.trim());
  if (input.port !== undefined) await write(KEYS.port, String(input.port));
  if (input.secure !== undefined) await write(KEYS.secure, input.secure ? '1' : '0');
  if (input.username !== undefined) await write(KEYS.username, input.username.trim());
  if (input.fromName !== undefined) await write(KEYS.fromName, input.fromName.trim());
  if (input.fromEmail !== undefined) await write(KEYS.fromEmail, input.fromEmail.trim());
  if (input.replyTo !== undefined) await write(KEYS.replyTo, input.replyTo.trim());
  if (input.requireTls !== undefined) await write(KEYS.requireTls, input.requireTls ? '1' : '0');

  if (input.clearPassword) await write(KEYS.password, '');
  else if (typeof input.password === 'string' && input.password.length > 0) {
    await write(KEYS.password, encryptSecret(input.password));
  }

  return readSmtp(db);
}

function transportFor(settings: SmtpSettings): Transporter | null {
  if (!settings.enabled || !settings.host) return null;
  const password = decryptSecret(settings.passwordEnc);
  return nodemailer.createTransport({
    host: settings.host,
    port: settings.port,
    secure: settings.secure,
    requireTLS: settings.requireTls,
    auth: settings.username ? { user: settings.username, pass: password ?? '' } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 8_000,
    socketTimeout: 15_000
  });
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type MailResult = { ok: true; messageId: string } | { ok: false; error: string };

/** Turns nodemailer's raw errors into a sentence an admin can act on. */
function friendlySmtpError(error: unknown): string {
  const raw = String((error as Error)?.message ?? '');
  const code = String((error as { code?: string })?.code ?? '');
  if (/EAUTH|Invalid login|535|authentication/i.test(raw + code)) {
    return 'The mail server rejected those credentials. Check the username and password.';
  }
  if (/ECONNREFUSED|ETIMEDOUT|ESOCKET|ENOTFOUND|EAI_AGAIN/i.test(raw + code)) {
    return 'Could not reach the mail server. Check the host, port and whether this machine can make outbound connections.';
  }
  if (/certificate|self.signed|CERT/i.test(raw + code)) {
    return 'The mail server certificate could not be verified. Use port 587 with TLS, or fix the certificate.';
  }
  if (/No recipients|550|Mailbox/i.test(raw + code)) {
    return 'The mail server would not accept that address.';
  }
  return 'Sending failed. Try again, and check the mail server settings.';
}

export async function sendMail(db: Database, message: MailMessage): Promise<MailResult> {
  const settings = await readSmtp(db);
  const transporter = transportFor(settings);
  if (!transporter) return { ok: false, error: 'Email is not set up yet.' };
  if (!settings.fromEmail) return { ok: false, error: 'Add a "from" address in the email settings first.' };

  try {
    const info = await transporter.sendMail({
      from: settings.fromName ? `"${settings.fromName}" <${settings.fromEmail}>` : settings.fromEmail,
      replyTo: settings.replyTo || undefined,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html
    });
    return { ok: true, messageId: String(info.messageId ?? '') };
  } catch (error) {
    return { ok: false, error: friendlySmtpError(error) };
  }
}

/** Checks the connection and login without sending anything. */
export async function verifySmtp(db: Database): Promise<MailResult> {
  const settings = await readSmtp(db);
  const transporter = transportFor(settings);
  if (!transporter) return { ok: false, error: 'Turn email on and fill in the server first.' };
  try {
    await transporter.verify();
    return { ok: true, messageId: '' };
  } catch (error) {
    return { ok: false, error: friendlySmtpError(error) };
  }
}

/** A plain, readable test email. No marketing copy, no images. */
export function testEmail(appName: string, host: string): { subject: string; text: string } {
  const text = [
    `This is a test message from ${appName}.`,
    '',
    `If you are reading it, the mail server settings work.`,
    `Sent from ${host} at ${new Date().toISOString()}.`,
    '',
    'You can send a test from the admin panel at any time.'
  ].join('\n');
  return {
    subject: `${appName}: test email`,
    text
  };
}
