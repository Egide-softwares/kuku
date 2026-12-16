import { column, Schema, Table } from '@powersync/common';

// The tables on the device. Columns the server owns (received_at, review_flags, event_at on corrections)
// are read here and never uploaded: see upload.ts.

const roles = new Table({ code: column.text, name: column.text });
const role_permissions = new Table({ role_code: column.text, permission_code: column.text });

const farms = new Table({
  name: column.text,
  location: column.text,
  time_zone: column.text,
  settings: column.text,
});

const profiles = new Table({ full_name: column.text, language: column.text });

const farm_members = new Table(
  {
    farm_id: column.text,
    user_id: column.text,
    role_code: column.text,
    status: column.text,
    created_at: column.text,
  },
  { indexes: { user: ['user_id'] } },
);

const houses = new Table({
  farm_id: column.text,
  name: column.text,
  type: column.text,
  capacity: column.integer,
  status: column.text,
  created_by: column.text,
  created_at: column.text,
});

const house_assignments = new Table({
  farm_id: column.text,
  user_id: column.text,
  house_id: column.text,
  start_date: column.text,
  end_date: column.text,
  is_active: column.integer,
  created_by: column.text,
  created_at: column.text,
});

const breeds = new Table({
  farm_id: column.text,
  name: column.text,
  supplier: column.text,
  guide_version: column.text,
  created_by: column.text,
  created_at: column.text,
});

const batches = new Table({
  farm_id: column.text,
  code: column.text,
  breed_id: column.text,
  source: column.text,
  arrival_type: column.text,
  hatch_date: column.text,
  hatch_date_estimated: column.integer,
  arrival_date: column.text,
  arrival_weight_g: column.real,
  opening_count: column.integer,
  status: column.text,
  closed_date: column.text,
  health_warning: column.text,
  created_by: column.text,
  created_at: column.text,
});

const batch_placements = new Table(
  {
    farm_id: column.text,
    batch_id: column.text,
    house_id: column.text,
    start_date: column.text,
    end_date: column.text,
    over_capacity_reason: column.text,
    created_by: column.text,
    created_at: column.text,
  },
  { indexes: { house: ['house_id'], batch: ['batch_id'] } },
);

const bird_movements = new Table(
  {
    farm_id: column.text,
    batch_id: column.text,
    house_id: column.text,
    to_house_id: column.text,
    type: column.text,
    quantity: column.integer,
    cause: column.text,
    reason: column.text,
    review_flags: column.text,
    recorded_at: column.text,
    event_at: column.text,
    received_at: column.text,
    corrects_id: column.text,
    correction_reason: column.text,
    is_recent: column.integer,
    created_by: column.text,
    created_at: column.text,
  },
  { indexes: { batch: ['batch_id'], house: ['house_id'], to_house: ['to_house_id'], corrects: ['corrects_id'] } },
);

const approvals = new Table({
  farm_id: column.text,
  action_type: column.text,
  target_table: column.text,
  target_id: column.text,
  reason: column.text,
  requested_by: column.text,
  requested_at: column.text,
  status: column.text,
  decided_by: column.text,
  decided_at: column.text,
  decision_note: column.text,
});

const rejection = {
  farm_id: column.text,
  user_id: column.text,
  table_name: column.text,
  record_id: column.text,
  payload: column.text,
  error: column.text,
  rejected_at: column.text,
  resolved_by: column.text,
  resolved_at: column.text,
  resolution: column.text,
};
const sync_rejections = new Table(rejection);
// Refused records whose report could not be delivered either. They stay on this device.
const local_rejections = new Table(rejection, { localOnly: true });

export const AppSchema = new Schema({
  roles,
  role_permissions,
  farms,
  profiles,
  farm_members,
  houses,
  house_assignments,
  breeds,
  batches,
  batch_placements,
  bird_movements,
  approvals,
  sync_rejections,
  local_rejections,
});

export type Database = (typeof AppSchema)['types'];
export type FarmRow = Database['farms'];
export type HouseRow = Database['houses'];
export type BatchRow = Database['batches'];
export type PlacementRow = Database['batch_placements'];
export type MovementRow = Database['bird_movements'];
export type MemberRow = Database['farm_members'];
export type AssignmentRow = Database['house_assignments'];
export type ApprovalRow = Database['approvals'];
export type RejectionRow = Database['sync_rejections'];
