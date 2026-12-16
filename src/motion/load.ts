import assets from './generated/assets.json';

type Modules = { light: typeof import('./light'); scene: typeof import('./scene') };
type Name = keyof Modules;
type Connection = EventTarget & {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  rtt?: number;
};
export const connection = (navigator as Navigator & { connection?: Connection }).connection;
const modules = new Map<Name, unknown>();
const cacheName = 'cbit-motion-v1';
const minMbps = 1.5;

function canDownload(qa: boolean, manual: boolean) {
  if (
    !navigator.onLine ||
    connection?.saveData ||
    /^(slow-2g|2g)$/.test(connection?.effectiveType ?? '') ||
    (!manual && (connection?.effectiveType === '3g' ||
    (connection?.downlink ?? Infinity) < minMbps ||
    (connection?.rtt ?? 0) > 300))
  )
    return false;
  if (qa) return true;

  // Use the two latest substantial same-origin transfers, including light before scene.
  // Ignore cache hits, header-only revalidations, tiny icons and stale samples.
  const entries = [
    ...performance.getEntriesByType('navigation'),
    ...performance.getEntriesByType('resource'),
  ] as PerformanceResourceTiming[];
  const samples = entries
    .filter(
      (entry) =>
        entry.name.startsWith(location.origin + '/') &&
        entry.transferSize > 300 &&
        entry.encodedBodySize >= 4096 &&
        performance.now() - entry.responseEnd < 30000,
    )
    .sort((a, b) => b.responseEnd - a.responseEnd)
    .slice(0, 2);
  return (
    (manual || samples.length === 2) &&
    samples.every((entry) => {
      // A small image can spend most of its request waiting for a cellular round trip.
      // Bound that wait separately and keep excess latency in the rate calculation.
      const wait = entry.responseStart - entry.requestStart;
      const ms = Math.max(1, entry.responseEnd - entry.requestStart - Math.min(wait, 200));
      return wait >= 0 && wait <= 350 && entry.encodedBodySize * 8 >= ms * minMbps * 1000;
    })
  );
}

async function assetCache() {
  try {
    return await caches.open(cacheName);
  } catch {
    return undefined;
  }
}

async function readCached(url: string, cache: Cache | undefined, signal: AbortSignal) {
  const saved = await cache?.match(url).catch(() => undefined);
  if (saved) return saved;
  // A marker only warrants a cache-only lookup. It never authorizes a transfer.
  try {
    if (!localStorage.getItem('motion:' + url)) return;
  } catch {
    /* Storage blocked. */
  }
  const response = await fetch(url, { mode: 'same-origin', cache: 'only-if-cached', signal }).catch(
    () => undefined,
  );
  return response?.ok ? response : undefined;
}

async function download(url: string, timeout: number, signal: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    const response = await fetch(url, {
      mode: 'same-origin',
      cache: 'force-cache',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error('Motion asset unavailable');
    return await response.blob(); // Keep the deadline active through the final byte.
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

export async function load<N extends Name>(
  name: N,
  signal: AbortSignal,
  qa: boolean,
  canMount: () => boolean = () => true,
  manual = false,
): Promise<Modules[N] | undefined> {
  signal.throwIfAborted();
  const ready = modules.get(name) as Modules[N] | undefined;
  if (ready) return canMount() ? ready : undefined;

  const asset = assets[name];
  const url = new URL(import.meta.env.BASE_URL + asset.path, location.origin).href;
  const cache = await assetCache();
  const saved = await readCached(url, cache, signal);
  signal.throwIfAborted();
  if ((!saved && !canDownload(qa, manual)) || !canMount()) return;

  const blob = saved ? await saved.blob() : await download(url, name === 'light' ? 2200 : 3000, signal);
  signal.throwIfAborted();
  if (!saved && !canDownload(qa, manual)) return;
  if (blob.size !== asset.bytes || !/(?:java|ecma)script/i.test(blob.type)) {
    if (saved) await cache?.delete(url).catch(() => {});
    return;
  }

  const objectURL = URL.createObjectURL(blob);
  try {
    const module: Modules[N] = await import(/* @vite-ignore */ objectURL);
    modules.set(name, module);
    if (!saved) {
      try {
        localStorage.setItem('motion:' + url, '1');
      } catch {
        /* Storage blocked. */
      }
      await cache?.put(url, new Response(blob)).catch(() => {});
    }
    signal.throwIfAborted();
    return module;
  } finally {
    URL.revokeObjectURL(objectURL);
  }
}
