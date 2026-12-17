import { useQuery } from '@powersync/react';
import { useEffect, useMemo, useState } from 'react';
import type { Target } from '@/domain/health';
import type { BatchReport, FarmReport, Guide } from '@/domain/reports';
import { useFarm } from './farm';
import { useSession } from './session';

// Reports are worked out on the server, because phones do not keep the whole history.

interface Answer<T> { data?: T; error?: unknown; loading: boolean; again: () => void }

/** Asks the server once for each key. The last answer stays on screen while the next one is on its way. */
export function useOnline<T>(key: string, ask: () => PromiseLike<{ data: unknown; error: unknown }>): Answer<T> {
  const [state, setState] = useState<{ key?: string; data?: T; error?: unknown }>({});
  const [round, setRound] = useState(0);
  const wanted = `${key}#${round}`;
  useEffect(() => {
    let left = false;
    void Promise.resolve(ask()).then(
      ({ data, error }) => { if (!left) setState((s) => ({ key: wanted, data: error ? s.data : (data as T), error: error ?? undefined })); },
      (error: unknown) => { if (!left) setState((s) => ({ ...s, key: wanted, error })); });
    return () => { left = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says everything the question depends on
  }, [wanted]);
  return { data: state.data, error: state.key === wanted ? state.error : undefined, loading: state.key !== wanted, again: () => setRound((n) => n + 1) };
}

export function useFarmReport(from: string, to: string) {
  const farm = useFarm();
  const { client } = useSession();
  return useOnline<FarmReport>(`${farm.id}:${from}:${to}`, () => client.rpc('farm_report', { p_farm: farm.id, p_from: from, p_to: to }));
}

/** The breed guides are on the device. */
export function useGuideTargets() {
  const farm = useFarm();
  const { data } = useQuery<Target & { breed_id: string }>('SELECT * FROM breed_targets WHERE farm_id = ?', [farm.id]);
  return useMemo(() => {
    const targets: Guide['targets'] = new Map();
    for (const row of data) targets.set(row.breed_id, [...(targets.get(row.breed_id) ?? []), row]);
    return targets;
  }, [data]);
}

export const guideOf = (batches: FarmReport['batches'], targets: Guide['targets'], today: string): Guide => ({ batches: new Map(batches.map((b) => [b.id, b])), targets, today });
export type { BatchReport };
