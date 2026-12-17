import { useQuery } from '@powersync/react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { asLanguage, setDeviceLanguage, type Language } from '@/i18n';
import { useMaybeSession, useSession } from './session';

/** The language on screen, and how to change it: for the person when signed in, for the device when not. */
export function useLanguage() {
  const { i18n } = useTranslation();
  const session = useMaybeSession();
  const choose = (language: Language) => {
    if (session) session.remember({ language, languageUnsent: true });
    else setDeviceLanguage(language);
    void i18n.changeLanguage(language);
  };
  return { language: i18n.language as Language, choose };
}

/**
 * Keeps the person's language the same here and in their profile, which their other devices and the push
 * messages follow. A choice made offline is sent later.
 */
export function LanguageSync() {
  const { i18n } = useTranslation();
  const { account, remember, client } = useSession();
  const [tries, setTries] = useState(0);
  const { data } = useQuery<{ language: string }>('SELECT language FROM profiles WHERE id = ?', [account.userId]);
  const saved = asLanguage(data[0]?.language);
  const { userId, language, languageUnsent, languageSeen } = account;

  useEffect(() => {
    if (!languageUnsent || !language) return;
    let current = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const retry = () => setTries((n) => n + 1);
    window.addEventListener('online', retry);
    void client.from('profiles').update({ language }).eq('id', userId).then(({ error }) => {
      if (!current) return;
      if (error) again = setTimeout(retry, 30_000);
      else remember({ languageUnsent: false });
    });
    return () => {
      current = false;
      clearTimeout(again);
      window.removeEventListener('online', retry);
    };
    // remember changes with every change of the account; tries is here to try again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [languageUnsent, language, tries, client, userId]);

  useEffect(() => {
    // Only a new value from the server counts. The old one stays in the local copy for a moment after a change.
    if (!saved || saved === languageSeen) return;
    remember({ languageSeen: saved, ...(!languageUnsent && { language: saved }) });
    if (!languageUnsent) void i18n.changeLanguage(saved);
  }, [saved, languageSeen, languageUnsent, remember, i18n]);
  return null;
}
