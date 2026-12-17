import { useTranslation } from 'react-i18next';
import { useLanguage } from '@/data/language';
import { languages } from '@/i18n';
import { cn } from '@/lib/utils';

export function LanguageSwitch({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { language, choose } = useLanguage();
  return (
    <div role="group" aria-label={t('settings.language')} className={cn('inline-flex shrink-0 rounded-full border bg-card p-0.5 text-ink', className)}>
      {languages.map((l) => (
        <button key={l.code} type="button" lang={l.code} title={l.name} aria-label={`${l.code.toUpperCase()}, ${l.name}`} aria-pressed={l.code === language}
          onClick={() => choose(l.code)}
          className="min-h-11 min-w-11 rounded-full px-2 text-sm font-bold text-soft transition hover:text-ink aria-pressed:bg-leaf aria-pressed:text-leaf-ink">
          {l.code.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
