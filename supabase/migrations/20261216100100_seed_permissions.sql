-- The role table from the specification, as data. Screens and policies check permissions, never roles.

insert into public.roles (code, name) values
  ('owner', 'Owner'), ('manager', 'Manager'), ('worker', 'Worker'), ('viewer', 'Viewer');

insert into public.permissions (code, description) values
  ('users.manage', 'Manage users, roles and farm settings'),
  ('house.manage', 'Set up houses and breeds, place and move birds'),
  ('house.all', 'See every house, not only assigned ones'),
  ('batch.open', 'Open a batch'),
  ('batch.close.request', 'Ask to close a batch'),
  ('approval.decide', 'Approve or reject requests'),
  ('record.enter', 'Enter daily records'),
  ('record.correct.any', 'Correct any record'),
  ('record.correct.own_same_day', 'Correct own records on the same day'),
  ('feedplan.edit', 'Edit feeding plans'),
  ('feedplan.activate', 'Activate feeding plans'),
  ('medplan.draft', 'Draft medication plans'),
  ('medplan.activate', 'Activate medication plans'),
  ('vet.record', 'Record vet advice'),
  ('treatment.start', 'Start an unscheduled treatment'),
  ('medication.give', 'Mark medication as given'),
  ('withdrawal.shorten', 'Shorten a withdrawal period'),
  ('stock.adjust', 'Adjust stock'),
  ('reports.view', 'View reports'),
  ('audit.view', 'View the audit log');

insert into public.role_permissions (role_code, permission_code)
select 'owner', code from public.permissions;

insert into public.role_permissions (role_code, permission_code)
select 'manager', code from public.permissions
where code not in ('users.manage', 'approval.decide', 'medplan.activate', 'withdrawal.shorten');

insert into public.role_permissions (role_code, permission_code) values
  ('worker', 'record.enter'),
  ('worker', 'record.correct.own_same_day'),
  ('worker', 'medication.give'),
  ('viewer', 'house.all'),
  ('viewer', 'reports.view');
