import { PowerSyncContext, useQuery, useStatus } from '@powersync/react';
import { PowerSyncDatabase, WASQLiteVFS } from '@powersync/web';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { dropAllPhotos } from '@/lib/photos';
import { turnOffPush } from '@/lib/push';
import { clientFor, forgetAccount, updateAccount, type Account } from '@/lib/accounts';
import { needsCode } from '@/lib/two-step';
import { LanguageSync } from './language';
import { AppSchema } from './schema';
import { DeviceReporter } from './reporter';
import { LoginEnded, uploadNext } from './upload';

const powerSyncEndpoint = import.meta.env.VITE_POWERSYNC_URL as string;

interface Session {
  account: Account;
  /** Updates what this device remembers about the person. */
  remember: (change: Partial<Account>) => void;
  client: SupabaseClient;
  db: PowerSyncDatabase;
  /** The server no longer accepts this login. Records stay here until the person signs in again. */
  expired: boolean;
  /** Removes everything this person has on the device. Callers check for waiting records first. */
  wipe: () => Promise<void>;
  /** Pauses syncing while the login itself changes, so that no moment passes with a login the server refuses. */
  relogin: (change: () => Promise<void>) => Promise<void>;
}

type Gone = 'removed' | 'signed-out' | 'sign-in';
const SessionContext = createContext<Session | null>(null);

const open = new Map<string, PowerSyncDatabase>();

function databaseFor(userId: string) {
  let db = open.get(userId);
  if (!db) {
    db = new PowerSyncDatabase({
      schema: AppSchema,
      // OPFS works on Android and iPhone alike. If it is missing, opening fails loudly rather than keeping
      // farm records in memory, where closing the app would lose them.
      database: {
        dbFilename: `farm-${userId}.db`,
        vfs: WASQLiteVFS.OPFSCoopSyncVFS,
        // The browser pane in the Claude app cannot start the worker that tabs share. Development only.
        ...(import.meta.env.DEV && navigator.userAgent.includes(' Claude/') && { enableMultiTabs: false }),
      },
    });
    open.set(userId, db);
  }
  return db;
}

export function SessionProvider({ account: initial, onGone, children }: {
  account: Account;
  onGone: (reason: Gone) => void;
  children: ReactNode;
}) {
  const [account, setAccount] = useState(initial);
  const [expired, setExpired] = useState(false);
  const client = clientFor(account.userId);
  const db = databaseFor(account.userId);

  const connect = useCallback(() => {
    let refresh = false;
    return db.connect({
      powerSyncEndpoint,
      authenticator: {
        resolveCredentials: async () => {
          const { data, error } = refresh ? await client.auth.refreshSession() : await client.auth.getSession();
          if (data.session) {
            refresh = false;
            setExpired(false);
            return data.session.access_token;
          }
          // No answer from the server is normal offline. A clear refusal means signing in again.
          if (!error || (error.status && error.status >= 400 && error.status < 500)) setExpired(true);
          throw error ?? new Error('Not signed in');
        },
        invalidateCredentials: () => {
          refresh = true;
        },
      },
      upload: ({ database }) => uploadNext(database, client, account.userId).catch(async (error: unknown) => {
        if (error instanceof LoginEnded) {
          await client.auth.refreshSession(); // drops what is left of the old login
          setExpired(true);
        }
        throw error;
      }),
    });
  }, [account.userId, client, db]);
  useEffect(() => {
    void connect();
    void navigator.storage?.persist?.();
    return () => void db.disconnect();
  }, [connect, db]);

  const session = useMemo<Session>(
    () => ({
      account,
      remember: (change) => {
        updateAccount(account.userId, change);
        setAccount((a) => ({ ...a, ...change }));
      },
      client,
      db,
      expired,
      wipe: async () => {
        await turnOffPush(client).catch(() => undefined);
        await db.disconnectAndClear();
        await dropAllPhotos(account.userId);
        await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
        forgetAccount(account.userId);
        onGone('signed-out');
      },
      relogin: async (change) => {
        await db.disconnect();
        try {
          await change();
        } finally {
          await connect();
        }
      },
    }),
    [account, client, connect, db, expired, onGone],
  );

  return (
    <PowerSyncContext.Provider value={db}>
      <SessionContext.Provider value={session}>
        <RemovedWatcher onGone={onGone} />
        <LanguageSync />
        <DeviceReporter />
        {children}
      </SessionContext.Provider>
    </PowerSyncContext.Provider>
  );
}

/** For parts that are also shown before anybody signs in. */
export const useMaybeSession = () => useContext(SessionContext);

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider');
  return session;
}

/** Wipes the device when a fresh sync shows that this person is no longer in any farm. */
function RemovedWatcher({ onGone }: { onGone: (reason: Gone) => void }) {
  const { account, remember, db, client, relogin } = useSession();
  const status = useStatus();
  const [startedAt] = useState(() => Date.now());
  const { data, isLoading } = useQuery<{ farms: number; waiting: number }>(
    `SELECT (SELECT COUNT(*) FROM farm_members WHERE user_id = ? AND status = 'active') AS farms,
            (SELECT COUNT(*) FROM ps_crud) AS waiting`,
    [account.userId],
  );
  const farms = data[0]?.farms ?? 0;
  const waiting = data[0]?.waiting ?? 0;
  const fresh = status.connected && (status.lastSyncedAt?.getTime() ?? 0) > startedAt;

  useEffect(() => {
    if (isLoading) return;
    if (farms > 0) {
      if (!account.hadFarm) remember({ hadFarm: true });
      return;
    }
    if (!account.hadFarm || !fresh || waiting > 0) return;
    void (async () => {
      // No farm can also mean that this login is no longer enough: two-step login was turned on elsewhere.
      const { error } = await client.auth.refreshSession();
      if (error) {
        if (error.status && error.status >= 400 && error.status < 500) onGone('sign-in');
        return;
      }
      const { data: still, error: unsure } = await client.from('farm_members').select('id').eq('user_id', account.userId).eq('status', 'active').limit(1);
      if (unsure) return;
      if (still.length) return relogin(async () => undefined);
      if (await needsCode(client)) return onGone('sign-in');
      await db.disconnectAndClear();
      await dropAllPhotos(account.userId);
      await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
      forgetAccount(account.userId);
      onGone('removed');
    })();
  }, [isLoading, farms, waiting, fresh, account, remember, db, client, relogin, onGone]);
  return null;
}
