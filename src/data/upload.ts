import { UpdateType, type CommonPowerSyncDatabase, type CrudEntry } from '@powersync/common';
import type { SupabaseClient } from '@supabase/supabase-js';

/** Columns the server sets. Sending them would be refused or ignored, so they are left out. */
const SERVER_COLUMNS = new Set(['created_at', 'received_at', 'review_flags', 'is_recent', 'is_active', 'hold_status',
  'document_status', 'version', 'sample_date', 'egg_withdrawal_end', 'meat_withdrawal_end', 'is_moved',
  'approval_status', 'move_date', 'acted_by', 'cleaned_on', 'empty_since', 'last_batch_id']);
/** Only in treatments: the server picks the longer of the label and the vet. Other tables do send these. */
const TREATMENT_DAYS = new Set(['egg_withdrawal_days', 'meat_withdrawal_days']);
const JSON_COLUMNS = new Set(['settings', 'payload', 'size_grades', 'recipients', 'checklist', 'house_ids']);

/**
 * Errors that no retry can fix: bad data (22), broken constraint (23), not allowed (42501), one of our
 * own rules (PF) or a column this server does not have. Anything else is tried again later.
 */
const PERMANENT = /^(22\w{3}|23\w{3}|42501|PF\d{3}|PGRST204)$/;

/** The login was ended on the server. Records wait until the person signs in again. */
export class LoginEnded extends Error {}

type ServerError = { code?: string; message: string };

function toRecord(op: CrudEntry): Record<string, unknown> {
  const record: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(op.opData ?? {})) {
    if (SERVER_COLUMNS.has(key) || (op.table === 'treatments' && TREATMENT_DAYS.has(key))) continue;
    record[key] = JSON_COLUMNS.has(key) && typeof value === 'string' ? JSON.parse(value) : value;
  }
  return record;
}

/** The same record sent twice, because the first answer never arrived, is a success. */
function alreadyUploaded(op: CrudEntry, error: ServerError) {
  return op.op === UpdateType.PUT && error.code === '23505' && error.message.includes(`"${op.table}_pkey"`);
}

async function send(client: SupabaseClient, op: CrudEntry): Promise<ServerError | null> {
  const record = toRecord(op);
  if (op.op === UpdateType.PUT) {
    const { error, status } = await client.from(op.table).insert({ ...record, id: op.id });
    if (status === 401) throw new Error('Signed out while uploading');
    return error && !alreadyUploaded(op, error) ? error : null;
  }
  if (op.op === UpdateType.PATCH) {
    const { data, error, status } = await client.from(op.table).update(record).eq('id', op.id).select('id');
    if (status === 401) throw new Error('Signed out while uploading');
    // RLS hides rows instead of failing, so a change that touched nothing was refused.
    return error ?? (data?.length ? null : { code: '42501', message: 'This change is not allowed' });
  }
  return { code: 'PF001', message: 'Records cannot be deleted' };
}

/**
 * Sends the oldest waiting transaction to the server as the signed-in user. A record the server refuses
 * is reported to the manager, or kept on this device if even that fails. It is never dropped.
 */
export async function uploadNext(database: CommonPowerSyncDatabase, client: SupabaseClient, userId: string) {
  const transaction = await database.getNextCrudTransaction();
  if (!transaction) return;

  const { data } = await client.auth.getSession();
  // Without this check a lost session would look like a refusal and empty the queue.
  if (data.session?.user.id !== userId) throw new Error('Not signed in, records keep waiting');

  for (const op of transaction.crud) {
    const error = await send(client, op);
    if (!error) continue;
    if (!error.code || !PERMANENT.test(error.code)) throw new Error(error.message);
    // "Not allowed" can also mean a login that was ended, for example by turning on two-step login elsewhere.
    if (error.code === '42501') await checkLogin(client);
    await keepRejected(database, client, userId, op, error);
  }
  await transaction.complete();
}

async function checkLogin(client: SupabaseClient) {
  const { data, error } = await client.auth.getUser();
  if (error) throw error.status && error.status >= 400 && error.status < 500 ? new LoginEnded(error.message) : new Error(error.message);
  if (!data.user.factors?.some((f) => f.status === 'verified')) return;
  const level = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  if (level.data?.currentLevel !== 'aal2') throw new LoginEnded('The second step is missing');
}

async function keepRejected(
  database: CommonPowerSyncDatabase,
  client: SupabaseClient,
  userId: string,
  op: CrudEntry,
  error: ServerError,
) {
  const payload = { op: op.op, ...toRecord(op) };
  const message = `${error.code}: ${error.message}`;
  const farmId =
    op.table === 'farms'
      ? op.id
      : ((op.opData?.farm_id as string | undefined) ??
        (await database.getOptional<{ farm_id: string }>(`SELECT farm_id FROM ${op.table} WHERE id = ?`, [op.id]))
          ?.farm_id);
  const report = await client.rpc('report_rejection', {
    p_farm: farmId ?? null,
    p_table: op.table,
    p_record: op.id,
    p_payload: payload,
    p_error: message,
  });
  if (!report.error) return;
  if (!report.error.code || !PERMANENT.test(report.error.code)) throw new Error(report.error.message);
  await database.execute(
    `INSERT INTO local_rejections (id, farm_id, user_id, table_name, record_id, payload, error, rejected_at)
     SELECT uuid(), ?, ?, ?, ?, ?, ?, ?
     WHERE NOT EXISTS (SELECT 1 FROM local_rejections WHERE record_id = ?)`,
    [farmId ?? null, userId, op.table, op.id, JSON.stringify(payload), message, new Date().toISOString(), op.id],
  );
}
