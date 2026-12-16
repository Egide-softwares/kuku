import { PowerSyncContext, useQuery, useStatus } from '@powersync/react';
import { PowerSyncDatabase, WASQLiteVFS } from '@powersync/web';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { dropAllPhotos } from '@/lib/photos';
import { clientFor, forgetAccount, updateAccount, type Account } from '@/lib/accounts';
import { AppSchema } from './schema';
import { uploadNext } from './upload';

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
}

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
  onGone: (reason: 'removed' | 'signed-out') => void;
  children: ReactNode;
}) {
  const [account, setAccount] = useState(initial);
  const [expired, setExpired] = useState(false);
  const client = clientFor(account.userId);
  const db = databaseFor(account.userId);

  useEffect(() => {
    let refresh = false;
    void db.connect({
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
      upload: ({ database }) => uploadNext(database, client, account.userId),
    });
    void navigator.storage?.persist?.();
    return () => void db.disconnect();
  }, [account.userId, client, db]);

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
        await db.disconnectAndClear();
        await dropAllPhotos(account.userId);
        await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
        forgetAccount(account.userId);
        onGone('signed-out');
      },
    }),
    [account, client, db, expired, onGone],
  );

  return (
    <PowerSyncContext.Provider value={db}>
      <SessionContext.Provider value={session}>
        <RemovedWatcher onGone={onGone} />
        {children}
      </SessionContext.Provider>
    </PowerSyncContext.Provider>
  );
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession needs a SessionProvider');
  return session;
}

/** Wipes the device when a fresh sync shows that this person is no longer in any farm. */
function RemovedWatcher({ onGone }: { onGone: (reason: 'removed') => void }) {
  const { account, remember, db, client } = useSession();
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
      await db.disconnectAndClear();
      await dropAllPhotos(account.userId);
      await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
      forgetAccount(account.userId);
      onGone('removed');
    })();
  }, [isLoading, farms, waiting, fresh, account, remember, db, client, onGone]);
  return null;
}
