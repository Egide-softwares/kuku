import { ChevronRight, Egg, SprayCan } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { useHouseBatch } from '@/components/batch-picker';
import { Back } from '@/components/back';
import { HouseCard } from '@/components/house-card';
import { NumberPad } from '@/components/number-pad';
import { CAUSES, Chips, DESTINATIONS, SaveBar, SavedScreen, useHighDeaths } from '@/components/recording';
import { Button, Empty, Field, Input, Page, Segmented } from '@/components/ui';
import { DayField, useDay } from '@/components/when';
import { recordMovement } from '@/data/actions';
import { useFarm } from '@/data/farm';
import { useHouses } from '@/data/queries';
import { useSession } from '@/data/session';
import { ageOf } from '@/domain/dates';
import type { MovementType } from '@/domain/live-count';
import { useFormat } from '@/lib/format';
import { cn } from '@/lib/utils';

export function ChooseHouse() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { data, isLoading } = useHouses();
  const houses = data.filter((h) => h.batch_id);
  return (
    <Page title={t('record.choose')}>
      {!isLoading && !houses.length && (
        <Empty icon={<Egg />} title={farm.can('house.manage') ? t('batches.none') : t('home.noAssigned')}>
          {farm.can('house.manage') ? t('batches.noneText') : t('home.noAssignedText')}
        </Empty>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{houses.map((h) => <HouseCard key={h.id} house={h} />)}</div>
      {data.length > 0 && (
        <Link to="/care" className="flex min-h-16 items-center gap-3 rounded-2xl border bg-card px-4 py-3 transition hover:border-ring">
          <SprayCan className="size-6 shrink-0 text-brand" aria-hidden />
          <span className="min-w-0 flex-1"><span className="block font-semibold">{t('care.title')}</span><span className="block text-sm text-soft">{t('care.entry')}</span></span>
          <ChevronRight className="size-5 shrink-0 text-soft" aria-hidden />
        </Link>
      )}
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
  const { house, picker, isLoading } = useHouseBatch(houseId);
  const when = useDay(house?.placed_on);
  const deaths = useHighDeaths(house, when.day);
  const types: MovementType[] = farm.can('house.manage') ? ['died', 'culled', 'removed', 'adjusted_down', 'adjusted_up'] : ['died', 'culled'];
  const asked = params.get('type') as MovementType;
  const [type, setType] = useState<MovementType>(types.includes(asked) ? asked : 'died');
  const [value, setValue] = useState('');
  const [cause, setCause] = useState('');
  const [reason, setReason] = useState('');
  const [weight, setWeight] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ type: MovementType; quantity: number; high: boolean; deaths: number; day: string } | null>(null);

  if (isLoading) return null;
  if (!house?.batch_id) return <Page title={t('record.title')} back={<Back to="/record" />}><p className="text-soft">{t('record.noBatch')}</p></Page>;

  const quantity = Number(value || 0);
  const adjusting = type === 'adjusted_up' || type === 'adjusted_down';
  const overCapacity = type === 'adjusted_up' && house.live + quantity > house.capacity!;
  const after = house.live + (type === 'adjusted_up' ? quantity : -quantity);
  const options = type === 'removed' ? DESTINATIONS : CAUSES;
  const day = adjusting ? farm.today : when.day; // what was counted is there now
  // Birds sold by weight: the total, from the scale.
  const selling = type === 'removed' && cause === 'sold';
  const kg = selling && Number(weight) > 0 ? Number(weight) : undefined;
  const ready = quantity > 0 && (adjusting || when.valid) && (!adjusting || reason.trim().length > 0);

  async function save() {
    if (!ready || busy || !house?.batch_id) return;
    setBusy(true);
    const high = type === 'died' && deaths.wouldBeHigh(quantity);
    await recordMovement(db, { farmId: farm.id, userId: farm.userId, ...(adjusting ? { today: farm.today } : when.when) }, {
      batch_id: house.batch_id, house_id: house.id, type, quantity,
      cause: adjusting ? undefined : cause || undefined,
      reason: adjusting ? reason.trim() : undefined,
      weight_kg: kg,
    });
    setBusy(false);
    setSaved({ type, quantity, high, deaths: deaths.today + quantity, day });
    when.today();
    setValue('');
    setCause('');
    setReason('');
    setWeight('');
  }

  if (saved) {
    return (
      <SavedScreen high={saved.high ? { deaths: saved.deaths, house: house.name!, day: saved.day } : undefined}
        text={t('record.savedText', { what: `${t(`record.${saved.type}`)} ${saved.quantity}`, house: house.name, live: format.number(house.live) })}>
        <Button variant="outline" size="lg" onClick={() => setSaved(null)}>{t('record.another')}</Button>
      </SavedScreen>
    );
  }

  const extra = adjusting ? (
        <Field label={t('record.reason')} hint={overCapacity ? t('batches.overBy', { after, capacity: house.capacity }) : undefined}>
          {(p) => <Input {...p} value={reason} onChange={(e) => setReason(e.target.value)} />}
        </Field>
  ) : (
        <Chips label={<>{t(type === 'removed' ? 'record.destination' : 'record.cause')} <span className="font-normal text-soft">({t('common.optional')})</span></>}
          value={cause} onChange={setCause}
          options={options.map((c) => ({ value: c, label: t(`record.${type === 'removed' ? 'destinations' : 'causes'}.${c}`) }))} />
  );
  const soldWeight = selling && (
        <Field label={`${t('record.soldWeight')} (${t('common.optional')})`}
          hint={kg && quantity ? t('record.perBird', { kg: format.fixed(kg / quantity, 2) }) : t('record.soldWeightHint')}>
          {(p) => <Input {...p} type="number" inputMode="decimal" min={0.1} step={0.1} value={weight} onChange={(e) => setWeight(e.target.value)} />}
        </Field>
  );

  return (
    <Page
      back={<Back to="/" />}
      title={house.name}
      subtitle={<span className="num">{house.batch_code} · {t('batches.weeks', { count: ageOf(house.hatch_date!, farm.today).weeks })} · {t('record.nowAlive', { count: house.live })}</span>}
    >
      <form className="grid max-w-4xl grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-2 lg:gap-8" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid min-w-0 grid-cols-1 content-start gap-3 sm:gap-5">
          {picker}
          <Segmented label={t('record.type')} value={type} onChange={(v) => { setType(v); setCause(''); }}
            options={types.map((v) => ({ value: v, label: t(`record.${v}`) }))} />
          <div className="flex items-center justify-between gap-4 rounded-2xl bg-shell px-5 py-3 text-shell-ink lg:block lg:py-5 lg:text-center" aria-live="polite">
            <p className={cn('num font-display text-5xl leading-none lg:text-7xl font-bold', !value && 'opacity-35')} data-testid="quantity">{format.number(quantity)}</p>
            <p className="text-sm text-shell-soft lg:mt-2">{quantity ? t('record.after', { count: after }) : t('record.enter')}</p>
          </div>
          {after < 0 && <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('record.exceeds', { count: house.live })}</p>}
          <div className={cn('grid grid-cols-1 gap-5', !adjusting && 'hidden lg:grid')}>{extra}{soldWeight}{!adjusting && <DayField value={when} />}</div>
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-3 md:gap-5">
          <NumberPad value={value} onChange={setValue} />
          {/* Optional, so on small phones the keypad comes first. */}
          {!adjusting && <div className="grid grid-cols-1 gap-4 lg:hidden">{extra}{soldWeight}<DayField value={when} /></div>}
          <SaveBar busy={busy} disabled={!ready}>{quantity ? t('record.save', { count: quantity }) : t('record.enter')}{quantity > 0 && day < farm.today && ` · ${format.shortDate(day)}`}</SaveBar>
        </div>
      </form>
    </Page>
  );
}
