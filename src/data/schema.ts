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
    two_step: column.integer,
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
  empty_since: column.text,
  last_batch_id: column.text,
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
  purpose: column.text,
  lay_start_week: column.integer,
  market_weight_g: column.real,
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
    daily_check_id: column.text,
    weight_kg: column.real,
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
  { indexes: { events: ['farm_id', 'event_at'], batch: ['batch_id', 'recorded_at'], house: ['house_id'], to_house: ['to_house_id'], corrects: ['corrects_id'] } },
);

const daily_checks = new Table(
  {
    farm_id: column.text,
    batch_id: column.text,
    house_id: column.text,
    check_date: column.text,
    deaths_entered: column.integer,
    feed_kg: column.real,
    feed_type_id: column.text,
    water_l: column.real,
    temp_c: column.real,
    remarks: column.text,
    review_flags: column.text,
    recorded_at: column.text,
    received_at: column.text,
    corrects_id: column.text,
    correction_reason: column.text,
    is_recent: column.integer,
    created_by: column.text,
    created_at: column.text,
  },
  { indexes: { house: ['house_id', 'check_date'], newest: ['farm_id', 'check_date'], corrects: ['corrects_id'] } },
);

const egg_collections = new Table(
  {
    farm_id: column.text,
    batch_id: column.text,
    house_id: column.text,
    collected_at: column.text,
    good: column.integer,
    broken: column.integer,
    dirty: column.integer,
    size_grades: column.text,
    sample_weight_g: column.real,
    review_flags: column.text,
    recorded_at: column.text,
    received_at: column.text,
    corrects_id: column.text,
    correction_reason: column.text,
    is_recent: column.integer,
    created_by: column.text,
    created_at: column.text,
  },
  { indexes: { house: ['house_id', 'collected_at'], newest: ['farm_id', 'collected_at'], corrects: ['corrects_id'] } },
);

const egg_movements = new Table(
  {
    farm_id: column.text,
    type: column.text,
    quantity: column.integer,
    batch_id: column.text,
    destination: column.text,
    hold_status: column.text,
    moved_on: column.text,
    approval_status: column.text,
    reason: column.text,
    review_flags: column.text,
    recorded_at: column.text,
    received_at: column.text,
    corrects_id: column.text,
    correction_reason: column.text,
    created_by: column.text,
    created_at: column.text,
  },
  { indexes: { newest: ['farm_id', 'recorded_at'], corrects: ['corrects_id'] } },
);

const tasks = new Table({
  farm_id: column.text,
  batch_id: column.text,
  house_id: column.text,
  source_rule_id: column.text,
  treatment_id: column.text,
  medicine_id: column.text,
  type: column.text,
  title: column.text,
  details: column.text,
  window_end: column.text,
  due_date: column.text,
  assigned_to: column.text,
  status: column.text,
  done_at: column.text,
  skip_reason: column.text,
  is_recent: column.integer,
  created_by: column.text,
  created_at: column.text,
}, { indexes: { treatment: ['treatment_id'], status: ['farm_id', 'status', 'due_date'] } });

const attachments = new Table(
  {
    farm_id: column.text,
    house_id: column.text,
    linked_table: column.text,
    linked_id: column.text,
    file_path: column.text,
    mime_type: column.text,
    upload_status: column.text,
    recorded_at: column.text,
    received_at: column.text,
    is_recent: column.integer,
    created_by: column.text,
    created_at: column.text,
  },
  { indexes: { linked: ['linked_id'] } },
);

const breed_targets = new Table({
  farm_id: column.text,
  breed_id: column.text,
  age_week: column.integer,
  feed_g_min: column.real,
  feed_g_max: column.real,
  water_ml: column.real,
  weight_g_min: column.real,
  weight_g_max: column.real,
  laying_pct: column.real,
  created_by: column.text,
  created_at: column.text,
});

const medicines = new Table({
  farm_id: column.text,
  name: column.text,
  category: column.text,
  unit: column.text,
  egg_withdrawal_days: column.integer,
  meat_withdrawal_days: column.integer,
  min_stock: column.real,
  created_by: column.text,
  created_at: column.text,
});

const medicine_lots = new Table({
  farm_id: column.text,
  medicine_id: column.text,
  lot_number: column.text,
  expiry_date: column.text,
  created_by: column.text,
  created_at: column.text,
});

const vet_contacts = new Table({
  farm_id: column.text,
  name: column.text,
  phone: column.text,
  licence_number: column.text,
  created_by: column.text,
  created_at: column.text,
});

const vet_consultations = new Table({
  farm_id: column.text,
  vet_id: column.text,
  batch_id: column.text,
  consulted_on: column.text,
  channel: column.text,
  advice: column.text,
  medicine_id: column.text,
  dose: column.text,
  duration_days: column.integer,
  egg_withdrawal_days: column.integer,
  meat_withdrawal_days: column.integer,
  document_status: column.text,
  recorded_at: column.text,
  received_at: column.text,
  created_by: column.text,
  created_at: column.text,
});

const plan_templates = new Table({
  farm_id: column.text,
  breed_id: column.text,
  type: column.text,
  name: column.text,
  version: column.integer,
  status: column.text,
  consultation_id: column.text,
  activated_by: column.text,
  activated_at: column.text,
  created_by: column.text,
  created_at: column.text,
});

const plan_rules = new Table({
  farm_id: column.text,
  template_id: column.text,
  action: column.text,
  title: column.text,
  instructions: column.text,
  trigger: column.text,
  value: column.real,
  window_days: column.integer,
  min_gap_days: column.integer,
  medicine_id: column.text,
  risk_level: column.text,
  is_removed: column.integer,
  created_by: column.text,
  created_at: column.text,
});

const batch_plans = new Table({
  farm_id: column.text,
  batch_id: column.text,
  template_id: column.text,
  template_version: column.integer,
  type: column.text,
  started_on: column.text,
  created_by: column.text,
  created_at: column.text,
});

const batch_plan_rules = new Table({
  farm_id: column.text,
  batch_plan_id: column.text,
  batch_id: column.text,
  copied_rule: column.text,
  medicine_id: column.text,
  due_date: column.text,
  status: column.text,
  change_reason: column.text,
  is_moved: column.integer,
  created_by: column.text,
  created_at: column.text,
});

const weight_samples = new Table({
  farm_id: column.text,
  batch_id: column.text,
  house_id: column.text,
  sample_date: column.text,
  birds_weighed: column.integer,
  average_g: column.real,
  uniformity_pct: column.real,
  review_flags: column.text,
  recorded_at: column.text,
  received_at: column.text,
  corrects_id: column.text,
  correction_reason: column.text,
  is_recent: column.integer,
  created_by: column.text,
  created_at: column.text,
}, { indexes: { batch: ['batch_id', 'sample_date'], corrects: ['corrects_id'] } });

const treatments = new Table({
  farm_id: column.text,
  batch_id: column.text,
  medicine_id: column.text,
  consultation_id: column.text,
  reason: column.text,
  dose: column.text,
  route: column.text,
  start_date: column.text,
  end_date: column.text,
  egg_withdrawal_days: column.integer,
  meat_withdrawal_days: column.integer,
  egg_withdrawal_end: column.text,
  meat_withdrawal_end: column.text,
  withdrawal_consultation_id: column.text,
  status: column.text,
  change_reason: column.text,
  recorded_at: column.text,
  received_at: column.text,
  created_by: column.text,
  created_at: column.text,
}, { indexes: { batch: ['batch_id'] } });

const treatment_doses = new Table({
  farm_id: column.text,
  task_id: column.text,
  treatment_id: column.text,
  batch_id: column.text,
  house_id: column.text,
  medicine_id: column.text,
  lot_id: column.text,
  birds_treated: column.integer,
  quantity: column.real,
  given_by: column.text,
  given_at: column.text,
  egg_withdrawal_end: column.text,
  meat_withdrawal_end: column.text,
  review_flags: column.text,
  recorded_at: column.text,
  received_at: column.text,
  corrects_id: column.text,
  correction_reason: column.text,
  created_by: column.text,
  created_at: column.text,
}, { indexes: { batch: ['batch_id', 'given_at'], corrects: ['corrects_id'] } });

const medicine_movements = new Table({
  farm_id: column.text,
  lot_id: column.text,
  type: column.text,
  quantity: column.real,
  treatment_dose_id: column.text,
  reason: column.text,
  approval_status: column.text,
    review_flags: column.text,
  recorded_at: column.text,
  received_at: column.text,
  corrects_id: column.text,
  correction_reason: column.text,
  created_by: column.text,
  created_at: column.text,
});

const prior_vaccinations = new Table({
  farm_id: column.text,
  batch_id: column.text,
  medicine_id: column.text,
  batch_plan_rule_id: column.text,
  given_on: column.text,
  recorded_at: column.text,
  received_at: column.text,
  created_by: column.text,
  created_at: column.text,
});

const feed_types = new Table({
  farm_id: column.text,
  name: column.text,
  stage: column.text,
  bag_weight_kg: column.real,
  created_by: column.text,
  created_at: column.text,
});

const feed_movements = new Table(
  {
    farm_id: column.text,
    feed_type_id: column.text,
    type: column.text,
    kg: column.real,
    bags: column.real,
    expiry_date: column.text,
    batch_id: column.text,
    house_id: column.text,
    move_date: column.text,
    reason: column.text,
    approval_status: column.text,
    review_flags: column.text,
    recorded_at: column.text,
    received_at: column.text,
    corrects_id: column.text,
    correction_reason: column.text,
    created_by: column.text,
    created_at: column.text,
  },
  { indexes: { newest: ['farm_id', 'recorded_at'], feed: ['feed_type_id'], corrects: ['corrects_id'] } },
);

const alert_rules = new Table({
  farm_id: column.text,
  metric: column.text,
  is_on: column.integer,
  threshold: column.real,
  recipients: column.text,
  escalate: column.integer,
  created_at: column.text,
});

const alerts = new Table({
  farm_id: column.text,
  metric: column.text,
  event_key: column.text,
  params: column.text,
  batch_id: column.text,
  house_id: column.text,
  subject_id: column.text,
  raised_at: column.text,
  escalated_at: column.text,
  acted_at: column.text,
  acted_by: column.text,
  resolved_at: column.text,
  is_recent: column.integer,
});

const notifications = new Table({
  farm_id: column.text,
  user_id: column.text,
  alert_id: column.text,
  kind: column.text,
  metric: column.text,
  params: column.text,
  house_id: column.text,
  created_at: column.text,
  send_after: column.text,
  tries: column.integer,
  sent_at: column.text,
  read_at: column.text,
  closed_at: column.text,
  is_recent: column.integer,
});

const careEvent = {
  cancelled: column.integer,
  review_flags: column.text,
  recorded_at: column.text,
  received_at: column.text,
  corrects_id: column.text,
  correction_reason: column.text,
  is_recent: column.integer,
  created_by: column.text,
  created_at: column.text,
};
const cleaning_records = new Table({
  farm_id: column.text,
  house_id: column.text,
  cleaned_on: column.text,
  checklist: column.text,
  product: column.text,
  dilution: column.text,
  done_by: column.text,
  remarks: column.text,
  ...careEvent,
}, { indexes: { newest: ['farm_id', 'recorded_at'], corrects: ['corrects_id'] } });

const manure_records = new Table({
  farm_id: column.text,
  house_id: column.text,
  batch_id: column.text,
  removed_on: column.text,
  quantity: column.real,
  unit: column.text,
  storage: column.text,
  destination: column.text,
  ...careEvent,
}, { indexes: { newest: ['farm_id', 'recorded_at'], corrects: ['corrects_id'] } });

const litter_records = new Table({
  farm_id: column.text,
  house_id: column.text,
  batch_id: column.text,
  action: column.text,
  material: column.text,
  condition: column.text,
  done_on: column.text,
  ...careEvent,
}, { indexes: { newest: ['farm_id', 'recorded_at'], corrects: ['corrects_id'] } });

const visitors = new Table({
  farm_id: column.text,
  name: column.text,
  purpose: column.text,
  recent_poultry_contact: column.integer,
  entered_at: column.text,
  house_ids: column.text,
  ...careEvent,
}, { indexes: { newest: ['farm_id', 'recorded_at'], corrects: ['corrects_id'] } });

const approvals = new Table({
  farm_id: column.text,
  action_type: column.text,
  target_table: column.text,
  target_id: column.text,
  payload: column.text,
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
const record_reviews = new Table({ farm_id: column.text, record_id: column.text, note: column.text, created_by: column.text, created_at: column.text }, { indexes: { record: ['record_id'] } });
// What the egg store, each feed and each medicine lot hold, as the server last counted them. A device adds what
// it recorded itself and has not uploaded yet: those rows have no received_at.
const stock_balances = new Table({
  farm_id: column.text, kind: column.text, item_id: column.text, available: column.real, on_hold: column.real, updated_at: column.text,
});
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
  record_reviews,
  batches,
  batch_placements,
  bird_movements,
  daily_checks,
  egg_collections,
  egg_movements,
  tasks,
  attachments,
  breed_targets,
  medicines,
  medicine_lots,
  vet_contacts,
  vet_consultations,
  plan_templates,
  plan_rules,
  batch_plans,
  batch_plan_rules,
  weight_samples,
  treatments,
  treatment_doses,
  medicine_movements,
  prior_vaccinations,
  feed_types,
  feed_movements,
  alert_rules,
  alerts,
  notifications,
  cleaning_records,
  manure_records,
  litter_records,
  visitors,
  approvals,
  stock_balances,
  sync_rejections,
  local_rejections,
});

export type Database = (typeof AppSchema)['types'];
export type FarmRow = Database['farms'];
export type HouseRow = Database['houses'];
export type BatchRow = Database['batches'];
export type PlacementRow = Database['batch_placements'];
export type MovementRow = Database['bird_movements'];
export type CheckRow = Database['daily_checks'];
export type CollectionRow = Database['egg_collections'];
export type EggMovementRow = Database['egg_movements'];
export type TaskRow = Database['tasks'];
export type AttachmentRow = Database['attachments'];
export type TargetRow = Database['breed_targets'];
export type MedicineRow = Database['medicines'];
export type LotRow = Database['medicine_lots'];
export type VetRow = Database['vet_contacts'];
export type ConsultationRow = Database['vet_consultations'];
export type TemplateRow = Database['plan_templates'];
export type RuleRow = Database['plan_rules'];
export type PlanItemRow = Database['batch_plan_rules'];
export type WeightRow = Database['weight_samples'];
export type TreatmentRow = Database['treatments'];
export type DoseRow = Database['treatment_doses'];
export type MemberRow = Database['farm_members'];
export type AssignmentRow = Database['house_assignments'];
export type ApprovalRow = Database['approvals'];
export type RejectionRow = Database['sync_rejections'];
export type FeedTypeRow = Database['feed_types'];
export type FeedMovementRow = Database['feed_movements'];
export type AlertRuleRow = Database['alert_rules'];
export type AlertRow = Database['alerts'];
export type NotificationRow = Database['notifications'];
export type CleaningRow = Database['cleaning_records'];
export type ManureRow = Database['manure_records'];
export type LitterRow = Database['litter_records'];
export type VisitorRow = Database['visitors'];
