import { Delete } from 'lucide-react';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

const MAX_DIGITS = 6;

/** Big keys for gloved or wet hands. A keyboard works too. */
export function NumberPad({ value, onChange, keepZeros }: {
  value: string;
  onChange: (value: string) => void;
  /** A PIN may start with 0, a count may not. */
  keepZeros?: boolean;
}) {
  const { t } = useTranslation();
  const press = (key: string) => {
    if (key === 'back') onChange(value.slice(0, -1));
    else if (value.length < MAX_DIGITS) onChange(keepZeros ? value + key : (value + key).replace(/^0+(?=\d)/, ''));
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('back');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const key = 'grid h-[clamp(2.75rem,7dvh,4rem)] place-items-center rounded-2xl text-2xl font-bold num transition select-none active:scale-95 sm:h-[4.5rem]';
  return (
    <div className="grid touch-manipulation grid-cols-3 gap-2">
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
        <button key={d} type="button" onClick={() => press(d)} className={`${key} border bg-card hover:bg-sunken`}>
          {d}
        </button>
      ))}
      <span />
      <button type="button" onClick={() => press('0')} className={`${key} border bg-card hover:bg-sunken`}>
        0
      </button>
      <button type="button" onClick={() => press('back')} aria-label={t('record.delete')} className={`${key} text-soft hover:bg-sunken`}>
        <Delete className="size-7" />
      </button>
    </div>
  );
}
