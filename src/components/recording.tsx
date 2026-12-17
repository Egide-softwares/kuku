import { Camera, CircleCheck, Minus, Phone, Plus, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { useFarm } from '@/data/farm';
import { usePhoto } from '@/data/photos';
import { useDailyDeaths, usePhotosOf, type HouseView } from '@/data/queries';
import type { AttachmentRow } from '@/data/schema';
import { isHighDeaths } from '@/domain/settings';
import { useFormat } from '@/lib/format';
import { dropPhoto, savePhoto, shrink } from '@/lib/photos';
import { cn } from '@/lib/utils';
import { Button, Card, Input } from './ui';

export const CAUSES = ['unknown', 'weak', 'illness', 'injury', 'heat', 'predator'];
export const DESTINATIONS = ['sold', 'given', 'own'];

/** "12.5" or "12,5" as a number. Nothing entered is undefined, anything else unreadable is NaN. */
export function toNumber(text: string): number | undefined {
  const clean = text.trim().replace(',', '.');
  if (!clean) return undefined;
  return /^\d*\.?\d+$/.test(clean) ? Number(clean) : NaN;
}

/** One tap to choose, another to clear. */
export function Chips({ label, options, value, onChange }: {
  label: ReactNode;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 text-sm font-semibold">{label}</legend>
      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:mx-0 lg:flex-wrap lg:px-0">
        {options.map((o) => (
          <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(value === o.value ? '' : o.value)}
            className="min-h-11 shrink-0 rounded-full border bg-card px-4 font-medium transition aria-pressed:border-brand aria-pressed:bg-brand-tint aria-pressed:text-link">
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** A count with large minus and plus keys. Empty means nobody counted yet, which is not the same as zero. */
export function CountField({ id, value, onChange, label }: { id: string; value: string; onChange: (value: string) => void; label: string }) {
  const { t } = useTranslation();
  const step = (by: number) => onChange(String(Math.max(0, Number(value || 0) + by)));
  const key = 'grid size-14 shrink-0 place-items-center rounded-xl border bg-card transition hover:bg-sunken active:scale-95 disabled:opacity-40';
  return (
    <div className="flex touch-manipulation gap-2">
      <button type="button" className={key} onClick={() => step(-1)} disabled={!Number(value)} aria-label={t('recording.less', { what: label })}><Minus className="size-6" /></button>
      <Input id={id} inputMode="numeric" autoComplete="off" placeholder="–" value={value} maxLength={6}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').replace(/^0+(?=\d)/, ''))}
        className="num h-14 min-w-0 text-center font-display text-2xl font-bold" />
      <button type="button" className={key} onClick={() => step(1)} aria-label={t('recording.more', { what: label })}><Plus className="size-6" /></button>
    </div>
  );
}

/** A measured amount with its unit inside the field. */
export function AmountInput({ unit, className, ...props }: ComponentProps<'input'> & { unit: string }) {
  return (
    <div className="relative">
      <Input inputMode="decimal" autoComplete="off" maxLength={9} className={cn('num h-14 pr-12 text-xl font-bold', className)} {...props} />
      <span className="pointer-events-none absolute inset-y-0 right-4 grid place-items-center text-soft" aria-hidden>{unit}</span>
    </div>
  );
}

/** Whether this many more deaths would pass the farm's warning level. */
export function useHighDeaths(house: HouseView | undefined, day?: string) {
  const farm = useFarm();
  // Always enough days for the earliest day a record can be about.
  const all = useDailyDeaths(15, { houseId: house?.id, batchId: house?.batch_id ?? undefined });
  const days = day ? all.filter((d) => d.date <= day).slice(-8) : all.slice(-8);
  const today = days.at(-1)!.value;
  return {
    today,
    wouldBeHigh: (more: number) => more > 0 && isHighDeaths(
      {
        deathsToday: today + more,
        birdsAtStartOfDay: (house?.live ?? 0) + today,
        dailyAverage: days.slice(0, 7).reduce((s, d) => s + d.value, 0) / 7,
      },
      farm.settings,
    ),
  };
}

/** What the person sees after saving: it is safe on this device, and what to do if many birds died. */
export function SavedScreen({ text, high, notice, children }: { text: ReactNode; high?: { deaths: number; house: string; day: string }; notice?: ReactNode; children: ReactNode }) {
  const { t } = useTranslation();
  const farm = useFarm();
  const format = useFormat();
  const past = !!high && high.day < farm.today;
  return (
    <div className="mx-auto grid w-full max-w-lg grid-cols-1 gap-5 px-4 py-8 sm:py-14">
      {high && (
        <section role="alert" className="grid gap-3 rounded-3xl bg-danger-tint p-5 text-danger">
          <h2 className="flex items-center gap-2 text-xl font-bold"><TriangleAlert className="size-6" aria-hidden />{past ? t('record.highTitleOn', { date: format.shortDate(high.day) }) : t('record.highTitle')}</h2>
          <p>{t(past ? 'record.highTextOn' : 'record.highText', { count: high.deaths, house: high.house, date: format.shortDate(high.day) })}</p>
          {farm.settings.alert_phone && (
            <a href={`tel:${farm.settings.alert_phone}`} className="inline-flex h-14 items-center justify-center gap-2 rounded-xl bg-danger text-lg font-bold text-card">
              <Phone className="size-5" aria-hidden />{t('record.call')}
            </a>
          )}
        </section>
      )}
      {notice}
      <Card className="grid justify-items-center gap-3 py-8 text-center">
        <CircleCheck className="size-16 text-brand" aria-hidden />
        <h1 className="text-2xl font-bold">{t('record.savedHere')}</h1>
        <p className="text-soft" role="status">{text}</p>
      </Card>
      <div className="grid grid-cols-2 gap-3">
        {children}
        <Button size="lg" asChild><Link to="/">{t('record.backHome')}</Link></Button>
      </div>
    </div>
  );
}

/** The Save button, always in reach: on a phone it stands where the menu is on other screens. It sticks within its parent, so put it directly in the form. */
export function SaveBar({ children, className, ...props }: ComponentProps<typeof Button>) {
  return (
    <div className={cn('sticky bottom-0 z-10 -mx-4 bg-bg px-4 pt-2 pb-[max(.75rem,env(safe-area-inset-bottom))] md:static md:m-0 md:p-0', className)}>
      <Button type="submit" size="lg" variant="yolk" className="w-full" {...props}>{children}</Button>
    </div>
  );
}

interface PhotoDraft {
  id: string;
  picture: Blob;
}

/** Pictures chosen in a form. While busy, one is still being made smaller: saving then would leave it out. keep() stores them on this device, and has to happen before their record is saved. */
export function usePhotoDrafts() {
  const { t } = useTranslation();
  const farm = useFarm();
  const [photos, setPhotos] = useState<PhotoDraft[]>([]);
  const [working, setWorking] = useState(0);
  return {
    busy: working > 0,
    ids: photos.map((p) => p.id),
    keep: async () => {
      for (const p of photos) await savePhoto(farm.userId, p.id, p.picture);
    },
    drop: async () => {
      for (const p of photos) await dropPhoto(farm.userId, p.id).catch(() => undefined);
    },
    picker: (
      <PhotoPicker photos={photos} onRemove={(id) => setPhotos((all) => all.filter((p) => p.id !== id))}
        onAdd={async (file) => {
          setWorking((n) => n + 1);
          try {
            const picture = await shrink(file);
            setPhotos((all) => [...all, { id: crypto.randomUUID(), picture }]);
          } catch {
            toast.error(t('recording.photoBad'));
          }
          setWorking((n) => n - 1);
        }} />
    ),
  };
}

function PhotoPicker({ photos, onAdd, onRemove }: { photos: PhotoDraft[]; onAdd: (file: File) => void | Promise<void>; onRemove: (id: string) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap gap-3">
      {photos.map((p) => (
        <div key={p.id} className="relative">
          <DraftImage picture={p.picture} />
          <button type="button" onClick={() => onRemove(p.id)} aria-label={t('recording.removePhoto')}
            className="absolute -top-2 -right-2 grid size-9 place-items-center rounded-full border bg-card text-soft shadow-sm">
            <X className="size-4" />
          </button>
        </div>
      ))}
      <label className="grid size-20 cursor-pointer place-items-center rounded-xl border border-dashed bg-card text-sm font-semibold text-soft transition focus-within:outline-2 focus-within:outline-ring hover:bg-sunken">
        <span className="grid justify-items-center gap-1"><Camera className="size-6" aria-hidden />{t('recording.photo')}</span>
        <input type="file" accept="image/*" className="sr-only" onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void onAdd(file);
        }} />
      </label>
    </div>
  );
}

function DraftImage({ picture }: { picture: Blob }) {
  const url = useMemo(() => URL.createObjectURL(picture), [picture]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return <img src={url} alt="" className="size-20 rounded-xl object-cover" />;
}

export function Photos({ linkedId }: { linkedId: string }) {
  const { data } = usePhotosOf(linkedId);
  if (!data.length) return null;
  return <div className="mt-2 flex flex-wrap gap-2">{data.map((a) => <Photo key={a.id} attachment={a} />)}</div>;
}

function Photo({ attachment }: { attachment: AttachmentRow }) {
  const { t } = useTranslation();
  const url = usePhoto(attachment);
  if (!url) return <span className="grid size-20 place-items-center rounded-xl bg-sunken p-1 text-center text-xs text-soft">{t(attachment.upload_status === 'uploaded' ? 'recording.photoOffline' : 'recording.photoWaiting')}</span>;
  return <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={t('recording.photo')} data-testid="photo" className="size-20 rounded-xl object-cover" /></a>;
}
