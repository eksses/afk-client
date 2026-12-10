import { initDatabase } from '../db/index.js';
import { hashPassword } from '../lib/tokens.js';
import { randomUUID } from 'node:crypto';
import { ensureAdminAccount } from '../services/adminBootstrap.js';

/**
 * Creates a demo account and an administrator account so the UI can be
 * explored without signing up. Run with: npm run seed
 *
 * The admin comes from the same bootstrap used at boot, so the credentials are
 * whatever ADMIN_EMAIL / ADMIN_PASSWORD say (admin / admin by default).
 */
const DEMO_EMAIL = 'demo@afk.studio';
const DEMO_PASSWORD = 'demo12345';

async function main() {
  const db = await initDatabase();

  // Runs first so a fresh database has someone who can open the admin panel.
  const admin = await ensureAdminAccount(db);
  if (admin.created) {
    console.log(`Administrator created: ${admin.username ?? admin.email} / (see ADMIN_PASSWORD, default admin)`);
    console.log('Change the password in Admin → Your account after signing in.');
  } else {
    console.log(`Administrator already exists: ${admin.username ?? admin.email}`);
  }

  const existing = await db.store.users.findByEmail(DEMO_EMAIL);

  if (existing) {
    console.log(`Demo account already exists: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  } else {
    const user = await db.store.users.create({
      id: randomUUID(),
      email: DEMO_EMAIL,
      displayName: 'Demo Player',
      passwordHash: hashPassword(DEMO_PASSWORD)
    });

    const now = new Date().toISOString();
    await db.store.bots.create({
      id: randomUUID(),
      userId: user.id,
      name: 'Aternos keeper',
      edition: 'java',
      host: 'play.example.net',
      port: 25565,
      username: 'AFK_Keeper',
      runMode: 'pc',
      status: 'offline',
      statusDetail: null,
      version: null,
      authType: 'offline',
      passwordEnc: null,
      joinCommand: null,
      proxyUrl: null,
      afkPreset: 'look_jump',
      autoEat: true,
      autoAuth: true,
      autoReconnect: true,
      createdAt: now,
      updatedAt: now,
      lastSeenAt: null
    });

    console.log(`Demo account created: ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  }

  await db.close();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
