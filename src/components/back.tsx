import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';

export function Back({ to }: { to: string }) {
  const { t } = useTranslation();
  return (
    <Link to={to} className="-ml-2 inline-flex min-h-10 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold text-soft hover:bg-sunken">
      <ArrowLeft className="size-4" aria-hidden />{t('common.back')}
    </Link>
  );
}
