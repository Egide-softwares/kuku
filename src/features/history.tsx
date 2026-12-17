import { CloudOff, History as Icon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Back } from '@/components/back';
import { FilterBy, ListFilters, MoreButton, useListFilter } from '@/components/list-filters';
import { Button, Card, Empty, Page } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { useBatches, useHouses, usePeople } from '@/data/queries';
import { useOnline } from '@/data/reports';
import { useSession } from '@/data/session';
import { errorText, useFormat } from '@/lib/format';

interface Entry { id: number; user_id: string | null; action: string; table_name: string; old_value: Record<string, unknown> | null; new_value: Record<string, unknown> | null; at: string }

// Fields the server fills in, and ids that mean nothing to a reader.
const HIDDEN = /^(id|farm_id|created_by|created_at|received_at|recorded_at|event_at|is_recent|is_active|sees_all_houses|manages_houses|review_flags|corrects_id|.*_rule_id|payload|target_id|record_id|file_path|is_moved|copied_rule)$/;
const PAGE = 50;
const MOST = 1000;
const KINDS = {
  birds: ['bird_movements', 'daily_checks', 'egg_collections', 'egg_movements', 'weight_samples'],
  batches: ['batches', 'batch_placements', 'houses', 'breeds', 'approvals'],
  health: ['medicines', 'medicine_lots', 'medicine_movements', 'treatments', 'treatment_doses', 'vet_contacts', 'vet_consultations', 'prior_vaccinations', 'plan_templates', 'plan_rules', 'batch_plan_rules'],
  care: ['feed_types', 'feed_movements', 'cleaning_records', 'manure_records', 'litter_records', 'visitors', 'tasks', 'attachments'],
  people: ['farms', 'farm_members', 'farm_invites', 'house_assignments', 'alert_rules', 'alerts', 'sync_rejections'],
};

/** Who changed what. Read from the server: this log never reaches a phone's storage. */
export function History() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { client } = useSession();
  const { data: people } = usePeople();
  const filter = useListFilter(['30', '7', '90', '365', 'all', 'own'], '', PAGE);
  const person = people.find((p) => p.user_id === filter.get('person'))?.user_id;
  const kind = (Object.keys(KINDS) as (keyof typeof KINDS)[]).find((k) => k === filter.get('kind'));
  const { since, until, size } = filter;
  const { data, error, loading, again } = useOnline<Entry[]>([farm.id, person, kind, since, until, size].join('|'), () => {
    let query = client.from('audit_log').select('id, user_id, action, table_name, old_value, new_value, at').eq('farm_id', farm.id);
    if (person) query = query.eq('user_id', person);
    if (kind) query = query.in('table_name', KINDS[kind]);
    if (since) query = query.gte('at', `${since}Z`);
    if (until) query = query.lt('at', `${until}Z`);
    return query.order('at', { ascending: false }).order('id', { ascending: false }).limit(size + 1);
  });
  return (
    <Page back={<Back to="/settings" />} title={t('history.title')} subtitle={<span className="block max-w-2xl">{t('history.text')}</span>}>
      <ListFilters filter={filter} label={t('history.title')} className="max-w-3xl">
        <FilterBy filter={filter} by="person" label={t('history.person')} all={t('history.everyone')} options={people.map((x) => ({ value: x.user_id, label: x.full_name ?? '–' }))} />
        <FilterBy filter={filter} by="kind" label={t('history.kind')} all={t('history.everything')} options={Object.keys(KINDS).map((k) => ({ value: k, label: t(`history.kinds.${k}`) }))} />
      </ListFilters>
      <div className="grid max-w-3xl gap-4" aria-busy={loading}>
        {error ? <Empty icon={<CloudOff />} title={errorText(t, error)} action={<Button onClick={again}>{t('reports.again')}</Button>}>{t('history.online')}</Empty>
          : !data ? <p role="status" className="py-12 text-center text-soft">{t('reports.working')}</p>
          : !data.length ? <Empty icon={<Icon />} title={t(filter.changed ? 'filters.none' : 'history.none')} action={filter.changed && <Button variant="outline" onClick={filter.clear}>{t('filters.clear')}</Button>} />
          : <Card><ul className="divide-y">{data.slice(0, size).map((e) => <Line key={e.id} entry={e} />)}</ul></Card>}
        {!error && data && data.length > size && (size < MOST ? <MoreButton busy={loading} onClick={filter.more} /> : <p className="text-center text-soft">{t('filters.tooMany', { count: MOST })}</p>)}
      </div>
    </Page>
  );
}

function Line({ entry: e }: { entry: Entry }) {
  const { t, i18n } = useTranslation();
  const format = useFormat();
  const { data: people } = usePeople();
  const { data: houses } = useHouses();
  const { data: batches } = useBatches();
  const value = (key: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return '–';
    if (typeof v === 'boolean') return t(v ? 'care.visitors.yes' : 'care.visitors.no');
    const name = people.find((p) => p.user_id === v)?.full_name ?? houses.find((h) => h.id === v)?.name ?? batches.find((b) => b.id === v)?.code;
    if (name) return name;
    if (typeof v === 'object') return Array.isArray(v) ? v.map((x) => value(key, x)).join(', ') : Object.entries(v).map(([k, x]) => `${t(`history.values.${k}`, { defaultValue: words(k) })} ${value(k, x)}`).join(', ');
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v)) return `${format.day(v)}, ${format.time(v)}`;
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v)) return format.date(v);
    if (typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(v)) return '…';
    return typeof v === 'number' ? format.number(v) : typeof v === 'string' && /^[a-z_]+$/.test(v) ? code(key, v) : String(v as string);
  };
  const code = (key: string, v: string) => key === 'metric' ? t(`alerts.rules.${v}`, { defaultValue: v })
    : key.endsWith('_table') || key === 'table_name' ? t(`history.tables.${v}`, { defaultValue: v })
    : t(`history.values.${v}`, { defaultValue: v.replaceAll('_', ' ') });
  const words = (key: string) => t(`history.fields.${key}`, { defaultValue: key.replace(/_(id|on|at)$/, '').replaceAll('_', ' ') });
  const changed = Object.keys(e.new_value ?? {}).filter((k) => !HIDDEN.test(k) && JSON.stringify(e.new_value![k]) !== JSON.stringify(e.old_value?.[k]) && (e.old_value || (e.new_value![k] !== null && e.new_value![k] !== false)));
  // A person's email stays with the owner, on the People page.
  // An id this device has no name for says nothing.
  const fields = changed.filter((k) => k !== 'email' && k !== 'phone' && k !== 'settings' && value(k, e.new_value![k]) !== '…');
  const what = i18n.exists(`history.tables.${e.table_name}`) ? t(`history.tables.${e.table_name}`) : words(e.table_name);
  const corrects = !!e.new_value?.corrects_id;
  const done = i18n.exists(`history.actions.${e.action}`) ? t(`history.actions.${corrects ? 'correct' : e.action}`) : words(e.action);
  return (
    <li data-testid="history-entry" className="grid gap-1 py-3 first:pt-0 last:pb-0">
      <p className="flex flex-wrap justify-between gap-x-3"><span className="font-semibold">{what}: {done}</span><span className="num text-sm text-soft">{format.day(e.at)}, {format.time(e.at)}</span></p>
      {fields.length > 0 && (
        <p className="text-sm break-words">
          {fields.slice(0, 8).map((k, i) => (
            <span key={k}>{i > 0 && ' · '}<span className="text-soft">{words(k)}</span> {e.old_value && <><s className="text-soft">{value(k, e.old_value[k])}</s> </>}<span className="font-medium">{value(k, e.new_value![k])}</span></span>
          ))}
        </p>
      )}
      <p className="text-sm text-soft">{e.user_id ? (people.find((p) => p.user_id === e.user_id)?.full_name ?? t('history.former')) : t('history.server')}</p>
    </li>
  );
}
