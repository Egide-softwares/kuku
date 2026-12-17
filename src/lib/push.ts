import type { SupabaseClient } from '@supabase/supabase-js';
import { isInstalled, isIos } from './install';

// Push messages for this browser. The address belongs to the browser, so people who share a phone each
// save it under their own name.

export type PushState = 'on' | 'off' | 'blocked' | 'unsupported' | 'ios';
const KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;

async function worker() {
  return 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration().catch(() => undefined) : undefined;
}

export async function pushState(client: SupabaseClient): Promise<PushState> {
  if (isIos && !isInstalled()) return 'ios';
  const registration = await worker();
  if (!KEY || !registration?.pushManager || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const address = await registration.pushManager.getSubscription();
  if (!address) return 'off';
  const { data } = await client.from('push_subscriptions').select('id').eq('endpoint', address.endpoint);
  return data?.length ? 'on' : 'off';
}

/** Call it from a tap: browsers only ask for permission then. */
export async function turnOnPush(client: SupabaseClient): Promise<PushState> {
  if ((await Notification.requestPermission()) !== 'granted') return 'blocked';
  const registration = await worker();
  if (!registration) return 'unsupported';
  const subscribe = () => registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: KEY });
  // An address made with another key cannot be used any more.
  const address = await subscribe().catch(async (error: unknown) => {
    const old = await registration.pushManager.getSubscription();
    if (!old) throw error;
    await old.unsubscribe();
    return subscribe();
  });
  const { endpoint, keys } = address.toJSON();
  const { error } = await client.rpc('save_push', { p_endpoint: endpoint, p_p256dh: keys!.p256dh, p_auth: keys!.auth, p_label: navigator.userAgent.slice(0, 100) });
  if (error) throw error;
  return 'on';
}

/** Only for this person. Someone else on the same phone keeps theirs. */
export async function turnOffPush(client: SupabaseClient) {
  const address = await (await worker())?.pushManager?.getSubscription();
  if (!address) return;
  const { error } = await client.rpc('drop_push', { p_endpoint: address.endpoint });
  if (error) throw error;
}
