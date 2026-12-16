import { useQuery } from '@powersync/react';
import { useEffect, useRef, useState } from 'react';
import { dropPhoto, loadPhoto, photosHere } from '@/lib/photos';
import { photoArrived } from './actions';
import type { AttachmentRow } from './schema';
import { useSession } from './session';

const BUCKET = 'photos';

/** Sends pictures after their records have arrived, one at a time. */
export function PhotoUploader() {
  const { account, client, db } = useSession();
  const [retry, setRetry] = useState(0);
  const { data } = useQuery<AttachmentRow>(
    `SELECT * FROM attachments
     WHERE created_by = ? AND upload_status = 'waiting' AND received_at IS NOT NULL ORDER BY recorded_at`,
    [account.userId],
  );
  const busy = useRef(false);

  useEffect(() => {
    const again = () => setRetry((n) => n + 1);
    const timer = setInterval(again, 60_000);
    window.addEventListener('online', again);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', again);
    };
  }, []);

  useEffect(() => {
    if (!data.length || !navigator.onLine || busy.current) return;
    busy.current = true;
    void (async () => {
      for (const { id, file_path } of data) {
        const photo = await loadPhoto(account.userId, id);
        if (!photo) continue; // taken on this person's other phone
        const { error } = await client.storage.from(BUCKET).upload(file_path!, photo, { contentType: 'image/jpeg' });
        // Already there means the first answer got lost. That is a success.
        if (error && !/exists|duplicate/i.test(error.message)) return;
        await photoArrived(db, id);
        await dropPhoto(account.userId, id);
      }
    })().catch(() => undefined).finally(() => { // whatever failed is tried again in a minute
      busy.current = false;
    });
  }, [data, retry, account.userId, client, db]);
  return null;
}

/** An address the browser can show: from this device if the picture is still here, otherwise from the server. */
export function usePhoto(attachment: AttachmentRow) {
  const { account, client } = useSession();
  const { id, file_path, upload_status } = attachment;
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let local: string | undefined;
    let stopped = false;
    void (async () => {
      const photo = await loadPhoto(account.userId, id).catch(() => undefined);
      if (stopped) return;
      if (photo) return setUrl((local = URL.createObjectURL(photo)));
      if (upload_status !== 'uploaded') return;
      const { data } = await client.storage.from(BUCKET).createSignedUrl(file_path!, 3600);
      if (!stopped && data) setUrl(data.signedUrl);
    })();
    return () => {
      stopped = true;
      if (local) URL.revokeObjectURL(local);
    };
  }, [account.userId, client, id, file_path, upload_status]);
  return url;
}

/** Pictures that would be lost if this device were cleared now. */
export function usePhotosOnlyHere() {
  const { account } = useSession();
  const { data } = useQuery<{ id: string }>(
    `SELECT id FROM attachments WHERE created_by = ? AND upload_status = 'waiting'`, [account.userId]);
  const [count, setCount] = useState(0);
  useEffect(() => {
    let stopped = false;
    void photosHere(account.userId).catch((): IDBValidKey[] => []).then((here) => {
      if (!stopped) setCount(data.filter((a) => here.includes(a.id)).length);
    });
    return () => {
      stopped = true;
    };
  }, [data, account.userId]);
  return count;
}
