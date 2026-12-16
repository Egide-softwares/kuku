import { useSyncExternalStore } from 'react';

interface InstallEvent extends Event { prompt(): Promise<void> }
let waiting: InstallEvent | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  waiting = e as InstallEvent;
  tell();
});
window.addEventListener('appinstalled', () => {
  waiting = null;
  tell();
});

export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || 'standalone' in navigator && navigator.standalone === true;
/** iPhones have no install button, only the Share menu. */
export const isIos = /iPhone|iPad/.test(navigator.userAgent);

export function useInstall() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => waiting);
}
