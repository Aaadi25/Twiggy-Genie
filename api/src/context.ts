import { config } from './config.js';
import type { Db } from './db/index.js';

/** What every service needs. Tests pass their own clock and database. */
export interface Ctx {
  db: Db;
  now: () => Date;
  simSpeed: number;
  confirmationTtlMinutes: number;
}

export const createCtx = (db: Db, overrides: Partial<Ctx> = {}): Ctx => ({
  db,
  now: () => new Date(),
  simSpeed: config.simSpeed,
  confirmationTtlMinutes: config.confirmationTtlMinutes,
  ...overrides,
});

/** Orders above this many rupees need a second, explicit yes. */
export const HIGH_VALUE_LIMIT = 2000;
