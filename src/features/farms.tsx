import { Check, ChevronRight, MailOpen, Plus, Tractor } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Badge, Button, Card, Field, Input, Page, Sheet } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { useSession } from '@/data/session';
import { errorText } from '@/lib/format';
import { cn } from '@/lib/utils';

interface Invite { id: string; farm_name: string; role_code: string }

/** What the server knows about a person and farms: their invitations, and whether they may start one. Needs internet. */
export function useFarmOffers() {
  const { client } = useSession();
  const [offers, setOffers] = useState<{ invites: Invite[]; mayCreate: boolean }>();
  const load = useCallback(async () => {
    const [invites, may] = await Promise.all([client.rpc('my_invites'), client.rpc('may_create_farm')]);
    if (invites.error || may.error) return;
    setOffers({ invites: (invites.data as Invite[] | null) ?? [], mayCreate: may.data === true });
  }, [client]);
  useEffect(() => {
    const again = () => void load();
    void (async () => load())();
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [load]);
  return { invites: offers?.invites ?? [], mayCreate: offers?.mayCreate ?? false, known: !!offers, load };
}

export function InviteList({ invites, onJoined }: { invites: Invite[]; onJoined: (farmId: string) => void }) {
  const { t } = useTranslation();
  const { client } = useSession();
  const [busy, setBusy] = useState(false);
  if (!invites.length) return null;
  return (
    <Card className="grid gap-3">
      <h2 className="flex items-center gap-2 text-lg font-bold"><MailOpen className="size-5 text-brand" aria-hidden />{t('welcome.invites')}</h2>
      {invites.map((i) => (
        <div key={i.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate font-semibold">{i.farm_name}</p>
            <p className="text-sm text-soft">{t('welcome.invitedAs', { role: t(`roles.${i.role_code}`) })}</p>
          </div>
          <Button busy={busy} onClick={async () => {
            setBusy(true);
            const { data, error } = await client.rpc('accept_invite', { p_invite: i.id });
            if (!error) return onJoined(data as string);
            setBusy(false);
            toast.error(errorText(t, error));
          }}>{t('welcome.join')}</Button>
        </div>
      ))}
    </Card>
  );
}

export function FarmForm({ onCreated, quiet }: { onCreated: (farmId: string) => void; quiet?: boolean }) {
  const { t } = useTranslation();
  const { client } = useSession();
  const [name, setName] = useState('');
  const [place, setPlace] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form className="grid gap-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const { data, error } = await client.rpc('create_farm', { p_name: name, p_location: place });
      if (!error) return onCreated(data as string);
      setBusy(false);
      toast.error(errorText(t, error));
    }}>
      <Field label={t('welcome.farmName')}>{(p) => <Input {...p} required pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={`${t('welcome.location')} (${t('common.optional')})`}>{(p) => <Input {...p} value={place} onChange={(e) => setPlace(e.target.value)} />}</Field>
      <Button type="submit" size="lg" busy={busy} variant={quiet ? 'outline' : 'primary'}>{t('welcome.createButton')}</Button>
    </form>
  );
}

/** Every farm of this person. One is open at a time. */
export function Farms() {
  const { t } = useTranslation();
  const farm = useFarm();
  const navigate = useNavigate();
  const { invites, mayCreate, load } = useFarmOffers();
  const [adding, setAdding] = useState(false);
  const [coming, setComing] = useState<string>();
  const arrived = !!coming && farm.all.some((f) => f.id === coming);

  const open = useCallback((id: string) => {
    farm.choose(id);
    void navigate('/');
  }, [farm, navigate]);
  // A farm that was just joined or created arrives through sync a moment later.
  useEffect(() => {
    if (arrived) open(coming);
  }, [arrived, coming, open]);
  const wait = (id: string) => {
    setAdding(false);
    setComing(id);
    void load();
  };

  return (
    <Page title={t('farms.title')} subtitle={t('farms.text')}
      action={mayCreate && <Button onClick={() => setAdding(true)}><Plus aria-hidden />{t('farms.add')}</Button>}>
      {coming && <p role="status" className="rounded-xl bg-brand-tint p-4 font-medium text-link">{t('farms.coming')}</p>}
      <InviteList key={invites.length} invites={invites} onJoined={wait} />
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {farm.all.map((f) => {
          const here = f.id === farm.id;
          return (
            <li key={f.id}>
              <button type="button" aria-current={here || undefined} onClick={() => open(f.id)}
                className={cn('flex min-h-20 w-full items-center gap-3 rounded-2xl border bg-card p-4 text-left transition hover:border-ring', here && 'border-brand')}>
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-tint text-link"><Tractor className="size-5" aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{f.name}</span>
                  <span className="block truncate text-sm text-soft">{[t(`roles.${f.role_code}`), f.location].filter(Boolean).join(' · ')}</span>
                </span>
                {here ? <Badge><Check className="size-3.5" aria-hidden />{t('farms.open')}</Badge> : <ChevronRight className="size-5 shrink-0 text-soft" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <Sheet open={adding} onOpenChange={setAdding} title={t('farms.add')} description={t('farms.addText')}>
        <FarmForm onCreated={wait} />
      </Sheet>
    </Page>
  );
}
