import { ShieldCheck, Smartphone } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge, Button, Card, Field, Input, Sheet } from '@/components/ui';
import { useFarm } from '@/data/farm';
import { useOnline } from '@/data/reports';
import { useSession } from '@/data/session';
import { guest } from '@/lib/accounts';
import { errorText, useFormat } from '@/lib/format';
import { enterCode, listSteps, newStep, type Step } from '@/lib/two-step';
import { AuthFrame } from './auth';

function CodeField({ value, onChange, error }: { value: string; onChange: (code: string) => void; error?: string }) {
  const { t } = useTranslation();
  return (
    <Field label={t('twoStep.code')} error={error}>
      {(p) => <Input {...p} autoFocus inputMode="numeric" autoComplete="one-time-code" required pattern="\d{6}" maxLength={6} className="num text-center text-2xl tracking-[.4em]" value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))} />}
    </Field>
  );
}

const codeError = (t: (key: string) => string, e: unknown) => {
  const { code } = e as { code?: string };
  return code === 'mfa_verification_failed' || code === 'mfa_challenge_expired' ? t('twoStep.wrong') : errorText(t, e);
};

/** After the password, before anything of the farm is loaded. */
export function EnterCode({ onDone, onBack }: { onDone: () => Promise<void>; onBack: () => void }) {
  const { t } = useTranslation();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <AuthFrame>
      <div>
        <h1 className="text-3xl font-bold">{t('twoStep.enter')}</h1>
        <p className="mt-2 text-soft">{t('twoStep.enterText')}</p>
      </div>
      <form className="grid gap-4" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError('');
        try {
          await enterCode(guest, code);
          await onDone();
        } catch (err) {
          setError(codeError(t, err));
          setCode('');
        }
        setBusy(false);
      }}>
        <CodeField value={code} onChange={setCode} error={error || undefined} />
        <Button type="submit" size="lg" busy={busy} disabled={code.length < 6}>{t('auth.signIn')}</Button>
        <Button variant="ghost" onClick={onBack}>{t('auth.backToSignIn')}</Button>
      </form>
      <p className="text-sm text-soft">{t('twoStep.lost')}</p>
    </AuthFrame>
  );
}

/** In the settings of owners and managers. */
export function TwoStepCard() {
  const { t } = useTranslation();
  const farm = useFarm();
  const format = useFormat();
  const { client, relogin } = useSession();
  const { data: steps, error, again } = useOnline<Step[]>('steps', async () => ({ data: await listSteps(client), error: null }));
  const [adding, setAdding] = useState<{ id: string; picture: string; secret: string } | null>(null);
  const [removing, setRemoving] = useState<Step | null>(null);
  const [code, setCode] = useState('');
  const [wrong, setWrong] = useState('');
  const [busy, setBusy] = useState(false);
  const owner = farm.can('users.manage');
  if (!farm.can('house.manage')) return null;
  const on = !!steps?.length;

  async function start() {
    setBusy(true);
    try {
      setAdding(await newStep(client, `${t('twoStep.phone')} ${new Date().toISOString().slice(0, 16)}`));
      setCode('');
      setWrong('');
    } catch (e) {
      toast.error(errorText(t, e));
    }
    setBusy(false);
  }

  return (
    <Card id="two-step" className="grid content-start gap-3" data-testid="two-step" data-state={on ? 'on' : 'off'}>
      <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold">
        <ShieldCheck className="size-5 text-brand" aria-hidden />{t('twoStep.title')}
        {steps && <Badge tone={on ? 'brand' : owner ? 'warn' : 'plain'}>{t(on ? 'twoStep.on' : 'twoStep.off')}</Badge>}
      </h2>
      <p className="text-soft">{t(on ? 'twoStep.onText' : 'twoStep.text')}</p>
      {error ? <p className="text-soft">{t('common.needsInternet')}</p> : null}
      {on && (
        <ul className="divide-y">
          {steps.map((s) => (
            <li key={s.id} className="flex min-h-12 items-center gap-3 py-1">
              <Smartphone className="size-5 text-soft" aria-hidden /><span className="flex-1">{t('twoStep.added', { date: format.day(s.since) })}</span>
              <Button variant="ghost" size="sm" className="h-11" onClick={() => setRemoving(s)}>{t('common.remove')}</Button>
            </li>
          ))}
        </ul>
      )}
      {steps && <Button variant={on ? 'outline' : 'primary'} className="justify-self-start" busy={busy && !adding} onClick={() => void start()}>{t(on ? 'twoStep.another' : 'twoStep.turnOn')}</Button>}
      {on && steps.length === 1 && <p className="text-sm text-soft">{t('twoStep.spare')}</p>}

      {adding && (
        <Sheet open onOpenChange={() => setAdding(null)} title={t('twoStep.turnOn')} description={t('twoStep.scan')}>
          <form className="grid gap-4" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            try {
              await relogin(async () => {
                const { error } = await client.auth.mfa.challengeAndVerify({ factorId: adding.id, code });
                if (error) throw error;
              });
              toast.success(t('twoStep.done'));
              setAdding(null);
              again();
            } catch (err) {
              setWrong(codeError(t, err));
              setCode('');
            }
            setBusy(false);
          }}>
            <img src={adding.picture} alt={t('twoStep.picture')} className="mx-auto size-56 rounded-xl bg-white p-2" />
            <details className="text-sm"><summary className="min-h-11 cursor-pointer content-center font-semibold text-brand">{t('twoStep.byHand')}</summary>
              <p className="rounded-xl bg-sunken p-3 font-mono break-all select-all" data-testid="two-step-key">{adding.secret}</p></details>
            <CodeField value={code} onChange={setCode} error={wrong || undefined} />
            <Button type="submit" size="lg" busy={busy} disabled={code.length < 6}>{t('twoStep.turnOn')}</Button>
          </form>
        </Sheet>
      )}
      {removing && (
        <Sheet open onOpenChange={() => setRemoving(null)} title={t('twoStep.remove')} description={t(steps!.length > 1 ? 'twoStep.removeOne' : 'twoStep.removeLast')}>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="outline" size="lg" onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
            <Button variant="danger" size="lg" busy={busy} onClick={async () => {
              setBusy(true);
              try {
                await relogin(async () => {
                  const { error } = await client.auth.mfa.unenroll({ factorId: removing.id });
                  if (error) throw error;
                  await client.auth.refreshSession();
                });
                toast.success(t('common.saved'));
                setRemoving(null);
                again();
              } catch (e) {
                toast.error(errorText(t, e));
              }
              setBusy(false);
            }}>{t('common.remove')}</Button>
          </div>
        </Sheet>
      )}
    </Card>
  );
}
