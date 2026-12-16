// Browser-side helpers for scripts/test-site.mjs. Only install this clock in
// functional checks. Keep native scheduling, cancellation and shared frame times.
export function installFrameClock(slow = false) {
  const request = window.requestAnimationFrame.bind(window);
  let previous, time;
  window.requestAnimationFrame = (callback) =>
    request((now) => {
      if (previous === undefined) time = now;
      else if (now !== previous) time += slow ? 80 : Math.min(30, now - previous);
      previous = now;
      callback(time);
    });
}

// Observe from startup so even a one-frame quality level is recorded.
export function observeQuality() {
  const history = (window.qaQuality = []);
  // Measure the point count actually submitted at each level as well as its label.
  const counts = (window.qaPoints = {});
  const proto = WebGL2RenderingContext.prototype;
  const draw = proto.drawArrays;
  proto.drawArrays = function (mode, first, count) {
    if (mode === this.POINTS && this.canvas.matches('[data-art] canvas')) {
      const level = this.canvas.dataset.quality;
      counts[level] = Math.max(counts[level] ?? 0, count);
    }
    return draw.call(this, mode, first, count);
  };
  new MutationObserver(() => {
    const canvas = document.querySelector('[data-art] canvas');
    const tier = document.documentElement?.dataset.tier;
    const live = canvas?.hasAttribute('data-live') ?? false;
    const quality = canvas?.dataset.quality;
    const last = history.at(-1);
    if (last && last.tier === tier && last.live === live && last.quality === quality) return;
    history.push({ tier, live, quality, width: canvas?.width, height: canvas?.height });
  }).observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ['data-tier', 'data-live', 'data-quality'],
  });
}

// Playwright polls in requestAnimationFrame. Copy the live drawing buffer before
// compositing clears it. No preserveDrawingBuffer, screenshots or DOM proxies.
// Settle for rendered frames instead of assuming a fast GPU or a fixed wall time.
export async function sampleScene(page, stage, settleFrames = 16) {
  await page.evaluate(() => {
    window.qaSettling = 0;
  });
  const handle = await page.waitForFunction(
    ({ stage, settleFrames }) => {
      if (++window.qaSettling < settleFrames) return false;
      const canvas = document.querySelector('[data-art] canvas[data-live]');
      if (!canvas || document.documentElement.dataset.tier !== '2')
        throw Error('Lost live scene at stage ' + stage);
      const art = canvas.closest('[data-art]');
      const rect = canvas.getBoundingClientRect();
      const fixed = getComputedStyle(art).position === 'fixed';
      const coversViewport =
        rect.left <= 1 && rect.top <= 1 && rect.right >= innerWidth - 1 && rect.bottom >= innerHeight - 1;
      const visible = canvas.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
      const copy = document.createElement('canvas');
      copy.width = 192;
      copy.height = 128;
      const ctx = copy.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = 'black';
      ctx.fillRect(0, 0, copy.width, copy.height);
      ctx.drawImage(canvas, 0, 0, copy.width, copy.height);
      const { data } = ctx.getImageData(0, 0, copy.width, copy.height);
      const pixels = [];
      let min = 255,
        max = 0;
      for (let i = 0; i < data.length; i += 4) {
        const value = Math.max(data[i], data[i + 1], data[i + 2]);
        min = Math.min(min, value);
        max = Math.max(max, value);
        pixels.push(value);
      }
      // A frame can be skipped during resize or when the renderer rate-limits.
      if (max - min < 12 && window.qaSettling < settleFrames + 5) return false;
      return {
        stage,
        scrollY,
        fixed,
        coversViewport,
        visible,
        pixels,
        min,
        max,
        width: canvas.width,
        height: canvas.height,
        quality: canvas.dataset.quality,
      };
    },
    { stage, settleFrames },
    { polling: 'raf', timeout: 30_000 },
  );
  const sample = await handle.jsonValue();
  await handle.dispose();
  return sample;
}

// Count distinct frames that submitted WebGL draws to the scene, not raw rAF
// callbacks. No clock patch, pixel readback or screenshots during this run.
export async function measureScroll(page) {
  await page.evaluate(() => {
    const canvas = document.querySelector('[data-art] canvas[data-live]');
    const last = document.querySelector('[data-stage="5"]');
    const end = Math.min(
      document.documentElement.scrollHeight - innerHeight,
      scrollY + last.getBoundingClientRect().top + (last.offsetHeight - innerHeight) / 2,
    );
    const meter = (window.qaMeter = { draws: [], end, start: performance.now(), levels: [] });
    let frame;
    const proto = WebGL2RenderingContext.prototype;
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced']) {
      const draw = proto[name];
      proto[name] = function (...args) {
        const result = draw.apply(this, args);
        if (this.canvas === canvas && frame !== document.timeline.currentTime) {
          frame = document.timeline.currentTime;
          meter.draws.push(performance.now());
          if (meter.levels.at(-1) !== canvas.dataset.quality) meter.levels.push(canvas.dataset.quality);
        }
        return result;
      };
    }
  });
  const handle = await page.waitForFunction(
    () => {
      const { draws, start, levels, end } = window.qaMeter;
      const elapsedMs = performance.now() - start;
      const tier = document.documentElement.dataset.tier;
      const live = tier === '2' && !!document.querySelector('[data-art] canvas[data-live]');
      if (live && elapsedMs < 5000) {
        scrollTo({ top: end * Math.min(1, elapsedMs / 4500), behavior: 'instant' });
        return false;
      }
      const gaps = draws
        .slice(1)
        .map((t, i) => t - draws[i])
        .sort((a, b) => a - b);
      const fps = (draws.length * 1000) / elapsedMs;
      return {
        fps,
        frames: draws.length,
        elapsedMs,
        levels,
        tier,
        live,
        scrollY,
        targetY: end,
        p95FrameMs: gaps[Math.ceil(gaps.length * 0.95) - 1] ?? null,
        worstFrameMs: gaps.at(-1) ?? null,
        over33ms: gaps.filter((ms) => ms > 1000 / 30).length,
        over50ms: gaps.filter((ms) => ms > 50).length,
        belowFps: [30, 60].filter((rate) => fps < rate),
      };
    },
    undefined,
    { polling: 'raf', timeout: 30_000 },
  );
  const result = await handle.jsonValue();
  await handle.dispose();
  return result;
}
