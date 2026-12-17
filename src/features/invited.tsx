import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui';
import { activeAccount, guest, type Account } from '@/lib/accounts';
import { errorText } from '@/lib/format';
import { AuthFrame, SignIn } from './auth';

export interface Invitation { id: string; farm_name: string; role_code: string; email: string; has_account: boolean }

/** The link an owner shares. The invitation is after the #, so it never reaches the logs of a web server. */
export const inviteLink = (id: string) => `${location.origin}/#invite=${id}`;
export const invitedBy = (hash: string) => /^#invite=([0-9a-f-]{36})$/.exec(hash)?.[1];

/** Opened from an invitation link: create an account for exactly this address, or sign in with it. */
export function Invited({ id, onDone, onLeave }: { id: string; onDone: (account: Account) => void; onLeave: () => void }) {
  const { t } = useTranslation();
  const [invite, setInvite] = useState<Invitation | null>();
  const [error, setError] = useState<unknown>();
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let left = false;
    void guest.rpc('invite_details', { p_invite: id }).then(({ data, error }) => {
      if (left) return;
      setError(error ?? undefined);
      if (error) return;
      const found = (data as Omit<Invitation, 'id'>[])[0];
      const account = activeAccount();
      // Already signed in here as the person who is invited.
      if (found && account?.email.toLowerCase() === found.email) return onDone(account);
      setInvite(found ? { ...found, id } : null);
    });
    return () => { left = true; };
  }, [id, tries, onDone]);

  if (invite) return <SignIn email={invite.email} invite={invite} onDone={onDone} onBack={onLeave} />;
  return (
    <AuthFrame>
      {error !== undefined ? (
        <>
          <p role="alert" className="font-medium text-danger">{errorText(t, error)}</p>
          <Button size="lg" onClick={() => setTries((n) => n + 1)}>{t('farms.tryAgain')}</Button>
        </>
      ) : invite === null ? (
        <>
          <div>
            <h1 className="text-3xl font-bold">{t('farms.linkOver')}</h1>
            <p className="mt-2 text-soft">{t('farms.linkOverText')}</p>
          </div>
          <Button size="lg" onClick={onLeave}>{t('auth.backToSignIn')}</Button>
        </>
      ) : <p role="status" className="text-soft">{t('common.loading')}</p>}
    </AuthFrame>
  );
}
