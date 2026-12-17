import { ArrowLeft, ChevronRight, Lock, MailCheck, UserPlus } from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Logo } from '@/components/shell';
import { LanguageSwitch } from '@/components/language-switch';
import { NumberPad } from '@/components/number-pad';
import { Button, Field, Input } from '@/components/ui';
import { activate, adoptGuestSession, checkPin, guest, listAccounts, MAX_WRONG_PINS, type Account } from '@/lib/accounts';
import { deviceLanguage } from '@/i18n';
import { errorText } from '@/lib/format';
import { needsCode } from '@/lib/two-step';
import { cn } from '@/lib/utils';
import type { Invitation } from './invited';
import { EnterCode } from './two-step';

export function AuthFrame({ children, notice }: { children: ReactNode; /** The key of a text. */ notice?: string }) {
  const { t } = useTranslation();
  return (
    <div className="relative grid grid-cols-1 min-h-dvh hero lg:grid-cols-[1fr_minmax(32rem,44%)]">
      <div className="relative flex flex-col justify-between overflow-hidden p-6 pt-[max(1.5rem,env(safe-area-inset-top))] text-shell-ink lg:p-12">
        <Logo />
        {/* The egg from the icon, whole, in the room that is left above the words */}
        <div aria-hidden className="hidden min-h-0 flex-1 place-content-center py-10 [container-type:size] lg:grid">
          <div className="grid aspect-[3/4] h-[min(100cqh,30rem,110cqw)] rotate-12 place-items-center rounded-[50%_50%_50%_50%/60%_60%_40%_40%] bg-[#fbf6ea] pt-[12%] shadow-[0_2.5rem_5rem_-1.5rem_rgb(0_0_0/.35)]">
            <div className="aspect-square w-[54%] rounded-full bg-[#ffc832]" />
          </div>
        </div>
        <p className="mt-6 max-w-lg font-display text-3xl leading-tight font-bold text-balance lg:mt-0 lg:text-5xl xl:text-6xl">{t('app.tagline')}</p>
      </div>
      <LanguageSwitch className="absolute top-[max(1.25rem,env(safe-area-inset-top))] right-5 z-10 lg:top-8 lg:right-8" />
      <main className="rounded-t-3xl bg-bg text-ink px-5 py-8 sm:px-10 lg:grid lg:content-center lg:rounded-none lg:rounded-l-[2.5rem] lg:px-16 lg:py-24">
        <div className="mx-auto grid w-full max-w-md gap-6">
          {notice && <p role="alert" className="rounded-xl bg-warn-tint p-4 font-medium text-warn">{t(notice)}</p>}
          {children}
        </div>
      </main>
    </div>
  );
}

type Mode = 'in' | 'up' | 'forgot' | 'sent' | 'code';

export function SignIn({ email: initial = '', invite, notice, onDone, onBack }: {
  email?: string;
  /** From an invitation link. The address is fixed, because the invitation is for that one only. */
  invite?: Invitation;
  notice?: string;
  onDone: (account: Account) => void;
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>(invite && !invite.has_account ? 'up' : 'in');
  const [email, setEmail] = useState(initial);
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  // Without an answer the page speaks to invited people only. The server decides anyway.
  const [anybody, setAnybody] = useState(false);
  useEffect(() => {
    let left = false;
    void guest.rpc('sign_up_open').then(({ data }) => { if (!left) setAnybody(data === true); });
    return () => { left = true; };
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      if (mode === 'in') {
        const { error } = await guest.auth.signInWithPassword({ email, password });
        if (error) throw error;
        if (await needsCode(guest)) return setMode('code');
        onDone(await adoptGuestSession());
      } else if (mode === 'up') {
        const { data, error } = await guest.auth.signUp({
          email, password, options: { data: { full_name: name.trim(), language: deviceLanguage(), ...(invite && { invite: invite.id }) }, emailRedirectTo: location.origin },
        });
        if (error) throw error;
        if (data.session) onDone(await adoptGuestSession());
        else setMode('sent');
      } else {
        const { error } = await guest.auth.resetPasswordForEmail(email, { redirectTo: location.origin });
        if (error) throw error;
        setMode('sent');
      }
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const go = (next: Mode) => {
    setMode(next);
    setError(undefined);
  };

  if (mode === 'code') return <EnterCode onBack={() => go('in')} onDone={async () => onDone(await adoptGuestSession())} />;
  if (mode === 'sent') {
    return (
      <AuthFrame>
        <MailCheck className="size-12 text-brand" aria-hidden />
        <div>
          <h1 className="text-3xl font-bold">{t('auth.checkEmail')}</h1>
          <p className="mt-2 text-soft">{t('auth.checkEmailText', { email })}</p>
        </div>
        <Button variant="outline" onClick={() => go('in')}>{t('auth.backToSignIn')}</Button>
      </AuthFrame>
    );
  }

  const { code } = (error ?? {}) as { code?: string };
  const title = { in: 'auth.welcome', up: 'auth.createTitle', forgot: 'auth.resetTitle' }[mode];
  const text = { in: 'auth.signInText', up: anybody ? 'auth.createText' : 'auth.createInvited', forgot: 'auth.resetText' }[mode];
  return (
    <AuthFrame notice={notice}>
      <div>
        {onBack && <BackButton onClick={onBack} />}
        <h1 className="text-3xl font-bold">{invite ? t('farms.invitedTo', { farm: invite.farm_name }) : t(title)}</h1>
        <p className="mt-2 text-soft">{invite && mode !== 'forgot' ? t(mode === 'up' ? 'farms.invitedNew' : 'farms.invitedKnown', { role: t(`roles.${invite.role_code}`) }) : t(text)}</p>
      </div>
      <form onSubmit={submit} className="grid gap-4">
        {mode === 'up' && (
          <Field label={t('auth.name')}>{(p) => <Input {...p} autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        )}
        <Field label={t('auth.email')}>
          {(p) => <Input {...p} type="email" autoComplete="username" required readOnly={!!invite} className={cn(invite && 'bg-sunken text-soft')} value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        {mode !== 'forgot' && (
          <Field label={t('auth.password')} hint={mode === 'up' ? t('auth.passwordHint') : undefined}>
            {(p) => (
              <Input {...p} type="password" required minLength={mode === 'up' ? 8 : undefined}
                autoComplete={mode === 'up' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
            )}
          </Field>
        )}
        {error !== undefined && (
          <p role="alert" className="font-medium text-danger">
            {code === 'invalid_credentials' ? t('auth.wrong') : code === 'email_not_confirmed' ? t('auth.notConfirmed') : errorText(t, error)}
          </p>
        )}
        <Button type="submit" size="lg" busy={busy}>{t({ in: 'auth.signIn', up: 'auth.signUp', forgot: 'auth.sendLink' }[mode])}</Button>
      </form>
      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm">
        <button type="button" className="min-h-11 font-semibold text-link" onClick={() => go(mode === 'in' ? 'up' : 'in')}>
          {mode === 'in' ? `${t(anybody || invite ? 'auth.noAccount' : 'auth.gotInvite')} ${t('auth.signUp')}` : t('auth.backToSignIn')}
        </button>
        {mode === 'in' && <button type="button" className="min-h-11 text-soft" onClick={() => go('forgot')}>{t('auth.forgot')}</button>}
      </div>
    </AuthFrame>
  );
}

const BackButton = ({ onClick }: { onClick: () => void }) => {
  const { t } = useTranslation();
  return (
    <button type="button" onClick={onClick} className="mb-2 -ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-xl px-2 font-semibold text-soft hover:bg-sunken">
      <ArrowLeft className="size-4" aria-hidden />{t('common.back')}
    </button>
  );
};

export function NewPassword({ onDone }: { onDone: (account: Account) => void }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>();
  return (
    <AuthFrame>
      <h1 className="text-3xl font-bold">{t('auth.newPassword')}</h1>
      <form className="grid gap-4" onSubmit={async (e) => {
        e.preventDefault();
        const { error } = await guest.auth.updateUser({ password });
        if (error) return setError(error);
        onDone(await adoptGuestSession());
      }}>
        <Field label={t('auth.newPassword')} hint={t('auth.passwordHint')} error={error ? errorText(t, error) : undefined}>
          {(p) => <Input {...p} type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <Button type="submit" size="lg">{t('auth.setPassword')}</Button>
      </form>
    </AuthFrame>
  );
}

/** The people who share this phone. */
export function ChoosePerson({ onDone, onOther, notice }: { onDone: (account: Account) => void; onOther: (email?: string) => void; notice?: string }) {
  const { t } = useTranslation();
  const [accounts, setAccounts] = useState(listAccounts);
  const [chosen, setChosen] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [wrong, setWrong] = useState(false);
  const [busy, setBusy] = useState(false);
  const account = accounts.find((a) => a.userId === chosen);

  const enter = (a: Account) => {
    activate(a.userId);
    onDone(a);
  };

  if (account?.pin) {
    const left = MAX_WRONG_PINS - (account.wrongPins ?? 0);
    const blocked = left <= 0;
    return (
      <AuthFrame>
        <div>
          <BackButton onClick={() => { setChosen(null); setPin(''); setWrong(false); }} />
          <h1 className="text-3xl font-bold">{t('auth.pinFor', { name: account.name })}</h1>
          {(wrong || blocked) && (
            <p role="alert" className="mt-2 font-medium text-danger">{blocked ? t('auth.pinBlocked') : t('auth.wrongPin', { count: left })}</p>
          )}
        </div>
        {blocked ? (
          <Button size="lg" onClick={() => onOther(account.email)}>{t('auth.signIn')}</Button>
        ) : (
          <form className="grid gap-5" onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const ok = await checkPin(account, pin);
            setBusy(false);
            if (ok) return enter(account);
            setAccounts(listAccounts());
            setWrong(true);
            setPin('');
          }}>
            <div className="flex h-12 items-center justify-center gap-3" role="status" aria-label={String(pin.length)}>
              {Array.from({ length: Math.max(4, pin.length) }, (_, i) => (
                <span key={i} className={cn('size-4 rounded-full border-2 border-brand', i < pin.length && 'bg-brand')} />
              ))}
            </div>
            <NumberPad value={pin} onChange={setPin} keepZeros />
            <Button type="submit" size="lg" busy={busy} disabled={pin.length < 4}>{t('auth.signIn')}</Button>
          </form>
        )}
      </AuthFrame>
    );
  }

  return (
    <AuthFrame notice={notice}>
      <div>
        <h1 className="text-3xl font-bold">{t('auth.who')}</h1>
        <p className="mt-2 text-soft">{t('auth.whoText')}</p>
      </div>
      <ul className="grid gap-2">
        {accounts.map((a) => (
          <li key={a.userId}>
            <button type="button" onClick={() => (a.pin ? setChosen(a.userId) : enter(a))}
              className="flex min-h-18 w-full items-center gap-3 rounded-2xl border bg-card p-3 text-left transition hover:border-ring">
              <Avatar name={a.name} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{a.name}</span>
                <span className="block truncate text-sm text-soft">{a.email}</span>
              </span>
              {a.pin ? <Lock className="size-5 text-soft" aria-hidden /> : <ChevronRight className="size-5 text-soft" aria-hidden />}
            </button>
          </li>
        ))}
      </ul>
      <Button variant="outline" size="lg" onClick={() => onOther()}><UserPlus aria-hidden />{t('auth.another')}</Button>
    </AuthFrame>
  );
}

export function Avatar({ name }: { name: string }) {
  const initials = name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
  return <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-tint font-display font-bold text-link">{initials}</span>;
}
