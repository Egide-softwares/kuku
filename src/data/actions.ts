import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common';
import type { MovementType } from '@/domain/live-count';
import type { MovementRow } from './schema';

// Every write lands in the device database first. Nothing here waits for the network.

export interface Who {
  farmId: string;
  userId: string;
  today: string;
}

type Writer = Pick<Transaction, 'execute'>;
type Values = Record<string, string | number | null | undefined>;

async function insert(tx: Writer, table: string, who: Who, values: Values) {
  const id = crypto.randomUUID();
  const row: Values = { id, farm_id: who.farmId, ...values, created_by: who.userId };
  const keys = Object.keys(row).filter((k) => row[k] !== undefined && row[k] !== null);
  await tx.execute(
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    keys.map((k) => row[k]),
  );
  return id;
}

async function update(tx: Writer, table: string, id: string, values: Values) {
  const keys = Object.keys(values).filter((k) => values[k] !== undefined);
  await tx.execute(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [
    ...keys.map((k) => values[k]),
    id,
  ]);
}

export interface NewMovement {
  batch_id: string;
  house_id: string;
  to_house_id?: string;
  type: MovementType;
  quantity: number;
  cause?: string;
  reason?: string;
}

function addMovement(tx: Writer, who: Who, m: NewMovement) {
  const now = new Date().toISOString();
  return insert(tx, 'bird_movements', who, { ...m, recorded_at: now, event_at: now });
}

export const recordMovement = (db: CommonPowerSyncDatabase, who: Who, m: NewMovement) => addMovement(db, who, m);

/** A correction is a new record. Quantity 0 cancels the original. */
export function correctMovement(
  db: CommonPowerSyncDatabase,
  who: Who,
  original: MovementRow,
  change: { quantity: number; why: string; reason?: string },
) {
  return insert(db, 'bird_movements', who, {
    batch_id: original.batch_id,
    house_id: original.house_id,
    to_house_id: original.to_house_id,
    type: original.type,
    quantity: change.quantity,
    cause: original.cause,
    reason: change.reason ?? original.reason,
    recorded_at: new Date().toISOString(),
    event_at: original.event_at,
    corrects_id: original.id,
    correction_reason: change.why,
  });
}

export interface HouseInput {
  name: string;
  type: string;
  capacity: number;
  status?: string;
}
export const addHouse = (db: CommonPowerSyncDatabase, who: Who, house: HouseInput) =>
  insert(db, 'houses', who, { status: 'empty', ...house });
export const editHouse = (db: CommonPowerSyncDatabase, id: string, house: HouseInput) =>
  update(db, 'houses', id, { ...house });

export interface Placement {
  houseId: string;
  quantity: number;
  overCapacityReason?: string;
}

async function place(tx: Writer, who: Who, batchId: string, p: Placement) {
  await insert(tx, 'batch_placements', who, {
    batch_id: batchId,
    house_id: p.houseId,
    start_date: who.today,
    over_capacity_reason: p.overCapacityReason,
  });
  await addMovement(tx, who, {
    batch_id: batchId,
    house_id: p.houseId,
    type: 'placed',
    quantity: p.quantity,
    reason: p.overCapacityReason,
  });
}

export interface BatchInput {
  code: string;
  breed_id: string;
  source: string;
  arrival_type: 'day_old' | 'month_old';
  hatch_date: string;
  hatch_date_estimated: number;
  arrival_date: string;
  arrival_weight_g?: number;
  opening_count: number;
  health_warning?: string;
}

export const openBatch = (db: CommonPowerSyncDatabase, who: Who, batch: BatchInput, placement?: Placement) =>
  db.writeTransaction(async (tx) => {
    const id = await insert(tx, 'batches', who, { ...batch, status: 'open' });
    if (placement) await place(tx, who, id, placement);
    return id;
  });

export const placeBatch = (db: CommonPowerSyncDatabase, who: Who, batchId: string, placement: Placement) =>
  db.writeTransaction((tx) => place(tx, who, batchId, placement));

/** One record carries both sides of a transfer. Moving every bird also frees the old house. */
export const transferBirds = (
  db: CommonPowerSyncDatabase,
  who: Who,
  t: { batchId: string; fromPlacementId: string; fromHouseId: string; toHouseId: string; quantity: number; live: number; reason?: string },
) =>
  db.writeTransaction(async (tx) => {
    const there = await tx.getOptional(
      'SELECT id FROM batch_placements WHERE batch_id = ? AND house_id = ? AND end_date IS NULL',
      [t.batchId, t.toHouseId],
    );
    if (!there) {
      await insert(tx, 'batch_placements', who, {
        batch_id: t.batchId,
        house_id: t.toHouseId,
        start_date: who.today,
        over_capacity_reason: t.reason,
      });
    }
    await addMovement(tx, who, {
      batch_id: t.batchId,
      house_id: t.fromHouseId,
      to_house_id: t.toHouseId,
      type: 'transfer',
      quantity: t.quantity,
      reason: t.reason,
    });
    if (t.quantity >= t.live) await update(tx, 'batch_placements', t.fromPlacementId, { end_date: who.today });
  });

export const assignHouse = (db: CommonPowerSyncDatabase, who: Who, userId: string, houseId: string) =>
  insert(db, 'house_assignments', who, { user_id: userId, house_id: houseId, start_date: who.today });

/** Access stops now. What the worker recorded up to today still uploads. */
export const endAssignment = (db: CommonPowerSyncDatabase, who: Who, id: string) =>
  update(db, 'house_assignments', id, { end_date: who.today });

export const resolveRejection = (db: CommonPowerSyncDatabase, who: Who, id: string, resolution: string) =>
  update(db, 'sync_rejections', id, { resolved_by: who.userId, resolved_at: new Date().toISOString(), resolution });

export const dismissLocalRejection = (db: CommonPowerSyncDatabase, id: string) =>
  db.execute('DELETE FROM local_rejections WHERE id = ?', [id]);

export const editFarm = (db: CommonPowerSyncDatabase, id: string, farm: Values) => update(db, 'farms', id, farm);
