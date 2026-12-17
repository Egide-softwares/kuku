import { Bell, BellOff, CalendarCheck, ChartColumn, ChevronRight, Download, HeartPulse, History, Layers, ListChecks, LogOut, RefreshCw, SprayCan, Users, Wheat } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Button, Card, Field, Input, Page, Segmented, Select, Sheet } from '@/components/ui';
import { editFarm } from '@/data/actions';
import { useFarm } from '@/data/farm';
import { usePhotosOnlyHere } from '@/data/photos';
import { useSync } from '@/data/queries';
import { useSession } from '@/data/session';
import { languages } from '@/i18n';
import { setPin } from '@/lib/accounts';
import { errorText } from '@/lib/format';
import { isInstalled, isIos, useInstall } from '@/lib/install';
import { pushState, turnOffPush, turnOnPush, type PushState } from '@/lib/push';
import { applyTheme, readTheme, type Theme } from '@/lib/theme';
import { TwoStepCard } from './two-step';

export function Settings({ onSwitch }: { onSwitch: () => void }) {
  const { t, i18n } = useTranslation();
  const farm = useFarm();
  const { account, remember, client, wipe } = useSession();
  const { waiting, rejected } = useSync();
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [name, setName] = useState(account.name);
  const [phone, setPhone] = useState('');
  const [hasPin, setHasPin] = useState(!!account.pin);
  const [sheet, setSheet] = useState<'pin' | 'out' | null>(null);
  const install = useInstall();
  const photos = usePhotosOnlyHere();
  const onlyHere = rejected.some((r) => r.only_here);

  useEffect(() => {
    void client.rpc('member_contacts', { p_farm: farm.id }).then(({ data }) => {
      const me = (data as { user_id: string; phone: string | null }[] | null)?.find((c) => c.user_id === farm.userId);
      if (me?.phone) setPhone(me.phone);
    });
  }, [client, farm.id, farm.userId]);

  return (
    <Page title={t('settings.title')}>
      {/* The bottom menu on phones has no room for these. */}
      <nav aria-label={t('nav.more')} className="divide-y overflow-hidden rounded-2xl border bg-card md:hidden">
        {[
          { to: '/batches', icon: Layers, label: t('nav.batches'), show: true },
          { to: '/feed', icon: Wheat, label: t('nav.feed'), show: farm.can('house.all') },
          { to: '/health', icon: HeartPulse, label: t('nav.health'), show: farm.can('house.all') },
          { to: '/care', icon: SprayCan, label: t('nav.care'), show: true },
          { to: '/plans', icon: CalendarCheck, label: t('nav.plans'), show: farm.can('house.all') },
          { to: '/reports', icon: ChartColumn, label: t('nav.reports'), show: farm.can('reports.view') },
          { to: '/people', icon: Users, label: t('nav.people'), show: farm.can('house.manage') },
          { to: '/alerts', icon: Bell, label: t('nav.alerts'), show: true },
          { to: '/approvals', icon: ListChecks, label: t('nav.approvals'), show: farm.can('batch.close.request') },
          { to: '/history', icon: History, label: t('history.title'), show: farm.can('audit.view') },
          { to: '/sync', icon: RefreshCw, label: t('sync.title'), show: true },
        ].filter((i) => i.show).map((i) => (
          <Link key={i.to} to={i.to} className="flex min-h-14 items-center gap-3 px-4 font-semibold">
            <i.icon className="size-5 text-brand" aria-hidden />
            <span className="flex-1">{i.label}</span>
            <ChevronRight className="size-5 text-soft" aria-hidden />
          </Link>
        ))}
      </nav>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-2 lg:gap-6">
        <Card>
          <form className="grid gap-4" onSubmit={async (e) => {
            e.preventDefault();
            const { error } = await client.from('profiles').update({ full_name: name.trim(), phone: phone.trim() || null }).eq('id', farm.userId);
            if (error) return void toast.error(errorText(t, error));
            remember({ name: name.trim() });
            toast.success(t('common.saved'));
          }}>
            <h2 className="text-lg font-bold">{t('settings.profile')}</h2>
            <Field label={t('auth.name')}>{(p) => <Input {...p} required pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
            <Field label={t('settings.phone')} hint={t('settings.phoneHint')}>{(p) => <Input {...p} type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
            <Button type="submit" variant="outline" className="justify-self-start">{t('common.save')}</Button>
          </form>
        </Card>

        <div className="grid gap-5">
          <Card className="grid gap-4">
            <div className="grid gap-2">
              <h2 className="text-lg font-bold">{t('settings.theme')}</h2>
              <Segmented label={t('settings.theme')} value={theme} onChange={(v) => { setTheme(v); applyTheme(v); }}
                options={(['system', 'light', 'dark'] as const).map((v) => ({ value: v, label: t(`settings.themes.${v}`) }))} />
            </div>
            {languages.length > 1 && (
              <Field label={t('settings.language')}>
                {(p) => <Select {...p} value={i18n.language} onChange={(e) => { void i18n.changeLanguage(e.target.value); void client.from('profiles').update({ language: e.target.value }).eq('id', farm.userId); }}>{languages.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</Select>}
              </Field>
            )}
            {farm.all.length > 1 && (
              <Field label={t('settings.switchFarm')}>
                {(p) => <Select {...p} value={farm.id} onChange={(e) => farm.choose(e.target.value)}>{farm.all.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>}
              </Field>
            )}
          </Card>
          <PushCard />
          {!isInstalled() && (install || isIos) && (
            <Card className="grid gap-3">
              <h2 className="text-lg font-bold">{t('settings.install')}</h2>
              <p className="text-soft">{isIos ? t('settings.installIos') : t('settings.installText')}</p>
              {install && <Button className="justify-self-start" onClick={() => void install.prompt()}><Download aria-hidden />{t('settings.installButton')}</Button>}
            </Card>
          )}
        </div>

        {farm.can('users.manage') && <FarmCard key={farm.id} />}
        <TwoStepCard />

        <Card className="grid gap-4">
          <div>
            <h2 className="text-lg font-bold">{t('settings.pin')}</h2>
            <p className="text-soft">{t('settings.pinText')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setSheet('pin')}>{t(hasPin ? 'settings.changePin' : 'settings.setPin')}</Button>
            {hasPin && <Button variant="ghost" onClick={async () => { await setPin(account.userId, null); setHasPin(false); }}>{t('settings.removePin')}</Button>}
          </div>
          <div className="flex flex-wrap gap-2 border-t pt-4">
            <Button variant="outline" onClick={onSwitch}><Users aria-hidden />{t('settings.switch')}</Button>
            <Button variant="danger" onClick={() => setSheet('out')}><LogOut aria-hidden />{t('settings.signOut')}</Button>
          </div>
        </Card>
        <div className="hidden flex-wrap gap-x-6 md:flex">
          <Link to="/sync" className="inline-flex min-h-11 items-center gap-2 font-semibold text-brand"><RefreshCw className="size-4" aria-hidden />{t('sync.title')}</Link>
          {farm.can('audit.view') && <Link to="/history" className="inline-flex min-h-11 items-center gap-2 font-semibold text-brand"><History className="size-4" aria-hidden />{t('history.title')}</Link>}
        </div>
      </div>

      {sheet === 'pin' && <PinSheet onClose={() => setSheet(null)} onSave={async (pin) => {
        await setPin(account.userId, pin);
        setHasPin(true);
        setSheet(null);
        toast.success(t('settings.pinSaved'));
      }} />}
      <Sheet open={sheet === 'out'} onOpenChange={() => setSheet(null)} title={t('settings.signOut')}
        description={waiting ? t('settings.signOutBlocked', { count: waiting }) : photos ? t('settings.signOutPhotos', { count: photos }) : onlyHere ? t('settings.signOutRejected') : t('settings.signOutText')}>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="outline" size="lg" onClick={() => setSheet(null)}>{t('common.cancel')}</Button>
          <Button variant="danger" size="lg" disabled={waiting > 0 || photos > 0 || onlyHere} onClick={() => void wipe()}>{t('settings.signOut')}</Button>
        </div>
      </Sheet>
    </Page>
  );
}

function PinSheet({ onClose, onSave }: { onClose: () => void; onSave: (pin: string) => Promise<void> }) {
  const { t } = useTranslation();
  const [pin, setValue] = useState('');
  return (
    <Sheet open onOpenChange={onClose} title={t('settings.setPin')}>
      <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); void onSave(pin); }}>
        <Field label={t('settings.newPin')}>
          {(p) => <Input {...p} type="password" inputMode="numeric" autoComplete="off" required pattern="\d{4,6}" title={t('settings.pinInvalid')} maxLength={6} value={pin} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />}
        </Field>
        <Button type="submit" size="lg" disabled={pin.length < 4}>{t('common.save')}</Button>
      </form>
    </Sheet>
  );
}

/** Alerts as messages on this phone. */
function PushCard() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { client } = useSession();
  const [state, setState] = useState<PushState>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let left = false;
    void pushState(client).then((s) => { if (!left) setState(s); });
    return () => { left = true; };
  }, [client]);
  if (!state) return null;
  const run = (what: () => Promise<PushState | void>) => async () => {
    setBusy(true);
    try {
      const next = await what();
      if (next) setState(next);
    } catch (error) {
      toast.error(errorText(t, error));
    }
    setBusy(false);
  };
  return (
    <Card data-testid="push" data-state={state} className="grid gap-3">
      <h2 className="flex items-center gap-2 text-lg font-bold"><Bell className="size-5 text-brand" aria-hidden />{t('push.title')}</h2>
      <p className="text-soft">{t(state === 'on' ? 'push.shared' : state === 'off' ? 'push.text' : `push.${state}`)}</p>
      {state === 'off' && <Button className="justify-self-start" busy={busy} onClick={run(() => turnOnPush(client))}><Bell aria-hidden />{t('push.turnOn')}</Button>}
      {state === 'on' && (
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" busy={busy} onClick={run(async () => {
            const { error } = await client.rpc('test_push', { p_farm: farm.id });
            if (error) throw error;
            toast.success(t('push.testSent'));
          })}>{t('push.test')}</Button>
          <Button variant="ghost" disabled={busy} onClick={run(async () => { await turnOffPush(client); return 'off'; })}><BellOff aria-hidden />{t('push.turnOff')}</Button>
        </div>
      )}
    </Card>
  );
}

function FarmCard() {
  const { t } = useTranslation();
  const farm = useFarm();
  const { db } = useSession();
  const [name, setName] = useState(farm.name);
  const [location, setLocation] = useState(farm.location ?? '');
  const [phone, setPhone] = useState(farm.settings.alert_phone ?? '');
  const [pct, setPct] = useState(String(farm.settings.high_death_pct));
  return (
    <Card>
      <form className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={async (e) => {
        e.preventDefault();
        await editFarm(db, farm.id, {
          name: name.trim(), location: location.trim() || null,
          settings: JSON.stringify({ ...farm.settings, alert_phone: phone.trim() || undefined, high_death_pct: Number(pct) }),
        });
        toast.success(t('common.saved'));
      }}>
        <h2 className="text-lg font-bold sm:col-span-2">{t('settings.farm')}</h2>
        <Field label={t('settings.farmName')}>{(p) => <Input {...p} required pattern=".*\S.*" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label={t('welcome.location')}>{(p) => <Input {...p} value={location} onChange={(e) => setLocation(e.target.value)} />}</Field>
        <Field label={t('settings.alertPhone')}>{(p) => <Input {...p} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />}</Field>
        <Field label={t('settings.highPct')}>{(p) => <Input {...p} type="number" inputMode="decimal" min={0.1} max={100} step="any" required value={pct} onChange={(e) => setPct(e.target.value)} />}</Field>
        <Button type="submit" variant="outline" className="justify-self-start">{t('common.save')}</Button>
      </form>
    </Card>
  );
}
