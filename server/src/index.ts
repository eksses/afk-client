import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Server } from 'node:http';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { logger } from 'hono/logger';
import { config } from './config.js';
import { initDatabase } from './db/index.js';
import { BotManager } from './engine/BotManager.js';
import { setServices, getServices } from './http/context.js';
import { authRoutes } from './http/routes/auth.js';
import { botRoutes } from './http/routes/bots.js';
import { billingRoutes } from './http/routes/billing.js';
import { miscRoutes } from './http/routes/misc.js';
import { pluginRoutes } from './http/routes/plugins.js';
import { adminRoutes } from './http/routes/admin.js';
import { ensureAdminAccount } from './services/adminBootstrap.js';
import { syncOfficialPlugins } from './plugins/boot.js';
import { attachLiveSocket } from './ws/liveSocket.js';
import { startUsageMeter } from './services/usageMeter.js';

// A game-protocol library can throw from deep inside a socket parser. Those
// throws must never take the API down for every player: log them and carry on.
// Individual bots also run in isolated workers, so this is the second net.
let unexpected = 0;
process.on('uncaughtException', (error) => {
  unexpected += 1;
  console.error(`[server] unexpected error #${unexpected} (continuing):`, error);
  if (unexpected > 50) {
    console.error('[server] too many unexpected errors, shutting down so it can restart cleanly.');
    process.exit(1);
  }
});

async function main(): Promise<void> {
  const db = await initDatabase();
  const manager = new BotManager();
  manager.attachDatabase(db);

  // First boot on a fresh install: create the administrator (admin / admin).
  try {
    const bootstrap = await ensureAdminAccount(db);
    if (bootstrap.created) {
      console.log(`[admin] Created administrator account ${bootstrap.email}`);
      if (bootstrap.usingDefaultCredentials) {
        // Never print the password: on a generated one it is only in the
        // installer's output, and on a typed one it is the operator's business.
        console.log(`[admin] Sign in as ${bootstrap.username ?? 'admin'} with the installer's password, then change it in Admin.`);
      }
    }
  } catch (error) {
    console.warn(`[admin] Could not prepare the admin account: ${(error as Error).message}`);
  }

  // Built-in plugins are re-validated on every boot, so a shipped update lands
  // without a manual migration. Failures are logged, never fatal.
  try {
    const official = await syncOfficialPlugins(db);
    console.log(`[plugins] ${official.installed} official plugin(s) ready`);
    for (const issue of official.issues) console.warn(`[plugins] ${issue}`);
  } catch (error) {
    console.warn(`[plugins] Could not load official plugins: ${(error as Error).message}`);
  }

  setServices({ db, manager, startTime: Date.now() });

  const app = new Hono();

  app.use('*', logger());
  app.use(
    '*',
    cors({
      origin: (origin) => {
        if (!origin) return '*';
        if (!config.publicOrigin) return origin;
        return origin === config.publicOrigin ? origin : config.publicOrigin;
      },
      credentials: true,
      allowHeaders: ['content-type', 'authorization'],
      allowMethods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS']
    })
  );

  const servingApp = Boolean(config.webDir);

  if (!servingApp) {
    app.get('/', (c) =>
      c.json({
        name: 'AFK Studio API',
        version: '1.0.0',
        mode: db.store.info.mode,
        docs: 'GET /api/status'
      })
    );
  }

  app.route('/api/auth', authRoutes);
  app.route('/api/bots', botRoutes);
  app.route('/api/plugins', pluginRoutes);
  app.route('/api/admin', adminRoutes);
  app.route('/api/billing', billingRoutes);
  app.route('/api', miscRoutes);

  if (servingApp) {
    // One process, one port: the built client is served next to the API, so a
    // self-hosted install needs no second service and no proxy config.
    // Hashed assets can be cached hard; the shell and service worker cannot.
    const root = config.webDir as string;
    const options = {
      root,
      rewriteRequestPath: (requestPath: string) => requestPath.replace(/^\/+/, '')
    };
    const cacheFor = (value: string) => (_path: string, c: Parameters<typeof serveStatic>[0] extends never ? never : any) => c.header('cache-control', value);

    app.use('/assets/*', serveStatic({ ...options, onFound: cacheFor('public, max-age=31536000, immutable') }));
    app.use('/icons/*', serveStatic(options));
    app.use('/favicon.svg', serveStatic({ ...options, onFound: cacheFor('public, max-age=86400') }));
    app.use('/icon-192.png', serveStatic(options));
    app.use('/icon-512.png', serveStatic(options));
    app.use('/manifest.webmanifest', serveStatic({ ...options, onFound: cacheFor('no-cache') }));
    app.use('/sw.js', serveStatic({ ...options, onFound: cacheFor('no-cache') }));

    // Everything else that is not an API call is the single-page app.
    app.get('*', (c, next) => {
      const path = c.req.path;
      if (path.startsWith('/api') || path.startsWith('/ws')) return next();
      return serveStatic({ ...options, path: 'index.html', onFound: cacheFor('no-cache') })(c, next);
    });
  }

  app.notFound((c) =>
    servingApp && !c.req.path.startsWith('/api') ? c.text('Not found.', 404) : c.json({ error: 'Not found.' }, 404)
  );
  app.onError((error, c) => {
    console.error('[api]', error);
    return c.json({ error: 'Something went wrong on the server. Please try again.' }, 500);
  });

  const server = serve({ fetch: app.fetch, port: config.port, hostname: '0.0.0.0' }, (info) => {
    console.log('');
    console.log(`  AFK Studio ready on http://localhost:${info.port}`);
    if (config.webDir) console.log(`  App:  ${config.webDir}`);
    console.log(`  Mode: ${db.store.info.mode}  |  Data: ${db.store.info.relational}`);
    console.log('');
  });

  attachLiveSocket(server as unknown as Server, manager);
  const stopMeter = startUsageMeter();

  const shutdown = async (signal: string) => {
    console.log(`\n[server] ${signal} received, closing ${manager.runningCount()} bot(s)...`);
    stopMeter();
    await manager.stopAll();
    getServices().db.close().catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 4_000);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => console.error('[server] unhandled rejection:', reason));
}

main().catch((error) => {
  console.error('[server] Could not start:', error);
  process.exit(1);
});
