import type { Database } from '../db/index.js';
import { BotManager } from '../engine/BotManager.js';

/**
 * Small service container handed to every router.
 * Keeps routes free of module-level singletons and makes tests trivial.
 */
export interface Services {
  db: Database;
  manager: BotManager;
  startTime: number;
}

let services: Services | null = null;

export function setServices(next: Services): void {
  services = next;
}

export function getServices(): Services {
  if (!services) throw new Error('Services not initialised');
  return services;
}
