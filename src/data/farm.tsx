import { useQuery } from '@powersync/react';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { farmDate } from '@/domain/dates';
import { readSettings, type FarmSettings } from '@/domain/settings';
import { useSession } from './session';

export type Permission =
  | 'users.manage' | 'house.manage' | 'house.all' | 'batch.open' | 'batch.close.request'
  | 'approval.decide' | 'record.enter' | 'record.correct.any' | 'record.correct.own_same_day' | 'stock.adjust'
  | 'feedplan.edit' | 'feedplan.activate' | 'medplan.draft' | 'medplan.activate' | 'vet.record' | 'treatment.start'
  | 'medication.give' | 'withdrawal.shorten' | 'alerts.manage' | 'reports.view' | 'audit.view';

interface MyFarm {
  id: string;
  name: string;
  location: string | null;
  time_zone: string;
  settings: string | null;
  role_code: string;
  permissions: string | null;
}

interface Farm extends Omit<MyFarm, 'settings' | 'permissions'> {
  settings: FarmSettings & { alert_phone?: string };
  userId: string;
  /** Today in the farm's time zone. */
  today: string;
  /** Screens ask for a permission, never for a role. */
  can: (permission: Permission) => boolean;
  all: MyFarm[];
  choose: (id: string) => void;
}

const FarmContext = createContext<Farm | null>(null);
const CHOSEN = 'pf.farm'; // and a dot and the person: people who share a phone can work in different farms

export function FarmProvider({ fallback, loading, children }: { fallback: ReactNode; loading: ReactNode; children: ReactNode }) {
  const { account } = useSession();
  const [chosen, setChosen] = useState(() => localStorage.getItem(`${CHOSEN}.${account.userId}`) ?? localStorage.getItem(CHOSEN));
  const { data: farms, isLoading } = useQuery<MyFarm>(
    // Permissions come in the same query, so no screen ever sees a farm without them.
    `SELECT f.id, f.name, f.location, f.time_zone, f.settings, m.role_code,
       (SELECT group_concat(permission_code) FROM role_permissions p WHERE p.role_code = m.role_code) AS permissions
     FROM farms f JOIN farm_members m ON m.farm_id = f.id
     WHERE m.user_id = ? AND m.status = 'active' ORDER BY f.name`,
    [account.userId],
  );
  const farm = farms.find((f) => f.id === chosen) ?? farms[0];

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const today = farm ? farmDate(new Date(now), farm.time_zone) : '';

  const choose = useCallback((id: string) => {
    localStorage.setItem(`${CHOSEN}.${account.userId}`, id);
    setChosen(id);
  }, [account.userId]);

  const value = useMemo<Farm | null>(() => {
    if (!farm) return null;
    const allowed = new Set(farm.permissions?.split(','));
    return {
      ...farm,
      settings: readSettings(farm.settings),
      userId: account.userId,
      today,
      can: (p) => allowed.has(p),
      all: farms,
      choose,
    };
  }, [farm, farms, account.userId, today, choose]);

  if (isLoading) return loading;
  if (!value) return fallback;
  return <FarmContext.Provider value={value}>{children}</FarmContext.Provider>;
}

/** Managers correct anything. Others correct only what they recorded themselves, on the same day. */
export function useCanCorrect() {
  const farm = useFarm();
  return (record: { created_by: string | null; recorded_at: string | null; is_corrected?: number }) =>
    !record.is_corrected &&
    (farm.can('record.correct.any') ||
      (farm.can('record.correct.own_same_day') && record.created_by === farm.userId &&
        farmDate(record.recorded_at!, farm.time_zone) === farm.today));
}

export function useFarm() {
  const farm = useContext(FarmContext);
  if (!farm) throw new Error('useFarm needs a FarmProvider');
  return farm;
}

/** Who is writing, for the functions in actions.ts. */
export function useWho() {
  const farm = useFarm();
  return { farmId: farm.id, userId: farm.userId, today: farm.today };
}
