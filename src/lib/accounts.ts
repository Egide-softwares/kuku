// People signed in on this device. Each has their own login session and their own database file, so what
// one person recorded is never uploaded in another person's name.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { asLanguage, type Language } from '@/i18n';

export interface Account {
  userId: string;
  email: string;
  name: string;
  /** This person's own language. The device has another, for when nobody is signed in. */
  language?: Language;
  /** Chosen here, and not yet in their profile on the server. */
  languageUnsent?: boolean;
  /** The last language this device got from their profile. */
  languageSeen?: Language;
  /** Set once this device has held farm data, so losing the membership means: wipe. */
  hadFarm?: boolean;
  pin?: { salt: string; hash: string };
  wrongPins?: number;
}

const KEY = 'pf.accounts';
const ACTIVE = 'pf.active';
const UNLOCKED = 'pf.unlocked';
export const MAX_WRONG_PINS = 5;

const url = import.meta.env.VITE_SUPABASE_URL as string;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export function listAccounts(): Account[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Account[];
  } catch {
    return [];
  }
}

export function updateAccount(userId: string, change: Partial<Account>) {
  localStorage.setItem(KEY, JSON.stringify(listAccounts().map((a) => (a.userId === userId ? { ...a, ...change } : a))));
}

export function saveAccount(account: Account) {
  const others = listAccounts().filter((a) => a.userId !== account.userId);
  const before = listAccounts().find((a) => a.userId === account.userId);
  localStorage.setItem(KEY, JSON.stringify([...others, { ...before, ...account, wrongPins: 0 }]));
}

export function forgetAccount(userId: string) {
  localStorage.setItem(KEY, JSON.stringify(listAccounts().filter((a) => a.userId !== userId)));
  localStorage.removeItem(`pf.auth.${userId}`);
  if (localStorage.getItem(ACTIVE) === userId) localStorage.removeItem(ACTIVE);
}

/** The person to open the app for. Someone with a PIN is asked for it once per browser tab. */
export function activeAccount(): Account | undefined {
  const account = listAccounts().find((a) => a.userId === localStorage.getItem(ACTIVE));
  if (account?.pin && sessionStorage.getItem(UNLOCKED) !== account.userId) return undefined;
  return account;
}

export function activate(userId: string) {
  localStorage.setItem(ACTIVE, userId);
  sessionStorage.setItem(UNLOCKED, userId);
}

export function lock() {
  localStorage.removeItem(ACTIVE);
  sessionStorage.removeItem(UNLOCKED);
}

async function hashPin(pin: string, salt: string) {
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', bytes.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: bytes.encode(salt), iterations: 210_000 },
    key,
    256,
  );
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

/**
 * The PIN tells people apart on a shared phone. It does not replace the login and does not encrypt the
 * data: someone who can read the browser's storage does not need it.
 */
export async function setPin(userId: string, pin: string | null) {
  if (!pin) return updateAccount(userId, { pin: undefined, wrongPins: 0 });
  const salt = crypto.randomUUID();
  updateAccount(userId, { pin: { salt, hash: await hashPin(pin, salt) }, wrongPins: 0 });
}

export async function checkPin(account: Account, pin: string): Promise<boolean> {
  const ok = !!account.pin && (await hashPin(pin, account.pin.salt)) === account.pin.hash;
  updateAccount(account.userId, { wrongPins: ok ? 0 : (account.wrongPins ?? 0) + 1 });
  return ok;
}

const clients = new Map<string, SupabaseClient>();

export function clientFor(userId: string): SupabaseClient {
  let client = clients.get(userId);
  if (!client) {
    client = createClient(url, anonKey, {
      auth: { storageKey: `pf.auth.${userId}`, detectSessionInUrl: false, persistSession: true },
    });
    clients.set(userId, client);
  }
  return client;
}

/** Used before anyone is known: sign in, sign up and links from emails. */
export const guest = createClient(url, anonKey, {
  auth: { storageKey: 'pf.auth.guest', detectSessionInUrl: true, flowType: 'implicit', autoRefreshToken: false },
});

/** Moves a fresh login from the guest client to the person's own client. */
export async function adoptGuestSession(): Promise<Account> {
  const { data } = await guest.auth.getSession();
  const session = data.session;
  if (!session) throw new Error('No session');
  const { error } = await clientFor(session.user.id).auth.setSession(session);
  if (error) throw error;
  localStorage.removeItem('pf.auth.guest');
  const before = listAccounts().find((a) => a.userId === session.user.id);
  const { data: profile } = await clientFor(session.user.id).from('profiles').select('language').eq('id', session.user.id).maybeSingle();
  const language = before?.languageUnsent ? undefined : asLanguage(profile?.language as string | undefined);
  const account: Account = {
    userId: session.user.id,
    email: session.user.email ?? '',
    name: (session.user.user_metadata.full_name as string | undefined) ?? session.user.email ?? '',
    ...(language && { language, languageSeen: language }),
  };
  saveAccount(account);
  activate(account.userId);
  return { ...before, ...account };
}
