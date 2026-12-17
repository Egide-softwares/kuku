import { useTranslation } from 'react-i18next';
import { Button, Card } from '@/components/ui';
import { useSession } from '@/data/session';
import { AuthFrame } from './auth';
import { FarmForm, InviteList, useFarmOffers } from './farms';

/** For someone who is signed in but not in a farm yet. Their first farm arrives through sync and this screen goes away. */
export function Welcome() {
  const { t } = useTranslation();
  const { account, wipe } = useSession();
  const { invites, mayCreate, known, load } = useFarmOffers();
  const arriving = () => history.replaceState(null, '', '/');

  return (
    <AuthFrame>
      <div>
        <h1 className="text-3xl font-bold">{t('welcome.title', { name: account.name.split(' ')[0] })}</h1>
        <p className="mt-2 text-soft">{t('welcome.text')}</p>
      </div>
      <InviteList invites={invites} onJoined={arriving} />
      {!invites.length && (
        <p className="rounded-xl bg-brand-tint p-4 text-link">
          {t('welcome.waiting', { email: account.email })}{' '}
          <button type="button" className="font-bold underline" onClick={() => void load()}>{t('welcome.check')}</button>
        </p>
      )}
      {mayCreate && (
        <Card className="grid gap-4">
          <div>
            <h2 className="text-lg font-bold">{t('welcome.create')}</h2>
            <p className="text-soft">{t('welcome.createText')}</p>
          </div>
          <FarmForm onCreated={arriving} quiet={invites.length > 0} />
        </Card>
      )}
      {known && !mayCreate && !invites.length && <p className="text-sm text-soft">{t('welcome.closed')}</p>}
      <Button variant="ghost" onClick={() => void wipe()}>{t('welcome.signOut')}</Button>
    </AuthFrame>
  );
}
