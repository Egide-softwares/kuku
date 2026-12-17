import { useQuery, useStatus } from '@powersync/react';
import { useEffect } from 'react';
import { BUILD, deviceId, deviceLabel, forgetErrors, waitingErrors } from '@/lib/monitor';
import { oldestWaiting, reportDevice, type WaitingMark } from './report-device';
import { useSession } from './session';

const EVERY = 10 * 60_000;

/** Tells the server how this device is doing, so that a manager hears about records that do not get through. */
export function DeviceReporter() {
  const { account, client, db } = useSession();
  const { connected } = useStatus();
  const { data } = useQuery<{ waits: number }>('SELECT EXISTS (SELECT 1 FROM ps_crud) AS waits');
  const waits = !!data[0]?.waits;
  useEffect(() => {
    const key = `pf.waiting.${account.userId}`;
    let left = false;
    const tell = async () => {
      const before = JSON.parse(localStorage.getItem(key) ?? 'null') as WaitingMark | null;
      const state = await oldestWaiting(db, before);
      localStorage.setItem(key, JSON.stringify(state.mark));
      if (left || !navigator.onLine) return;
      const errors = waitingErrors();
      if (await reportDevice(client, { device: deviceId(), label: deviceLabel(), version: BUILD, errors }, state)) forgetErrors(errors);
    };
    const run = () => void tell().catch(() => undefined);
    // A record on its way out is not worth a report, so wait a little.
    const first = setTimeout(run, 5000);
    const timer = setInterval(run, EVERY);
    return () => { left = true; clearTimeout(first); clearInterval(timer); };
  }, [account.userId, client, db, connected, waits]);
  return null;
}
