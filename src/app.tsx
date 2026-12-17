import { useStatus } from '@powersync/react';
import { LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { toast, Toaster } from 'sonner';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Shell } from './components/shell';
import { FarmProvider, useFarm, type Permission } from './data/farm';
import { PhotoUploader } from './data/photos';
import { SessionProvider } from './data/session';
import { Alerts, AlertSettings } from './features/alerts';
import { Approvals } from './features/approvals';
import { Care } from './features/care';
import { ChoosePerson, NewPassword, SignIn } from './features/auth';
import { OpenBatch } from './features/batch-form';
import { BatchPage, Batches } from './features/batches';
import { Feed } from './features/feed';
import { Farms } from './features/farms';
import { Health } from './features/health';
import { History } from './features/history';
import { Home } from './features/home';
import { HousePage, Houses } from './features/houses';
import { Invited, invitedBy } from './features/invited';
import { People } from './features/people';
import { DailyRecord } from './features/daily';
import { CollectEggs, Eggs } from './features/eggs';
import { PlanPage, Plans } from './features/plans';
import { ChooseHouse, Record } from './features/record';
import { Reports } from './features/reports';
import { Settings } from './features/settings';
import { SyncPage } from './features/sync';
import { EnterCode } from './features/two-step';
import { Welcome } from './features/welcome';
import { deviceLanguage } from './i18n';
import { needsCode } from './lib/two-step';
import { activeAccount, adoptGuestSession, guest, listAccounts, lock, type Account } from './lib/accounts';

type Screen = { at: 'start' } | { at: 'invited'; invite: string } | { at: 'code'; recovery: boolean } | { at: 'choose'; notice?: string } | { at: 'sign-in'; email?: string; notice?: string } | { at: 'new-password' } | { at: 'app'; account: Account };

function firstScreen(): Screen {
  if (/access_token=|error_description=/.test(location.hash)) return { at: 'start' }; // a link from an email
  const invite = invitedBy(location.hash);
  if (invite) return { at: 'invited', invite };
  const account = activeAccount();
  if (account) return { at: 'app', account };
  return listAccounts().length ? { at: 'choose' } : { at: 'sign-in' };
}

export function App() {
  const { i18n } = useTranslation();
  const [screen, setScreen] = useState<Screen>(firstScreen);
  const enter = useCallback((account: Account) => setScreen({ at: 'app', account }), []);

  const join = useCallback((account: Account) => {
    history.replaceState(null, '', '/farms'); // where their invitation waits
    enter(account);
  }, [enter]);
  const leaveInvite = useCallback(() => {
    history.replaceState(null, '', '/');
    setScreen(firstScreen());
  }, []);
  // An invitation link opened in a tab that already shows the app.
  useEffect(() => {
    const look = () => {
      const invite = invitedBy(location.hash);
      if (invite) setScreen({ at: 'invited', invite });
    };
    window.addEventListener('hashchange', look);
    return () => window.removeEventListener('hashchange', look);
  }, []);

  // Each person has their own language. Without a person it is the device's.
  const person = screen.at === 'app' ? screen.account.userId : undefined;
  useLayoutEffect(() => {
    void i18n.changeLanguage(listAccounts().find((a) => a.userId === person)?.language ?? deviceLanguage());
  }, [person, i18n]);

  useEffect(() => {
    if (screen.at !== 'start') return;
    const recovery = location.hash.includes('type=recovery');
    void guest.auth.getSession().then(async ({ data }) => {
      history.replaceState(null, '', '/');
      if (!data.session) setScreen({ at: 'sign-in' });
      else if (await needsCode(guest)) setScreen({ at: 'code', recovery });
      else if (recovery) setScreen({ at: 'new-password' });
      else enter(await adoptGuestSession());
    });
  }, [screen.at, enter]);

  const onGone = useCallback((reason: 'removed' | 'signed-out' | 'sign-in') => {
    history.replaceState(null, '', '/');
    if (reason === 'sign-in') {
      const email = activeAccount()?.email;
      lock();
      return setScreen({ at: 'sign-in', email, notice: 'twoStep.again' });
    }
    const notice = reason === 'removed' ? 'auth.removed' : undefined;
    setScreen(listAccounts().length ? { at: 'choose', notice } : { at: 'sign-in', notice });
  }, []);

  return (
    <>
      <UpdatePrompt />
      <Toaster position="top-center" toastOptions={{ className: '!rounded-2xl !border-line !bg-card !text-ink !font-sans !text-base' }} />
      {screen.at === 'start' && <Loading />}
      {screen.at === 'code' && (
        <EnterCode onBack={() => setScreen({ at: 'sign-in' })} onDone={async () => (screen.recovery ? setScreen({ at: 'new-password' }) : enter(await adoptGuestSession()))} />
      )}
      {screen.at === 'new-password' && <NewPassword onDone={enter} />}
      {screen.at === 'invited' && <Invited key={screen.invite} id={screen.invite} onDone={join} onLeave={leaveInvite} />}
      {screen.at === 'choose' && <ChoosePerson notice={screen.notice} onDone={enter} onOther={(email) => setScreen({ at: 'sign-in', email })} />}
      {screen.at === 'sign-in' && (
        <SignIn key={screen.email} email={screen.email} notice={screen.notice} onDone={enter} onBack={listAccounts().length ? () => setScreen({ at: 'choose' }) : undefined} />
      )}
      {screen.at === 'app' && (
        <SessionProvider key={screen.account.userId} account={screen.account} onGone={onGone}>
          <PhotoUploader />
          <FarmProvider loading={<Loading />} fallback={<NoFarm />}>
            <BrowserRouter>
              <Routes>
                <Route element={<Shell />}>
                  <Route index element={<Home />} />
                  <Route path="houses" element={<Houses />} />
                  <Route path="houses/:id" element={<HousePage />} />
                  <Route path="batches" element={<Batches />} />
                  <Route path="batches/new" element={<Allowed to="batch.open"><OpenBatch /></Allowed>} />
                  <Route path="batches/:id" element={<BatchPage />} />
                  <Route path="record" element={<Allowed to="record.enter"><ChooseHouse /></Allowed>} />
                  <Route path="record/:houseId" element={<Allowed to="record.enter"><Record /></Allowed>} />
                  <Route path="record/:houseId/day" element={<Allowed to="record.enter"><DailyRecord /></Allowed>} />
                  <Route path="record/:houseId/eggs" element={<Allowed to="record.enter"><CollectEggs /></Allowed>} />
                  <Route path="eggs" element={<Eggs />} />
                  <Route path="care" element={<Care />} />
                  <Route path="alerts" element={<Alerts />} />
                  <Route path="alerts/settings" element={<Allowed to="alerts.manage"><AlertSettings /></Allowed>} />
                  <Route path="feed" element={<Allowed to="house.all"><Feed /></Allowed>} />
                  <Route path="health" element={<Allowed to="house.all"><Health /></Allowed>} />
                  <Route path="plans" element={<Allowed to="house.all"><Plans /></Allowed>} />
                  <Route path="plans/:id" element={<Allowed to="house.all"><PlanPage /></Allowed>} />
                  <Route path="farms" element={<Farms />} />
                  <Route path="people" element={<Allowed to="house.manage"><People /></Allowed>} />
                  <Route path="approvals" element={<Allowed to="batch.close.request"><Approvals /></Allowed>} />
                  <Route path="reports" element={<Allowed to="reports.view"><Reports /></Allowed>} />
                  <Route path="history" element={<Allowed to="audit.view"><History /></Allowed>} />
                  <Route path="sync" element={<SyncPage onSignIn={() => setScreen({ at: 'sign-in', email: screen.account.email })} />} />
                  <Route path="settings" element={<Settings onSwitch={() => { lock(); history.replaceState(null, '', '/'); setScreen({ at: 'choose' }); }} />} />
                  <Route path="*" element={<Navigate to="/" replace />} />
                </Route>
              </Routes>
            </BrowserRouter>
          </FarmProvider>
        </SessionProvider>
      )}
    </>
  );
}

function Allowed({ to, children }: { to: Permission; children: ReactNode }) {
  return useFarm().can(to) ? children : <Navigate to="/" replace />;
}

/** No farm on the device: either it has not arrived yet, or this person has none. */
function NoFarm() {
  return useStatus().hasSynced ? <Welcome /> : <Loading />;
}

function Loading() {
  const { t } = useTranslation();
  return (
    <div className="grid min-h-dvh place-content-center justify-items-center gap-4 bg-shell text-shell-ink" role="status">
      <img src="/icon.svg" alt="" className="size-20 rounded-3xl ring-1 ring-white/40" />
      <p className="flex items-center gap-2"><LoaderCircle className="size-5 animate-spin" aria-hidden />{t('common.loading')}</p>
    </div>
  );
}

function UpdatePrompt() {
  const { t } = useTranslation();
  const { needRefresh: [ready], updateServiceWorker } = useRegisterSW();
  useEffect(() => {
    if (ready) toast(t('settings.update'), { duration: Infinity, action: { label: t('settings.updateButton'), onClick: () => void updateServiceWorker(true) } });
  }, [ready, t, updateServiceWorker]);
  return null;
}
