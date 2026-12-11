/**
 * End-to-end checks for the admin panel, against a running API.
 *
 *   npm --workspace server run admin:smoke
 *
 * Starts from a database whose only account is the first-boot administrator.
 * Signs in as `admin` / `admin` (override with ADMIN_USERNAME / ADMIN_PASSWORD),
 * exercises every admin section, and puts back anything it changed. Exits
 * non-zero on the first category of failure, so it works in CI.
 *
 * This deliberately talks HTTP rather than importing the router: the point is
 * to prove the routes, the guard rails and the public payload behave together.
 */
const BASE = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '') + '/api';
const USERNAME = process.env.ADMIN_USERNAME ?? 'admin';
const PASSWORD = process.env.ADMIN_PASSWORD ?? 'admin';

let passed = 0;
let failed = 0;

function check(name: string, condition: boolean, extra = '') {
  if (condition) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${name}${extra ? `\n       ${extra}` : ''}`);
  }
}

async function call(path: string, init: RequestInit = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) }
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    /* keep the raw text */
  }
  return { status: response.status, body: body as any };
}

async function main() {
  console.log(`\nAdmin smoke against ${BASE}\n`);

  // Public payload: what the browser is allowed to know.
  let r = await call('/site');
  check('GET /site answers', r.status === 200);
  check('GET /site has the product name', typeof r.body?.appName === 'string');
  check('GET /site reveals no mail credentials', !JSON.stringify(r.body).includes('smtp'));

  // First boot credentials.
  r = await call('/auth/login', { method: 'POST', body: JSON.stringify({ email: USERNAME, password: PASSWORD }) });
  check('first-boot admin can sign in with the username', r.status === 200, `status ${r.status}`);
  const admin: Record<string, string> = { authorization: `Bearer ${r.body?.token}` };
  if (r.status !== 200) return finish();

  r = await call('/admin/me', { headers: admin });
  check('GET /admin/me reports the bootstrap account', r.body?.username === USERNAME);

  // Every read endpoint in the panel.
  for (const [path, label] of [
    ['/admin/overview', 'overview'],
    ['/admin/users', 'accounts'],
    ['/admin/email', 'email'],
    ['/admin/ads', 'sponsors'],
    ['/admin/settings', 'settings'],
    ['/admin/audit', 'activity'],
    ['/admin/diagnostics', 'diagnostics']
  ] as const) {
    const response = await call(path, { headers: admin });
    check(`GET ${path} (${label})`, response.status === 200, `status ${response.status}`);
  }

  r = await call('/admin/email', { headers: admin });
  check('saved mail password is never returned', r.body?.settings && !('password' in r.body.settings));

  // Settings are public where they should be.
  r = await call('/admin/settings', { headers: admin });
  const settings = r.body?.settings;
  if (settings) {
    r = await call('/admin/settings', {
      method: 'PUT',
      headers: admin,
      body: JSON.stringify({ ...settings, loginNote: 'smoke test note' })
    });
    check('PUT /admin/settings saves', r.status === 200, `status ${r.status}`);
    const site = await call('/site');
    check('public /site picks the new note up', site.body?.loginNote === 'smoke test note');
    await call('/admin/settings', { method: 'PUT', headers: admin, body: JSON.stringify(settings) });

    const closed = await call('/admin/settings', {
      method: 'PUT',
      headers: admin,
      body: JSON.stringify({ ...settings, allowSignups: false })
    });
    check('signups can be closed', closed.status === 200);
    const signup = await call('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'smoke-close@example.org', password: 'password123', displayName: 'Smoke' })
    });
    check('closed signups are refused with 403', signup.status === 403, `status ${signup.status}`);
    await call('/admin/settings', { method: 'PUT', headers: admin, body: JSON.stringify(settings) });
  }

  // Sponsors: https only, and the public payload chooses one.
  r = await call('/admin/ads', { headers: admin });
  const ads = r.body?.ads;
  if (ads) {
    const unit = {
      title: 'Smoke sponsor',
      body: 'Fixed size card',
      cta: 'Look',
      href: 'https://example.com',
      imageUrl: '',
      slot: 'sidebar',
      audience: 'free',
      weight: 1,
      enabled: true
    };
    const saved = await call('/admin/ads', {
      method: 'PUT',
      headers: admin,
      body: JSON.stringify({ ...ads, enabled: true, units: [unit] })
    });
    check('sponsor unit saves', saved.status === 200, JSON.stringify(saved.body).slice(0, 120));
    const site = await call('/site');
    check('public /site serves the unit in its slot', site.body?.sponsor?.sidebar?.title === 'Smoke sponsor');

    const insecure = await call('/admin/ads', {
      method: 'PUT',
      headers: admin,
      body: JSON.stringify({ ...ads, units: [{ ...unit, href: 'http://insecure.example' }] })
    });
    check('http sponsor links are rejected', insecure.status === 400, `status ${insecure.status}`);

    const badClient = await call('/admin/ads', {
      method: 'PUT',
      headers: admin,
      body: JSON.stringify({ ...ads, adsenseClient: 'pub-1' })
    });
    check('malformed AdSense ids are rejected', badClient.status === 400, `status ${badClient.status}`);

    await call('/admin/ads', { method: 'PUT', headers: admin, body: JSON.stringify(ads) });
  }

  // The advertise form writes an enquiry.
  r = await call('/advertise', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Smoke Tester',
      email: 'smoke@example.org',
      message: 'I would like to sponsor the sidebar for one month.'
    })
  });
  check('advertise form accepts an enquiry', r.status === 200 && r.body?.ok === true, JSON.stringify(r.body));
  r = await call('/admin/audit?limit=20', { headers: admin });
  check(
    'enquiries appear in the activity log',
    Array.isArray(r.body?.entries) && r.body.entries.some((entry: any) => entry.action === 'ads.enquiry')
  );

  // Guard rails.
  const me = await call('/admin/me', { headers: admin });
  const selfId = me.body?.id;
  r = await call(`/admin/users/${selfId}`, { method: 'PATCH', headers: admin, body: JSON.stringify({ isActive: false }) });
  check('an admin cannot pause themselves', r.status === 409, `status ${r.status}`);
  r = await call(`/admin/users/${selfId}`, { method: 'PATCH', headers: admin, body: JSON.stringify({ isAdmin: false }) });
  check('the last admin cannot demote themselves', r.status === 409, `status ${r.status}`);
  r = await call(`/admin/users/${selfId}`, { method: 'DELETE', headers: admin });
  check('an admin cannot delete themselves', r.status === 409, `status ${r.status}`);

  // Non-admins and anonymous callers are refused.
  const staffEmail = `smoke-staff-${Date.now()}@example.org`;
  r = await call('/admin/users', {
    method: 'POST',
    headers: admin,
    body: JSON.stringify({ email: staffEmail, password: 'staffpass123', displayName: 'Smoke Staff', plan: 'free' })
  });
  check('an admin can create an account', r.status === 201, `status ${r.status}`);
  const staffId = r.body?.user?.id;
  r = await call('/auth/login', { method: 'POST', body: JSON.stringify({ email: staffEmail, password: 'staffpass123' }) });
  const staff: Record<string, string> = { authorization: `Bearer ${r.body?.token}` };
  r = await call('/admin/users', { headers: staff });
  check('a normal account cannot read the panel', r.status === 403, `status ${r.status}`);
  r = await call('/admin/users');
  check('anonymous callers are refused', r.status === 401, `status ${r.status}`);

  // ── Selling access, by hand ─────────────────────────────────────────
  // There is no payment provider. The whole model is: an administrator issues a
  // key after the money arrives, the buyer redeems it once, and revoking it ends
  // the sale. This section is also the regression test for the hole where any
  // string shaped like a key was accepted as one.
  r = await call('/billing/checkout', { method: 'POST', headers: staff, body: '{}' });
  check('there is no checkout to call', r.status === 404, `status ${r.status}`);
  r = await call('/billing/webhook', { method: 'POST', body: '{}' });
  check('there is no payment webhook to call', r.status === 404, `status ${r.status}`);

  r = await call('/billing/license/activate', {
    method: 'POST',
    headers: staff,
    body: JSON.stringify({ key: 'AFK-AAAA-AAAA-AAAA' })
  });
  check('a key this server never issued is refused', r.status === 400, `status ${r.status}`);
  r = await call('/auth/me', { headers: staff });
  check('and it does not upgrade anybody', r.body?.user?.plan === 'free', JSON.stringify(r.body?.user?.plan));

  r = await call('/admin/licenses', {
    method: 'POST',
    headers: admin,
    body: JSON.stringify({ note: `smoke ${Date.now()}`, plan: 'pro' })
  });
  check('an admin can issue a key', r.status === 201 && typeof r.body?.key?.key === 'string', `status ${r.status}`);
  const issued = r.body?.key?.key as string;

  r = await call('/admin/licenses', { headers: admin });
  check(
    'the issued key appears in the register',
    Array.isArray(r.body?.keys) && r.body.keys.some((row: any) => row.key === issued)
  );

  r = await call('/billing/license/activate', {
    method: 'POST',
    headers: staff,
    body: JSON.stringify({ key: issued })
  });
  check('redeeming it grants the plan', r.status === 200 && r.body?.user?.plan === 'pro', `status ${r.status}`);

  r = await call('/billing/license/activate', {
    method: 'POST',
    headers: staff,
    body: JSON.stringify({ key: issued })
  });
  check('a key works exactly once', r.status === 409, `status ${r.status}`);

  r = await call('/admin/licenses/revoke', {
    method: 'POST',
    headers: admin,
    body: JSON.stringify({ key: issued })
  });
  check('an admin can revoke it', r.status === 200, `status ${r.status}`);
  r = await call('/auth/me', { headers: staff });
  check('revoking returns the buyer to the free plan', r.body?.user?.plan === 'free', r.body?.user?.plan);

  r = await call('/billing/license/activate', {
    method: 'POST',
    headers: staff,
    body: JSON.stringify({ key: issued })
  });
  check('a revoked key cannot be redeemed', r.status === 400, `status ${r.status}`);

  r = await call('/admin/licenses/grant', {
    method: 'POST',
    headers: admin,
    body: JSON.stringify({ userId: staffId, note: 'smoke grant' })
  });
  check('an admin can grant Pro with no key at all', r.status === 200 && r.body?.user?.plan === 'pro');
  r = await call('/admin/audit?limit=30', { headers: admin });
  const actions = Array.isArray(r.body?.entries) ? r.body.entries.map((entry: any) => entry.action) : [];
  check('every sale and grant is in the activity log', ['license.issue', 'license.revoke', 'plan.grant'].every((a) => actions.includes(a)), actions.join(','));

  // The owner's switch, exercised through the API the panel uses. It must be
  // instant: an install that stops selling cannot keep a tier nobody can buy.
  r = await call('/admin/settings', { headers: admin });
  const wasSelling = Boolean(r.body?.settings?.selling);
  r = await call('/admin/settings', { method: 'PUT', headers: admin, body: JSON.stringify({ selling: true }) });
  check('an admin can turn selling on', r.status === 200 && r.body?.settings?.selling === true);
  r = await call('/billing/plans');
  check(
    'selling adds the paid plan immediately',
    r.body?.singleTier === false && (r.body?.plans ?? []).some((plan: any) => plan.id === 'pro')
  );
  r = await call('/billing/license/activate', {
    method: 'POST',
    headers: staff,
    body: JSON.stringify({ key: 'AFK-AAAA-AAAA-AAAA' })
  });
  check('selling does not make keys forgeable', r.status === 400, `status ${r.status}`);

  r = await call('/admin/settings', { method: 'PUT', headers: admin, body: JSON.stringify({ selling: false }) });
  check('an admin can turn selling off again', r.status === 200 && r.body?.settings?.selling === false);
  r = await call('/billing/plans');
  check(
    'not selling leaves one tier',
    r.body?.singleTier === true && (r.body?.plans ?? []).length === 1
  );
  r = await call('/billing/quota', { headers: staff });
  check(
    'and nothing to withhold on that one tier',
    r.body?.quota?.unlimited === true,
    JSON.stringify(r.body?.quota)
  );
  if (wasSelling) {
    await call('/admin/settings', { method: 'PUT', headers: admin, body: JSON.stringify({ selling: true }) });
  }

  if (staffId) await call(`/admin/users/${staffId}`, { method: 'DELETE', headers: admin });

  finish();
}

function finish() {
  console.log(`\n${passed} passed, ${failed} failed\n`);
  if (failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
