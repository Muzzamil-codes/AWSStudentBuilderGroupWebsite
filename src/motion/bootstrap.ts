import { connection, load } from './load';

type Tier = 0 | 1 | 2;
const preferenceKey = 'cbit-motion-mode';

function start(panel: HTMLElement, art: HTMLElement, canvas: HTMLCanvasElement) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const buttons = panel.querySelectorAll<HTMLButtonElement>('button[data-mode]');
  const status = panel.querySelector<HTMLElement>('[data-motion-status]');
  const cores = navigator.hardwareConcurrency || 4;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4;
  const device: Tier = cores <= 2 || memory < 2 ? 0 : cores < 4 || memory < 4 ? 1 : 2;
  const query = new URLSearchParams(location.search).get('tier');
  let override = query === '0' || query === '1' || query === '2' ? Number(query) : undefined;
  let lite = false;
  let manual = false;
  try {
    lite = localStorage.getItem(preferenceKey) === 'lite';
  } catch {
    /* Session only. */
  }

  let limit: Tier = 2;
  let pending: AbortController | undefined;
  let stopLight: (() => void) | undefined;
  let stopScene: (() => void) | undefined;
  let gl: WebGL2RenderingContext | null = null;

  function display() {
    const tier = stopScene ? 2 : stopLight ? 1 : 0;
    document.documentElement.dataset.tier = art.dataset.tier = String(tier);
    const restricted = reduced.matches || !!connection?.saveData;
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.mode === (tier ? 'full' : 'lite')));
      button.disabled = restricted || !device;
    }
    const message = restricted
      ? 'Motion disabled by your device preference.'
      : ['Static page.', 'Light motion.', 'Full motion with 3D.'][tier];
    if (status && status.textContent !== message) status.textContent = message;
    panel.title = message;
  }

  function stop(keepLight = false) {
    pending?.abort();
    stopScene?.();
    stopScene = undefined;
    if (!keepLight) {
      stopLight?.();
      stopLight = undefined;
    }
    display();
  }

  function fallback(lost = false) {
    limit = lost || gl?.isContextLost() ? 0 : 1;
    stop(limit === 1);
  }

  async function reconcile() {
    const target =
      reduced.matches || connection?.saveData || gl?.isContextLost()
        ? 0
        : Math.min(device, limit, override ?? (lite ? 0 : 2));
    if (!target) return stop();
    if (stopScene && target === 2) return;
    stop(true);
    pending = new AbortController();
    const { signal } = pending;
    const qa = override !== undefined;
    try {
      if (!stopLight) {
        const light = await load('light', signal, qa, undefined, manual);
        if (!light || signal.aborted) return;
        stopLight = light.mount(art);
        display();
      }
      if (target < 2) return;
      const scene = await load('scene', signal, qa, () => {
        gl ??= canvas.getContext('webgl2', { alpha: true, antialias: false, powerPreference: 'low-power' });
        return !!gl && !gl.isContextLost();
      }, manual);
      if (signal.aborted || !gl) return;
      if (gl.isContextLost()) return fallback(true);
      if (!scene) return;
      const dispose = scene.mount(canvas, gl, (lost = false) => {
        if (!signal.aborted) fallback(lost);
      });
      // A startup fallback can run before mount returns its cleanup.
      if (signal.aborted) return dispose();
      stopScene = dispose;
      display();
    } catch {
      /* Leave the last successfully mounted tier in place. */
    }
  }

  for (const button of buttons)
    button.addEventListener('click', () => {
      lite = button.dataset.mode === 'lite';
      manual = !lite;
      if (override !== undefined) {
        const url = new URL(location.href);
        url.searchParams.delete('tier');
        history.replaceState(history.state, '', url);
        override = undefined;
      }
      try {
        localStorage.setItem(preferenceKey, lite ? 'lite' : 'full');
      } catch {
        /* Session only. */
      }
      limit = 2;
      void reconcile();
    });
  canvas.addEventListener('webglcontextlost', () => fallback(true));
  reduced.addEventListener('change', reconcile);
  connection?.addEventListener('change', reconcile);
  window.addEventListener('online', reconcile);
  window.addEventListener('offline', reconcile);
  window.addEventListener('storage', (event) => {
    if (event.key === preferenceKey || event.key === null) {
      lite = event.newValue === 'lite';
      void reconcile();
    }
  });
  window.addEventListener('pagehide', () => stop());
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) void reconcile();
  });

  display();
  panel.dataset.ready = '';
  const init = () => {
    if (!pending) void reconcile();
  };
  function schedule() {
    if ('requestIdleCallback' in window) window.requestIdleCallback(init, { timeout: 750 });
    else setTimeout(init, 0);
  }
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
}

const panel = document.querySelector<HTMLElement>('[data-motion]');
const art = document.querySelector<HTMLElement>('[data-art]');
const canvas = art?.querySelector('canvas');
const menu = document.querySelector('details');
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && menu?.open) {
    menu.open = false;
    menu.querySelector('summary')?.focus();
  }
});
document.addEventListener('click', (e) => {
  if (menu?.open && !menu.contains(e.target as Node)) menu.open = false;
});
if (panel && art && canvas) start(panel, art, canvas);
