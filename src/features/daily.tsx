import { Flags } from '@/components/flags';
import { CloudUpload, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { Back } from '@/components/back';
import { AmountInput, CAUSES, Chips, CountField, Photos, SaveBar, SavedScreen, toNumber, useHighDeaths, usePhotoDrafts } from '@/components/recording';
import { Badge, Button, Card, Field, Input, Page, Select, Sheet, Textarea } from '@/components/ui';
import { DayField, useDay, When, type Day } from '@/components/when';
import { correctDay, recordDay } from '@/data/actions';
import { useCanCorrect, useFarm } from '@/data/farm';
import { useFeedTypes, useLastFeed } from '@/data/feed';
import { useTargets } from '@/data/health';
import { useChecks, type CheckView, type HouseView } from '@/data/queries';
import { useHouseBatch } from '@/components/batch-picker';
import { useSession } from '@/data/session';
import { addDays, ageOf } from '@/domain/dates';
import { feedTarget, isLittleFeed } from '@/domain/feed';
import { useFormat } from '@/lib/format';

/** Limits the server also holds, so a typing mistake is caught before it is saved. */
const measured = (text: string, min = 0, max = 100_000) => {
  const n = toNumber(text);
  return n === undefined || (n >= min && n <= max);
};

export function DailyRecord() {
  const { t } = useTranslation();
  const { houseId = '' } = useParams();
  const { house, picker, isLoading } = useHouseBatch(houseId);
  const when = useDay(house?.placed_on);
  const { day, past } = when;
  const format = useFormat();
  // An isolation house has a record for each batch inside.
  const { data: houseChecks, isLoading: checking } = useChecks({ houseId, from: day, to: day });
  const checks = houseChecks.filter((c) => c.batch_id === house?.batch_id);
  const [saved, setSaved] = useState<{ died: number; culled: number; high: boolean } | null>(null);
  const deaths = useHighDeaths(house, day);
  // Once shown, the form stays while another day is looked up, with everything typed so far.
  const [opened, setOpened] = useState(false);
  if (!opened && !isLoading && !checking) setOpened(true);

  if (isLoading) return null;
  if (!house?.batch_id) return <Page title={t('daily.title')} back={<Back to="/record" />}><p className="text-soft">{t('record.noBatch')}</p></Page>;
  if (saved) {
    return (
      <SavedScreen high={saved.high ? { deaths: deaths.today, house: house.name!, day } : undefined}
        text={t('daily.savedText', { house: house.name, died: saved.died, culled: saved.culled })}>
        <Button variant="outline" size="lg" onClick={() => setSaved(null)}>{t('daily.view')}</Button>
      </SavedScreen>
    );
  }
  return (
    <Page
      back={<Back to="/" />}
      title={t('daily.title')}
      subtitle={<span className="num">{house.name} · {house.batch_code} · {t('batches.weeks', { count: ageOf(house.hatch_date!, day).weeks })} · {t('record.nowAlive', { count: house.live })}</span>}
    >
      {picker && <div className="max-w-xl">{picker}</div>}
      <div className="max-w-xl"><DayField value={when} /></div>
      {checks.length > 0 && when.valid
        ? <Card className="max-w-2xl"><h2 className="mb-3 text-lg font-bold">{past ? t('daily.doneOn', { date: format.shortDate(day) }) : t('daily.doneToday')}</h2><CheckList checks={checks} /></Card>
        : opened && <DailyForm house={house} when={when} waiting={checking} already={deaths.today} onSaved={(s) => setSaved({ ...s, high: deaths.wouldBeHigh(s.died) })} />}
    </Page>
  );
}

function DailyForm({ house, when, waiting, already, onSaved }: { house: HouseView; when: Day; waiting: boolean; already: number; onSaved: (s: { died: number; culled: number }) => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const [died, setDied] = useState('');
  const [culled, setCulled] = useState('');
  const [cause, setCause] = useState('');
  const [feed, setFeed] = useState('');
  const choice = useFeedChoice(house.id);
  const format = useFormat();
  const { data: targets } = useTargets(house.breed_id);
  const [water, setWater] = useState('');
  const [temp, setTemp] = useState('');
  const [remarks, setRemarks] = useState('');
  const photos = usePhotoDrafts();
  const [busy, setBusy] = useState(false);
  const lost = Number(died || 0) + Number(culled || 0);
  const bad = { feed: !measured(feed), water: !measured(water), temp: !measured(temp, 0, 60) };
  const kg = toNumber(feed);
  const noType = !!kg && choice.missing;
  const target = feedTarget(targets, house.hatch_date!, when.day, house.live);
  const little = !!kg && !!target && when.day > (house.placed_on ?? '') && isLittleFeed(kg, target.least, farm.settings.low_feed_pct);
  const ready = when.valid && !waiting && died !== '' && !bad.feed && !bad.water && !bad.temp && !noType;

  async function save() {
    if (!ready || busy) return;
    setBusy(true);
    try {
      await photos.keep();
      await recordDay(db, { farmId: farm.id, userId: farm.userId, ...when.when }, {
        batch_id: house.batch_id!, house_id: house.id, died: Number(died), culled: Number(culled || 0), cause: lost ? cause || undefined : undefined,
        feed_kg: kg, feed_type_id: kg ? choice.id : undefined, water_l: toNumber(water), temp_c: toNumber(temp), remarks: remarks.trim() || undefined,
        photos: photos.ids,
      });
      onSaved({ died: Number(died), culled: Number(culled || 0) });
    } catch {
      await photos.drop();
      toast.error(t('recording.notSaved'));
      setBusy(false);
    }
  }

  return (
    <form className="grid max-w-4xl grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-6" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Card className="grid grid-cols-1 content-start gap-4">
        <Field label={t('daily.died')} hint={already > 0 ? t(when.past ? 'daily.alreadyOn' : 'daily.already', { count: already, date: format.shortDate(when.day) }) : undefined}>
          {({ id }) => (
            <div className="grid gap-2">
              <CountField id={id} value={died} onChange={setDied} label={t('daily.died')} />
              <Button variant={died === '0' ? 'primary' : 'outline'} aria-pressed={died === '0'} onClick={() => setDied('0')}>{t(already ? 'daily.noMore' : when.past ? 'daily.noneOn' : 'daily.none')}</Button>
            </div>
          )}
        </Field>
        <Field label={t('daily.culled')}>
          {({ id }) => <CountField id={id} value={culled} onChange={setCulled} label={t('daily.culled')} />}
        </Field>
        {lost > 0 && (
          <Chips label={<>{t('record.cause')} <span className="font-normal text-soft">({t('common.optional')})</span></>} value={cause} onChange={setCause}
            options={CAUSES.map((c) => ({ value: c, label: t(`record.causes.${c}`) }))} />
        )}
        {lost > house.live && <p className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('record.exceeds', { count: house.live })}</p>}
      </Card>
      <Card className="grid grid-cols-1 content-start gap-4">
        <Measures {...{ feed, setFeed, water, setWater, temp, setTemp, bad, choice }} />
        {target && (little
          ? <p data-testid="little-feed" className="rounded-xl bg-warn-tint p-3 font-medium text-warn">{t('feed.little', { from: format.number(target.from) })}</p>
          : <p className="-mt-1 text-sm text-soft" data-testid="feed-guide">{t('feed.hint', { birds: format.number(house.live), range: format.range(target.from, target.to, 'kg') })}</p>)}
        <Field label={`${t('daily.remarks')} (${t('common.optional')})`}>
          {(p) => <Textarea {...p} maxLength={2000} className="min-h-20" value={remarks} onChange={(e) => setRemarks(e.target.value)} />}
        </Field>
        {photos.picker}
      </Card>
      <SaveBar className="lg:col-span-2" busy={busy || photos.busy} disabled={!ready}>{t(ready ? 'daily.save' : died === '' ? 'daily.enterDeaths' : noType ? 'feed.choose' : 'daily.checkNumbers')}{ready && when.past && ` · ${format.shortDate(when.day)}`}</SaveBar>
    </form>
  );
}

/** The feed this house ate last, until the person picks another. Nothing to pick on a farm without feed types. */
function useFeedChoice(houseId: string, first?: string | null) {
  const { data: types } = useFeedTypes();
  const last = useLastFeed(houseId);
  const [chosen, choose] = useState(first ?? undefined);
  const id = chosen ?? last ?? (types.length === 1 ? types[0]!.id : undefined);
  return { id, types, choose, missing: types.length > 0 && !id };
}

function Measures({ feed, setFeed, water, setWater, temp, setTemp, bad, choice }: {
  feed: string; setFeed: (v: string) => void; water: string; setWater: (v: string) => void; temp: string; setTemp: (v: string) => void;
  bad: { feed: boolean; water: boolean; temp: boolean }; choice: ReturnType<typeof useFeedChoice>;
}) {
  const { t } = useTranslation();
  const error = (is: boolean) => (is ? t('recording.badNumber') : undefined);
  return (
    <div className="grid grid-cols-2 gap-3">
      <Field label={t('daily.feed')} error={error(bad.feed)}>{(p) => <AmountInput {...p} unit="kg" value={feed} onChange={(e) => setFeed(e.target.value)} />}</Field>
      <Field label={t('daily.water')} error={error(bad.water)}>{(p) => <AmountInput {...p} unit="L" value={water} onChange={(e) => setWater(e.target.value)} />}</Field>
      {choice.types.length > 0 && (
        <Field label={t('feed.which')} className="max-sm:col-span-2 max-sm:order-first">
          {(p) => (
            <Select {...p} className="h-14" value={choice.id ?? ''} onChange={(e) => choice.choose(e.target.value || undefined)}>
              {!choice.id && <option value="">{t('feed.choose')}</option>}
              {choice.types.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label={t('daily.temp')} error={error(bad.temp)}>{(p) => <AmountInput {...p} unit="°C" value={temp} onChange={(e) => setTemp(e.target.value)} />}</Field>
    </div>
  );
}

/** Daily records with what was measured, who did it and any photos. */
export function CheckList({ checks, showDay, showHouse }: { checks: CheckView[]; showDay?: boolean; showHouse?: boolean }) {
  const { t } = useTranslation();
  const format = useFormat();
  const farm = useFarm();
  const canCorrect = useCanCorrect();
  const [editing, setEditing] = useState<CheckView | null>(null);
  return (
    <>
      <ul className="divide-y">
        {checks.map((c) => (
          <li key={c.id} data-testid="daily-check" className="flex gap-3 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {showDay && <span>{c.check_date === farm.today ? t('common.today') : c.check_date === addDays(farm.today, -1) ? t('common.yesterday') : format.shortDate(c.check_date!)}</span>}
                {showHouse && <span>{c.house}</span>}
                <span className="num">{t('daily.losses', { died: c.died, culled: c.culled })}</span>
                {c.corrects_id && <Badge>{t('movement.corrected')}</Badge>}
                {!c.received_at && <Badge tone="warn"><CloudUpload aria-hidden />{t('movement.waiting')}</Badge>}
                <Flags id={c.id} flags={c.review_flags} />
              </p>
              <p className="num text-sm">
                {[
                  c.feed_kg != null && `${t('daily.feedShort')} ${format.number(c.feed_kg)} kg${c.feed ? ` (${c.feed})` : ''}`,
                  c.water_l != null && `${t('daily.waterShort')} ${format.number(c.water_l)} L`,
                  c.temp_c != null && `${format.number(c.temp_c)} °C`,
                ].filter(Boolean).join(' · ') || t('daily.notMeasured')}
              </p>
              {c.remarks && <p className="mt-1 break-words">{c.remarks}</p>}
              <p className="text-sm text-soft"><When day={c.check_date} recordedAt={c.recorded_at!} />{c.person && ` · ${c.person}`}</p>
              <Photos linkedId={c.id} />
            </div>
            {canCorrect(c) && (
              <Button variant="ghost" size="icon" className="text-soft" aria-label={t('daily.correct')} onClick={() => setEditing(c)}><Pencil /></Button>
            )}
          </li>
        ))}
      </ul>
      {editing && <CorrectDaySheet key={editing.id} check={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function CorrectDaySheet({ check, onClose }: { check: CheckView; onClose: () => void }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const text = (n: number | null) => (n == null ? '' : String(n));
  const [feed, setFeed] = useState(text(check.feed_kg));
  const choice = useFeedChoice(check.house_id!, check.feed_type_id);
  const [water, setWater] = useState(text(check.water_l));
  const [temp, setTemp] = useState(text(check.temp_c));
  const [remarks, setRemarks] = useState(check.remarks ?? '');
  const [why, setWhy] = useState('');
  const bad = { feed: !measured(feed), water: !measured(water), temp: !measured(temp, 0, 60) };
  const kg = toNumber(feed);
  const valid = !bad.feed && !bad.water && !bad.temp && !(kg && choice.missing) && why.trim().length > 0;
  return (
    <Sheet open onOpenChange={onClose} title={t('daily.correct')} description={t('daily.correctText')}>
      <form className="grid grid-cols-1 gap-4" onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await correctDay(db, { farmId: farm.id, userId: farm.userId, today: farm.today }, check, {
          feed_kg: kg, feed_type_id: kg ? choice.id : undefined, water_l: toNumber(water), temp_c: toNumber(temp), remarks: remarks.trim() || undefined, why: why.trim(),
        });
        toast.success(t('common.saved'));
        onClose();
      }}>
        <Measures {...{ feed, setFeed, water, setWater, temp, setTemp, bad, choice }} />
        <Field label={t('daily.remarks')}>{(p) => <Textarea {...p} maxLength={2000} className="min-h-20" value={remarks} onChange={(e) => setRemarks(e.target.value)} />}</Field>
        <Field label={t('movement.why')}>{(p) => <Input {...p} value={why} onChange={(e) => setWhy(e.target.value)} />}</Field>
        <Button type="submit" size="lg" disabled={!valid}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}
