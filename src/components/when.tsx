import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFarm } from '@/data/farm';
import { addDays, clockOf, farmDate, momentOn, NOON } from '@/domain/dates';
import { useFormat } from '@/lib/format';
import { Field, Input, Segmented } from './ui';

/** The server takes records of today and the 7 days before it. See app.day_of(). */
const DAYS_BACK = 7;

/**
 * The day a record is about: today, unless the person picks an earlier one. `earliest` is a day before which it
 * cannot have happened, such as the day the birds came in.
 */
export function useDay(earliest?: string | null) {
  const farm = useFarm();
  const [kind, setKind] = useState<'today' | 'yesterday' | 'other'>('today');
  const [date, setDate] = useState('');
  const limit = addDays(farm.today, -DAYS_BACK);
  const min = earliest && earliest > limit ? earliest : limit;
  const yesterday = addDays(farm.today, -1);
  const day = kind === 'today' ? farm.today : kind === 'yesterday' ? yesterday : date;
  const valid = day >= min && day <= farm.today;
  const past = valid && day < farm.today;
  return useMemo(() => ({
    /** Today until a right day is picked, so that everything on the screen has a day to show. */
    day: valid ? day : farm.today,
    valid, past, min, kind, date, setKind, setDate,
    today: () => setKind('today'),
    /** What the functions in actions.ts need to know. Nobody gave a time, so an earlier day gets noon. */
    when: { today: valid ? day : farm.today, at: past ? momentOn(day, NOON, farm.time_zone) : undefined },
  }), [valid, past, day, min, kind, date, farm.today, farm.time_zone]);
}
export type Day = ReturnType<typeof useDay>;

/** Asks for the day. Birds that came in today have no earlier one, so then it asks nothing. */
export function DayField({ value }: { value: Day }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { min, kind, date, valid, setKind, setDate } = value;
  if (min >= farm.today) return null;
  const yesterday = addDays(farm.today, -1);
  const label = t('record.day');
  return (
    <div className="grid grid-cols-1 gap-3" data-testid="day">
      <div className="grid grid-cols-1 gap-1.5">
        <span className="text-sm font-semibold">{label} <span className="font-normal text-soft">({t('common.optional')})</span></span>
        <Segmented label={label} value={kind} onChange={(k) => { setKind(k); if (k === 'other' && !date) setDate([addDays(farm.today, -2), min].sort()[1]!); }}
          options={(['today', 'yesterday', ...(min < yesterday ? ['other' as const] : [])] as const).map((v) => ({ value: v, label: t(v === 'other' ? 'record.otherDay' : `common.${v}`) }))} />
      </div>
      {kind === 'other' && (
        <Field label={t('record.date')} error={valid ? undefined : t('record.dayWrong', { date: format.shortDate(min) })}>
          {(p) => <Input {...p} type="date" required min={min} max={farm.today} value={date} onChange={(e) => setDate(e.target.value)} />}
        </Field>
      )}
    </div>
  );
}

/** When something happened, and when it was written down if that was on a later day. */
export function When({ day, at, recordedAt }: { day?: string | null; at?: string | null; recordedAt: string }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const moment = (m: string) => <>{format.day(m)}, <span className="num">{format.time(m)}</span></>;
  const on = day ?? farmDate(at ?? recordedAt, farm.time_zone);
  if (on === farmDate(recordedAt, farm.time_zone)) return moment(at ?? recordedAt);
  return (
    <>
      {at && clockOf(at, farm.time_zone) !== NOON ? moment(at) : format.day(momentOn(on, NOON, farm.time_zone))}
      {' · '}{t('movement.entered', { when: `${format.day(recordedAt)}, ${format.time(recordedAt)}` })}
    </>
  );
}
