// The static routes share a shell and a single stylesheet. Leave their canvas,
// controls and keyboard navigation in place while replacing main.
export function navigation(leave: () => void, enter: () => void) {
  let pending: AbortController | undefined;
  let current = location.pathname;
  const original = history.scrollRestoration;
  history.scrollRestoration = 'manual';
  const positions = new Map<string, number>();
  const menu = document.querySelector('details')!;
  async function visit(url: URL, pop = false) {
    pending?.abort();
    const request = (pending = new AbortController());
    const timer = setTimeout(() => request.abort('timeout'), 4500);
    try {
      const response = await fetch(url, { signal: request.signal, cache: 'no-cache' });
      if (!response.ok) throw Error();
      const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
      const next = doc.querySelector('main');
      if (request.signal.aborted) return;
      if (!next) throw Error('Missing main');
      positions.set(current, scrollY);
      leave();
      menu.open = false;
      if (!pop) history.pushState(null, '', url);
      current = url.pathname;
      document.querySelector('main')!.replaceWith(next);
      document.title = doc.title;
      for (const key of [
        'link[rel=canonical]',
        'meta[name=description]',
        'meta[property="og:title"]',
        'meta[property="og:description"]',
      ]) {
        document.querySelector(key)?.replaceWith(doc.querySelector(key)!);
      }
      document.querySelectorAll<HTMLAnchorElement>('.site-head a:not(.brand)').forEach((a) => {
        if (a.pathname === current) a.setAttribute('aria-current', 'page');
        else a.removeAttribute('aria-current');
      });
      window.scrollTo(0, pop ? (positions.get(current) ?? 0) : 0);
      next.focus({ preventScroll: true });
      enter();
    } catch {
      if (!request.signal.aborted || request.signal.reason === 'timeout') location.assign(url);
    } finally {
      clearTimeout(timer);
    }
  }
  function click(e: MouseEvent) {
    const a = (e.target as Element).closest('a');
    if (
      !a ||
      e.defaultPrevented ||
      e.button ||
      e.ctrlKey ||
      e.altKey ||
      e.shiftKey ||
      e.metaKey ||
      a.target ||
      a.hasAttribute('download') ||
      a.origin !== location.origin ||
      a.hash ||
      a.search ||
      !/^\/(?:(?:events|about|projects|join|team)\/)?$/.test(a.pathname)
    )
      return;
    e.preventDefault();
    void visit(new URL(a.href));
  }
  function back() {
    if (location.pathname !== current) void visit(new URL(location.href), true);
  }
  document.addEventListener('click', click);
  window.addEventListener('popstate', back);
  return () => {
    pending?.abort();
    document.removeEventListener('click', click);
    window.removeEventListener('popstate', back);
    history.scrollRestoration = original;
  };
}
