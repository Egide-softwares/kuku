// Remembers errors nobody expected until they can be sent, with the next report of this device.

export interface AppError { message: string; stack?: string; path: string }
const KEY = 'pf.errors';
const DEVICE = 'pf.device';
export const BUILD = __BUILD__;

// Normal without internet, or harmless.
const NOISE = /ResizeObserver loop|Failed to fetch|NetworkError|Load failed|AbortError|Not signed in|Signed out while uploading|dynamically imported module/i;

const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as AppError[];
  } catch {
    return [];
  }
};

export function noteError(error: unknown) {
  const e = error instanceof Error ? error : new Error(typeof error === 'string' ? error : JSON.stringify(error) ?? 'Unknown');
  const message = `${e.name}: ${e.message}`.slice(0, 500);
  const known = read();
  if (NOISE.test(message) || known.length >= 20 || known.some((k) => k.message === message)) return;
  // Ids of records in the address are of no use to anyone reading the list.
  localStorage.setItem(KEY, JSON.stringify([...known, { message, stack: e.stack?.slice(0, 4000), path: location.pathname.replace(/[0-9a-f-]{36}/g, ':id') }]));
}

export function watchErrors() {
  addEventListener('error', (e) => noteError(e.error ?? e.message));
  addEventListener('unhandledrejection', (e) => noteError(e.reason));
}

export const waitingErrors = read;
export function forgetErrors(sent: AppError[]) {
  const done = new Set(sent.map((e) => e.message));
  localStorage.setItem(KEY, JSON.stringify(read().filter((e) => !done.has(e.message))));
}

export function deviceId() {
  let id = localStorage.getItem(DEVICE);
  if (!id) localStorage.setItem(DEVICE, (id = crypto.randomUUID()));
  return id;
}

export function deviceLabel(agent = navigator.userAgent) {
  const system = /Android [\d.]+/.exec(agent)?.[0] ?? (/iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Windows/.test(agent) ? 'Windows' : /Mac OS/.test(agent) ? 'Mac' : /Linux/.test(agent) ? 'Linux' : '');
  const browser = /Edg\//.test(agent) ? 'Edge' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : '';
  return [system, browser].filter(Boolean).join(', ') || 'Unknown';
}
