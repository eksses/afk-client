/**
 * Talks to an AFK Studio server — the one published in this repository, or a
 * server the user runs themselves.
 *
 * This is the "Cloud" half of the app: the phone becomes a remote control for
 * bots that live on a machine that is already online. Deliberately thin: one
 * token, a handful of calls, and every failure turned into a sentence someone
 * can act on instead of an HTTP status.
 *
 * The local engine never depends on this file. If the server is unreachable,
 * bots on the phone keep running exactly as before.
 */

const TIMEOUT = 10_000;

/** Presets differ slightly between the phone build and the server build. */
const PRESET_FOR_SERVER = {
  gentle: 'look_jump',
  look_jump: 'look_jump',
  sneak_walk: 'sneak_walk',
  auto_swing: 'auto_swing',
  still: 'still'
};

export class CloudError extends Error {
  constructor(message, { status = 0 } = {}) {
    super(message);
    this.status = status;
  }
}

/** Plain-English explanations for the things that actually go wrong. */
function explain(error, url) {
  // Node's fetch often wraps DNS/TLS/socket details in `cause`, particularly
  // on Android. Keep those details when turning a failed server check into a
  // sentence the person can act on.
  const message = [error?.message, error?.cause?.message, error?.cause?.code]
    .filter(Boolean)
    .join(' ')
    .toString();
  if (error?.name === 'AbortError' || error?.cause?.name === 'TimeoutError') {
    return `The server at ${url} took too long to answer.`;
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(message)) return `The address ${url} could not be found. Check the spelling.`;
  if (/ECONNREFUSED/.test(message)) return `Nothing is listening at ${url}. Is the server running?`;
  if (/certificate|self.signed|SSL/i.test(message)) {
    return `The server at ${url} has a certificate the phone does not trust.`;
  }
  return `The server at ${url} did not answer.`;
}

export function normalizeUrl(input) {
  let value = String(input ?? '').trim();
  if (!value) return null;
  // A pasted scheme that is not http(s) is a mistake, not a host name.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^https?:\/\//i.test(value)) return null;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  value = value.replace(/\/+$/, '');
  // `/api` is easy to paste in from a browser tab; the client adds it itself.
  value = value.replace(/\/api$/i, '');
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export class CloudClient {
  /** @param {{url:string, token?:string|null}} options */
  constructor({ url, token = null }) {
    this.url = normalizeUrl(url);
    this.token = token ?? null;
  }

  headers() {
    const headers = { accept: 'application/json' };
    if (this.token) headers.authorization = `Bearer ${this.token}`;
    return headers;
  }

  async request(path, { method = 'GET', body, timeout = TIMEOUT } = {}) {
    if (!this.url) throw new CloudError('Enter the address of your AFK Studio server.');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    let response;
    try {
      response = await fetch(`${this.url}/api${path}`, {
        method,
        signal: controller.signal,
        headers: { ...this.headers(), ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch (error) {
      throw new CloudError(explain(error, this.url));
    } finally {
      clearTimeout(timer);
    }

    let payload = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      // The server writes these sentences for people ("That email and password
      // do not match.", "New accounts are closed on this server."). Replacing
      // them with a generic line about a status code throws away the only
      // useful thing on the wire, so its wording wins whenever there is one.
      const said = typeof payload?.error === 'string' ? payload.error.trim() : '';
      if (said) throw new CloudError(said, { status: response.status });
      if (response.status === 401) throw new CloudError('That sign-in was refused. Check the email and password.', { status: 401 });
      if (response.status === 404) throw new CloudError('That bot is not on this server any more.', { status: 404 });
      throw new CloudError('The server refused that request.', { status: response.status });
    }
    return payload;
  }

  /**
   * What this server allows, before anyone types anything.
   *
   * Returns null rather than throwing: a self-hosted server that predates this
   * endpoint, or one behind a proxy that strips it, must still be signable-in.
   * The screen treats null as "assume open", which is the answer that cannot
   * leave somebody locked out of an account they already have.
   */
  async serverInfo() {
    try {
      return await this.request('/auth/server-info', { timeout: 6_000 });
    } catch {
      return null;
    }
  }

  /**
   * Verify a user-entered self-hosted address before saving it.
   *
   * New servers identify themselves with the public `server-info` route. Older
   * AFK Studio servers may predate that route, so a JSON 401 from `/auth/me`
   * also counts as a valid API: it proves the route exists without submitting
   * credentials or changing server state.
   */
  async verifyServer() {
    if (!this.url) {
      throw new CloudError('Enter a valid HTTP or HTTPS address, like https://afk.example.com.');
    }

    const get = async (path) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6_000);
      let response;
      let payload = null;
      try {
        response = await fetch(`${this.url}/api${path}`, {
          method: 'GET',
          signal: controller.signal,
          headers: this.headers()
        });
        try {
          payload = await response.json();
        } catch (error) {
          if (controller.signal.aborted) throw error;
          // A web page or proxy error is not evidence of an AFK Studio API.
        }
      } catch (error) {
        throw new CloudError(explain(error, this.url));
      } finally {
        clearTimeout(timer);
      }
      return { response, payload };
    };

    const current = await get('/auth/server-info');
    if (current.response.ok) {
      if (
        typeof current.payload?.appName === 'string' &&
        typeof current.payload?.allowSignups === 'boolean'
      ) {
        return { info: current.payload, legacy: false };
      }
      throw new CloudError(`The server at ${this.url} responded, but did not identify itself as AFK Studio.`);
    }

    if (current.response.status === 404) {
      const legacy = await get('/auth/me');
      if (legacy.response.status === 401 && typeof legacy.payload?.error === 'string') {
        return { info: null, legacy: true };
      }
      if (legacy.response.status !== 404 && typeof legacy.payload?.error === 'string') {
        throw new CloudError(legacy.payload.error);
      }
      throw new CloudError(`The address ${this.url} responded, but it is not an AFK Studio server.`);
    }

    if (typeof current.payload?.error === 'string' && current.payload.error.trim()) {
      throw new CloudError(current.payload.error.trim());
    }
    throw new CloudError(
      `Could not verify the AFK Studio server at ${this.url} (HTTP ${current.response.status}).`
    );
  }

  async signIn(email, password) {
    const payload = await this.request('/auth/login', {
      method: 'POST',
      body: { email: String(email ?? '').trim(), password: String(password ?? '') }
    });
    if (!payload?.token) throw new CloudError('The server did not send a sign-in token.');
    this.token = payload.token;
    return { token: payload.token, user: payload.user ?? null };
  }

  /**
   * Create an account on this server.
   *
   * Only meaningful on a server that allows signups; one that does not answers
   * with a sentence explaining that, which is what the caller shows.
   */
  async signUp({ email, password, displayName }) {
    const payload = await this.request('/auth/signup', {
      method: 'POST',
      body: {
        email: String(email ?? '').trim().toLowerCase(),
        password: String(password ?? ''),
        displayName: String(displayName ?? '').trim()
      }
    });
    if (payload?.token) this.token = payload.token;
    return { token: payload?.token ?? null, user: payload?.user ?? null };
  }

  /**
   * The signed-in account, with what it is allowed this month.
   *
   * Returns the whole payload rather than just the user: the plan is decided by
   * the server, and the allowance comes with it. A phone that worked the numbers
   * out for itself would disagree with the server the first time an operator
   * changed the free tier.
   */
  async me() {
    const payload = await this.request('/auth/me');
    if (!payload) return null;
    return {
      user: payload.user ?? null,
      quota: payload.quota ?? null,
      selling: Boolean(payload.selling ?? payload.paidTier)
    };
  }

  /**
   * Turn a key into a paid plan.
   *
   * Money never moves through this app: the operator takes it however they take
   * it and hands over a key. This is only the step where the server writes the
   * result down. A key works once, so a refusal here is not an invitation to
   * retry — the server's sentence says which of the four things went wrong
   * (not issued here, cancelled, already used, or a typo) and is shown as-is.
   */
  async redeem(key) {
    const clean = String(key ?? '').trim().toUpperCase();
    if (!clean) throw new CloudError('Type the key you were given.');
    const payload = await this.request('/billing/license/activate', {
      method: 'POST',
      body: { key: clean }
    });
    return { user: payload?.user ?? null };
  }

  async listBots() {
    const payload = await this.request('/bots');
    return {
      bots: (Array.isArray(payload?.bots) ? payload.bots : []).map(toAppBot),
      quota: payload?.quota ?? null
    };
  }

  async createBot(input) {
    const payload = await this.request('/bots', { method: 'POST', body: toServerBot(input) });
    return toAppBot(payload?.bot ?? {});
  }

  async startBot(id) {
    await this.request(`/bots/${encodeURIComponent(id)}/start`, { method: 'POST' });
  }

  async stopBot(id) {
    await this.request(`/bots/${encodeURIComponent(id)}/stop`, { method: 'POST' });
  }

  async removeBot(id) {
    await this.request(`/bots/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }

  async sendChat(id, text) {
    await this.request(`/bots/${encodeURIComponent(id)}/chat`, { method: 'POST', body: { text } });
  }
}

/** Phone bot input → the JSON the server expects. */
export function toServerBot(input = {}) {
  const address = String(input.address ?? '');
  const host = input.host ?? address.split(':')[0];
  const fromAddress = Number(address.split(':')[1]);
  const port = input.port ?? (Number.isFinite(fromAddress) ? fromAddress : null);
  return {
    name: String(input.name || input.username || 'Bot').slice(0, 40),
    edition: input.edition === 'bedrock' ? 'bedrock' : 'java',
    host,
    port,
    username: String(input.username ?? ''),
    runMode: 'cloud',
    version: input.version || null,
    password: input.password || null,
    joinCommand: input.joinCommand || null,
    afkPreset: PRESET_FOR_SERVER[input.preset] ?? 'look_jump',
    autoEat: input.autoEat !== false,
    autoAuth: input.autoAuth !== false,
    autoReconnect: true
  };
}

/** The server's bot record → the shape the app renders, same as local bots. */
export function toAppBot(bot = {}) {
  const live = bot.live ?? {};
  return {
    id: String(bot.id),
    name: bot.name ?? bot.username ?? 'Bot',
    username: bot.username ?? '',
    host: bot.host ?? '',
    port: bot.port ?? 25565,
    address: bot.port && bot.port !== 25565 ? `${bot.host}:${bot.port}` : bot.host ?? '',
    edition: bot.edition === 'bedrock' ? 'bedrock' : 'java',
    preset: bot.afkPreset ?? 'look_jump',
    status: live.status ?? (bot.running ? 'online' : 'offline'),
    detail: live.detail ?? null,
    where: 'cloud'
  };
}
