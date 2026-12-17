// A phone without a screen: the real schema and uploader on the PowerSync Node client.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PowerSyncDatabase } from '@powersync/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppSchema } from '@/data/schema';
import { uploadNext } from '@/data/upload';
import { LIVE_COUNTS_SQL } from '@/domain/live-count';
import type { Run } from '../fixture.mjs';

export class Device {
  private constructor(
    readonly db: PowerSyncDatabase,
    readonly client: SupabaseClient,
    readonly userId: string,
    readonly run: Run,
  ) {}

  static async signIn(run: Run, user: string) {
    const client = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, {
      auth: { persistSession: false },
    });
    const { data, error } = await client.auth.signInWithPassword({ email: run.email(user), password: run.password });
    if (error) throw error;
    const db = new PowerSyncDatabase({
      schema: AppSchema,
      // Clients in one process share a sync lock per file name, so each phone needs its own.
      database: { dbFilename: `${randomUUID()}.db`, dbLocation: mkdtempSync(join(tmpdir(), 'poultry-')) },
    });
    const device = new Device(db, client, data.user.id, run);
    await device.online();
    await db.waitForFirstSync(AbortSignal.timeout(30_000));
    // The first sync may be from just before the test farm was replicated. WX was removed and gets nothing.
    if (user !== 'WX') await until(async () => (await device.ids(`SELECT id FROM farm_members WHERE user_id = '${data.user.id}'`)).length > 0, 'the farm is on the phone');
    return device;
  }

  online() {
    return this.db.connect({
      powerSyncEndpoint: process.env.VITE_POWERSYNC_URL!,
      authenticator: {
        resolveCredentials: async () => (await this.client.auth.getSession()).data.session!.access_token,
      },
      upload: ({ database }) => uploadNext(database, this.client, this.userId),
    });
  }

  offline() {
    return this.db.disconnect();
  }

  async ids(sql: string) {
    return (await this.db.getAll<{ id: string }>(sql)).map((r) => r.id).sort();
  }

  async waiting() {
    return (await this.db.getUploadQueueStats()).count;
  }

  async live(batch: string) {
    const row = await this.db.getOptional<{ live: number }>(
      `SELECT SUM(live) AS live FROM (${LIVE_COUNTS_SQL}) WHERE batch_id = ?`,
      [this.run.id(batch)],
    );
    return row?.live;
  }

  async record(batch: string, house: string, type: string, quantity: number) {
    const id = randomUUID();
    const now = new Date().toISOString();
    await this.db.execute(
      `INSERT INTO bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, this.run.id('F1'), this.run.id(batch), this.run.id(house), type, quantity, now, now, this.userId],
    );
    return id;
  }

  close() {
    return this.db.close();
  }
}

export async function until(check: () => Promise<boolean> | boolean, what: string, timeout = 30_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting until ${what}`);
}
