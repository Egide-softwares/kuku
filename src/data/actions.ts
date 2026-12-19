import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common';
import type { MovementType } from '@/domain/live-count';
import type { CheckRow, CollectionRow, EggMovementRow, MovementRow } from './schema';

// Every write lands in the device database first. Nothing here waits for the network.

export interface Who {
  farmId: string;
  userId: string;
  /** The farm day the record is about. */
  today: string;
  /** The moment it is about, when that is not now. */
  at?: string;
}

export type Writer = Pick<Transaction, 'execute'>;
export type Values = Record<string, string | number | null | undefined>;

export async function insert(tx: Writer, table: string, who: Who, values: Values) {
  const id = typeof values.id === 'string' ? values.id : crypto.randomUUID();
  const row: Values = { farm_id: who.farmId, ...values, id, created_by: who.userId };
  const keys = Object.keys(row).filter((k) => row[k] !== undefined && row[k] !== null);
  await tx.execute(
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`,
    keys.map((k) => row[k]),
  );
  return id;
}

export async function update(tx: Writer, table: string, id: string, values: Values) {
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
  daily_check_id?: string;
  /** Removed birds: their total live weight. */
  weight_kg?: number;
}

function addMovement(tx: Writer, who: Who, m: NewMovement) {
  const now = new Date().toISOString();
  return insert(tx, 'bird_movements', who, { ...m, recorded_at: now, event_at: who.at ?? now });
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
    // The weight goes with the number of birds.
    weight_kg: original.weight_kg && original.quantity && change.quantity ? Math.round((original.weight_kg * change.quantity * 10) / original.quantity) / 10 : undefined,
    reason: change.reason ?? original.reason,
    recorded_at: new Date().toISOString(),
    event_at: original.event_at,
    corrects_id: original.id,
    correction_reason: change.why,
  });
}

export interface DailyInput {
  batch_id: string;
  house_id: string;
  died: number;
  culled: number;
  cause?: string;
  feed_kg?: number;
  feed_type_id?: string;
  water_l?: number;
  temp_c?: number;
  remarks?: string;
  /** Photos already saved on this device, by the id they were saved under. */
  photos: string[];
}

/** Photos of a vet's paper or a supplier's card belong to the farm, not to a house. */
export async function addPhotos(tx: Writer, who: Who, table: string, recordId: string, photos: string[], houseId?: string) {
  for (const photo of photos) {
    await insert(tx, 'attachments', who, {
      id: photo, house_id: houseId, linked_table: table, linked_id: recordId, mime_type: 'image/jpeg', upload_status: 'waiting',
      file_path: `${who.farmId}/${houseId ?? 'farm'}/${photo}.jpg`, recorded_at: new Date().toISOString(),
    });
  }
}

/** The whole daily screen is one transaction: it reaches the server complete, or waits complete. */
export const recordDay = (db: CommonPowerSyncDatabase, who: Who, d: DailyInput) =>
  db.writeTransaction(async (tx) => {
    const { batch_id, house_id } = d;
    const now = new Date().toISOString();
    const id = await insert(tx, 'daily_checks', who, {
      batch_id, house_id, check_date: who.today, deaths_entered: 1,
      feed_kg: d.feed_kg, feed_type_id: d.feed_type_id, water_l: d.water_l, temp_c: d.temp_c, remarks: d.remarks, recorded_at: now,
    });
    for (const type of ['died', 'culled'] as const) {
      if (d[type]) await addMovement(tx, who, { batch_id, house_id, type, quantity: d[type], cause: d.cause, daily_check_id: id });
    }
    await addPhotos(tx, who, 'daily_checks', id, d.photos, house_id);
    return id;
  });

/** Changes what was measured. Deaths have their own records and their own corrections. */
export const correctDay = (
  db: CommonPowerSyncDatabase,
  who: Who,
  original: CheckRow,
  change: Pick<DailyInput, 'feed_kg' | 'feed_type_id' | 'water_l' | 'temp_c' | 'remarks'> & { why: string },
) =>
  insert(db, 'daily_checks', who, {
    batch_id: original.batch_id,
    house_id: original.house_id,
    check_date: original.check_date,
    deaths_entered: original.deaths_entered,
    feed_kg: change.feed_kg,
    feed_type_id: change.feed_type_id,
    water_l: change.water_l,
    temp_c: change.temp_c,
    remarks: change.remarks,
    recorded_at: new Date().toISOString(),
    corrects_id: original.id,
    correction_reason: change.why,
  });

export interface EggInput {
  batch_id: string;
  house_id: string;
  good: number;
  broken: number;
  dirty: number;
  sizes?: Record<string, number>;
  sample_weight_g?: number;
}

export function recordEggs(db: CommonPowerSyncDatabase, who: Who, e: EggInput) {
  const now = new Date().toISOString();
  return insert(db, 'egg_collections', who, {
    batch_id: e.batch_id,
    house_id: e.house_id,
    collected_at: who.at ?? now,
    good: e.good,
    broken: e.broken,
    dirty: e.dirty,
    size_grades: e.sizes && Object.keys(e.sizes).length ? JSON.stringify(e.sizes) : undefined,
    sample_weight_g: e.sample_weight_g,
    recorded_at: now,
  });
}

/** Nothing good, broken or dirty cancels the original. */
export const correctEggs = (
  db: CommonPowerSyncDatabase,
  who: Who,
  original: CollectionRow,
  change: { good: number; broken: number; dirty: number; why: string },
) =>
  insert(db, 'egg_collections', who, {
    batch_id: original.batch_id,
    house_id: original.house_id,
    collected_at: original.collected_at,
    good: change.good,
    broken: change.broken,
    dirty: change.dirty,
    size_grades: original.size_grades,
    sample_weight_g: original.sample_weight_g,
    recorded_at: new Date().toISOString(),
    corrects_id: original.id,
    correction_reason: change.why,
  });

/**
 * Eggs leaving the store, breaking in it, or counted again. Eggs coming in follow the collections. `waits` only
 * shows the change as waiting for the owner until the server has answered: the server decides.
 */
export const moveEggs = (
  db: CommonPowerSyncDatabase,
  who: Who,
  m: { type: 'out' | 'broken' | 'adjusted_up' | 'adjusted_down' | 'discarded'; quantity: number; destination?: string; reason?: string; waits?: boolean },
) => {
  const { waits, ...values } = m;
  return insert(db, 'egg_movements', who, { ...values, approval_status: waits ? 'pending' : 'none', moved_on: who.today, recorded_at: new Date().toISOString() });
};

export const correctEggMovement = (
  db: CommonPowerSyncDatabase,
  who: Who,
  original: EggMovementRow,
  change: { quantity: number; why: string; waits?: boolean },
) =>
  insert(db, 'egg_movements', who, {
    type: original.type,
    quantity: change.quantity,
    destination: original.destination,
    reason: original.reason,
    moved_on: original.moved_on,
    approval_status: change.waits ? 'pending' : 'none',
    recorded_at: new Date().toISOString(),
    corrects_id: original.id,
    correction_reason: change.why,
  });

export interface TaskInput {
  title: string;
  due_date: string;
  assigned_to: string;
  house_id?: string;
}
export const addTask = (db: CommonPowerSyncDatabase, who: Who, task: TaskInput) =>
  insert(db, 'tasks', who, { ...task, type: 'manual', status: 'open' });
export const finishTask = (db: CommonPowerSyncDatabase, id: string) =>
  update(db, 'tasks', id, { status: 'done', done_at: new Date().toISOString(), skip_reason: null });
export const skipTask = (db: CommonPowerSyncDatabase, id: string, reason: string) =>
  update(db, 'tasks', id, { status: 'skipped', done_at: null, skip_reason: reason });
export const reopenTask = (db: CommonPowerSyncDatabase, id: string) =>
  update(db, 'tasks', id, { status: 'open', done_at: null, skip_reason: null });
export const cancelTask = (db: CommonPowerSyncDatabase, id: string) =>
  update(db, 'tasks', id, { status: 'cancelled', done_at: null });

export const photoArrived = (db: CommonPowerSyncDatabase, id: string) =>
  update(db, 'attachments', id, { upload_status: 'uploaded' });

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
