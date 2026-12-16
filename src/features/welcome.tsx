import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Button, Card, Field, Input } from '@/components/ui';
import { useSession } from '@/data/session';
import { errorText } from '@/lib/format';
import { AuthFrame } from './auth';

interface Invite { id: string; farm_name: string; role_code: string }

/** For someone who is signed in but not in a farm yet. */
export function Welcome() {
  const { t } = useTranslation();
  const { account, client, wipe } = useSession();
  const [invites, setInvites] = useState<Invite[]>([]);
  const [name, setName] = useState('');
  const [place, setPlace] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await client.rpc('my_invites');
    setInvites((data as Invite[] | null) ?? []);
  }, [client]);
  useEffect(() => {
    void (async () => load())();
  }, [load]);

  async function run(call: PromiseLike<{ error: unknown }>) {
    setBusy(true);
    const { error } = await call;
    // On success the farm arrives through sync and this screen goes away.
    if (error) {
      setBusy(false);
      toast.error(errorText(t, error));
    }
  }

  return (
    <AuthFrame>
      <div>
        <h1 className="text-3xl font-bold">{t('welcome.title', { name: account.name.split(' ')[0] })}</h1>
        <p className="mt-2 text-soft">{t('welcome.text')}</p>
      </div>
      {invites.length > 0 ? (
        <Card className="grid gap-3">
          <h2 className="text-lg font-bold">{t('welcome.invites')}</h2>
          {invites.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-semibold">{i.farm_name}</p>
                <p className="text-sm text-soft">{t('welcome.invitedAs', { role: t(`roles.${i.role_code}`) })}</p>
              </div>
              <Button busy={busy} onClick={() => run(client.rpc('accept_invite', { p_invite: i.id }))}>{t('welcome.join')}</Button>
            </div>
          ))}
        </Card>
      ) : (
        <p className="rounded-xl bg-brand-tint p-4 text-brand">
          {t('welcome.waiting', { email: account.email })}{' '}
          <button type="button" className="font-bold underline" onClick={() => void load()}>{t('welcome.check')}</button>
        </p>
      )}
      <Card>
        <form className="grid gap-4" onSubmit={(e) => {
          e.preventDefault();
          void run(client.rpc('create_farm', { p_name: name, p_location: place }));
        }}>
          <div>
            <h2 className="text-lg font-bold">{t('welcome.create')}</h2>
            <p className="text-soft">{t('welcome.createText')}</p>
          </div>
          <Field label={t('welcome.farmName')}>{(p) => <Input {...p} required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label={`${t('welcome.location')} (${t('common.optional')})`}>{(p) => <Input {...p} value={place} onChange={(e) => setPlace(e.target.value)} />}</Field>
          <Button type="submit" busy={busy} variant={invites.length ? 'outline' : 'primary'}>{t('welcome.createButton')}</Button>
        </form>
      </Card>
      <Button variant="ghost" onClick={() => void wipe()}>{t('welcome.signOut')}</Button>
    </AuthFrame>
  );
}
