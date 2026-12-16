import { ChevronRight, CircleCheck, Egg, Phone, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { NumberPad } from '@/components/number-pad';
import { Button, Card, Empty, Field, Input, Page, Segmented } from '@/components/ui';
import { recordMovement } from '@/data/actions';
import { useFarm } from '@/data/farm';
import { useDailyDeaths, useHouses } from '@/data/queries';
import { useSession } from '@/data/session';
import { ageOf } from '@/domain/dates';
import type { MovementType } from '@/domain/live-count';
import { isHighDeaths } from '@/domain/settings';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';
import { Back } from './houses';

const CAUSES = ['unknown', 'weak', 'illness', 'injury', 'heat', 'predator'];
const DESTINATIONS = ['sold', 'given', 'own'];

export function ChooseHouse() {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const { data, isLoading } = useHouses();
  const houses = data.filter((h) => h.batch_id);
  if (houses.length === 1) return <Navigate to={`/record/${houses[0]!.id}`} replace />;
  return (
    <Page title={t('record.choose')}>
      {!isLoading && !houses.length && (
        <Empty icon={<Egg />} title={farm.can('house.manage') ? t('batches.none') : t('home.noAssigned')}>
          {farm.can('house.manage') ? t('batches.noneText') : t('home.noAssignedText')}
        </Empty>
      )}
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {houses.map((h) => (
          <li key={h.id}>
            <Link to={`/record/${h.id}`} className="flex min-h-24 items-center gap-4 rounded-2xl border bg-card p-5 transition hover:border-ring">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-xl font-bold">{h.name}</span>
                <span className="text-soft">{h.batch_code}</span>
              </span>
              <span className="num font-display text-2xl font-bold">{format.number(h.live)}</span>
              <ChevronRight className="size-5 text-soft" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}

export function Record() {
  const { t } = useTranslation();
  const { houseId = '' } = useParams();
  const [params] = useSearchParams();
  const format = useFormat();
  const farm = useFarm();
  const { db } = useSession();
  const { data: houses, isLoading } = useHouses();
  const house = houses.find((h) => h.id === houseId);
  const days = useDailyDeaths(8, { houseId, batchId: house?.batch_id ?? undefined });
  const types: MovementType[] = farm.can('house.manage') ? ['died', 'culled', 'removed', 'adjusted_down', 'adjusted_up'] : ['died', 'culled'];
  const asked = params.get('type') as MovementType;
  const [type, setType] = useState<MovementType>(types.includes(asked) ? asked : 'died');
  const [value, setValue] = useState('');
  const [cause, setCause] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ type: MovementType; quantity: number; high: boolean } | null>(null);

  if (isLoading) return null;
  if (!house?.batch_id) return <Page title={t('record.title')} back={<Back to="/record" />}><p className="text-soft">{t('record.noBatch')}</p></Page>;

  const quantity = Number(value || 0);
  const adjusting = type === 'adjusted_up' || type === 'adjusted_down';
  const overCapacity = type === 'adjusted_up' && house.live + quantity > house.capacity!;
  const after = house.live + (type === 'adjusted_up' ? quantity : -quantity);
  const options = type === 'removed' ? DESTINATIONS : CAUSES;
  const ready = quantity > 0 && (!adjusting || reason.trim().length > 0);

  async function save() {
    if (!ready || busy || !house?.batch_id) return;
    setBusy(true);
    const before = days.at(-1)!.deaths;
    const high = type === 'died' && isHighDeaths(
      {
        deathsToday: before + quantity,
        birdsAtStartOfDay: house.live + before,
        dailyAverage: days.slice(0, 7).reduce((s, d) => s + d.deaths, 0) / 7,
      },
      farm.settings,
    );
    await recordMovement(db, { farmId: farm.id, userId: farm.userId, today: farm.today }, {
      batch_id: house.batch_id, house_id: house.id, type, quantity,
      cause: adjusting ? undefined : cause || undefined,
      reason: adjusting ? reason.trim() : undefined,
    });
    setBusy(false);
    setSaved({ type, quantity, high });
    setValue('');
    setCause('');
    setReason('');
  }

  if (saved) {
    return (
      <div className="mx-auto grid w-full max-w-lg gap-5 px-4 py-8 sm:py-14">
        {saved.high && (
          <section role="alert" className="grid gap-3 rounded-3xl bg-danger-tint p-5 text-danger">
            <h2 className="flex items-center gap-2 text-xl font-bold"><TriangleAlert className="size-6" aria-hidden />{t('record.highTitle')}</h2>
            <p>{t('record.highText', { count: days.at(-1)!.deaths, house: house.name })}</p>
            {farm.settings.alert_phone && (
              <a href={`tel:${farm.settings.alert_phone}`} className="inline-flex h-14 items-center justify-center gap-2 rounded-xl bg-danger text-lg font-bold text-card">
                <Phone className="size-5" aria-hidden />{t('record.call')}
              </a>
            )}
          </section>
        )}
        <Card className="grid justify-items-center gap-3 py-8 text-center">
          <CircleCheck className="size-16 text-brand" aria-hidden />
          <h1 className="text-2xl font-bold">{t('record.savedHere')}</h1>
          <p className="text-soft" role="status">
            {t('record.savedText', { what: `${t(`record.${saved.type}`)} ${saved.quantity}`, house: house.name, live: format.number(house.live) })}
          </p>
        </Card>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" size="lg" onClick={() => setSaved(null)}>{t('record.another')}</Button>
          <Button size="lg" asChild><Link to="/">{t('record.backHome')}</Link></Button>
        </div>
      </div>
    );
  }

  const extra = adjusting ? (
        <Field label={t('record.reason')} hint={overCapacity ? t('batches.overBy', { after, capacity: house.capacity }) : undefined}>
          {(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
  ) : (
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-sm font-semibold">
          {t(type === 'removed' ? 'record.destination' : 'record.cause')} <span className="font-normal text-soft">({t('common.optional')})</span>
        </legend>
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:px-0">
          {options.map((c) => (
            <button key={c} type="button" aria-pressed={cause === c} onClick={() => setCause(cause === c ? '' : c)}
              className="min-h-11 shrink-0 rounded-full border bg-card px-4 font-medium transition aria-pressed:border-brand aria-pressed:bg-brand-tint aria-pressed:text-brand">
              {t(`record.${type === 'removed' ? 'destinations' : 'causes'}.${c}`)}
            </button>
          ))}
        </div>
      </fieldset>
  );

  return (
    <Page
      back={<Back to="/" />}
      title={house.name}
      subtitle={<span className="num">{house.batch_code} · {t('batches.weeks', { count: ageOf(house.hatch_date!, farm.today).weeks })} · {t('record.nowAlive', { count: house.live })}</span>}
    >
      <form className="grid max-w-4xl grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-2 lg:gap-8" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid min-w-0 grid-cols-1 content-start gap-3 sm:gap-5">
          <Segmented label={t('record.type')} value={type} onChange={(v) => { setType(v); setCause(''); }}
            options={types.map((v) => ({ value: v, label: t(`record.${v}`) }))} />
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-shell px-5 py-3 text-shell-ink lg:block lg:py-5 lg:text-center" aria-live="polite">
            <p className={cn('num font-display text-5xl leading-none lg:text-7xl font-bold', !value && 'opacity-35')} data-testid="quantity">{format.number(quantity)}</p>
            <p className="text-sm text-shell-soft lg:mt-2">{quantity ? t('record.after', { count: after }) : t('record.enter')}</p>
          </div>
          {after < 0 && <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('record.exceeds', { count: house.live })}</p>}
          <div className={cn(!adjusting && 'hidden lg:block')}>{extra}</div>
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-3 md:gap-5">
          <NumberPad value={value} onChange={setValue} />
          {/* Optional, so on small phones the keypad comes first. */}
          {!adjusting && <div className="lg:hidden">{extra}</div>}
          {/* On a phone this bar stands where the menu is on other screens. */}
          <div className="sticky bottom-0 -mx-4 bg-bg px-4 pt-2 pb-[max(.75rem,env(safe-area-inset-bottom))] md:static md:m-0 md:p-0">
            <Button type="submit" size="lg" variant="yolk" busy={busy} disabled={!ready} className="w-full">
              {quantity ? t('record.save', { count: quantity }) : t('record.enter')}
            </Button>
          </div>
        </div>
      </form>
    </Page>
  );
}
