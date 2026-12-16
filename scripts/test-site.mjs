// Run after npm run build. Every check uses the built site and a loopback HTTP server.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import lighthouse from 'lighthouse';
import { startPreview } from './serve.mjs';
import { installFrameClock, sampleScene, measureScroll, observeQuality } from './qa-motion.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = process.env.QA_OUTPUT || join(root, 'qa');
const screenshots = join(out, 'screenshots');
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');
const sizes = [
  [320, 640],
  [360, 800],
  [390, 844],
  [768, 1024],
  [1440, 900],
];
const desktop = { width: 1440, height: 900 };
const mobile = { width: 360, height: 800 };
const live = '[data-art] canvas[data-live]';
const routes = ['/', '/about/', '/events/', '/projects/', '/team/', '/join/'];
const slow = { kbps: 400, rttMs: 400, cpu: 4 };
const fast = { kbps: 40_000, rttMs: 10, cpu: 1 };
const motionPath = /^\/motion\/(light|scene)\.[a-f0-9]+\.js$/;
const report = {
  started: new Date().toISOString(),
  slow,
  fast,
  checks: [],
  measurements: {},
  scenes: {},
  fps: {},
  screenshots: [],
  diagnostics: [],
};
const save = (name, data) => writeFile(join(out, name), JSON.stringify(data, null, 2) + '\n');

let intercept;
let serverHits = [];
const { server, url } = await startPreview({
  port: 0,
  intercept(event) {
    serverHits.push(event.pathname);
    return intercept?.(event);
  },
});
const executablePath = process.env.CHROMIUM_PATH || chromium.executablePath();
const args = ['--enable-unsafe-swiftshader'];
let browser;
const errors = [];

async function check(name, test) {
  const start = performance.now();
  const errorIndex = errors.length;
  try {
    await test();
    assert.deepEqual(errors.slice(errorIndex), [], 'Unexpected browser errors');
    report.checks.push({ name, passed: true });
    console.log('PASS ' + name);
  } catch (error) {
    report.checks.push({ name, passed: false, error: error.message, diagnostics: errors.slice(errorIndex) });
    console.error('FAIL ' + name + '\n' + error.message);
    process.exitCode = 1;
  } finally {
    report.checks.at(-1).durationMs = Math.round(performance.now() - start);
    await save('results.json', report);
  }
}

function budget(name, measured, limit, unit, exclusive = false) {
  assert.ok(Number.isFinite(measured), name + ' unavailable');
  const passed = exclusive ? measured < limit : measured <= limit;
  report.measurements[name] = { measured, limit, unit, exclusive, passed };
}

// Only substitute browser capability hints. The network/CPU measurements below use CDP.
function configureHints({ connection, weak, memory = 8, noGL }) {
  Object.defineProperties(navigator, {
    deviceMemory: { configurable: true, value: weak ? 1 : memory },
    hardwareConcurrency: { configurable: true, value: weak ? 2 : 8 },
    connection: {
      configurable: true,
      value:
        connection === null
          ? undefined
          : Object.assign(new EventTarget(), {
              saveData: false,
              effectiveType: '4g',
              downlink: 20,
              rtt: 20,
              ...connection,
            }),
    },
  });
  if (noGL) {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
      return /webgl/.test(type) ? null : original.call(this, type, ...rest);
    };
  }
}

async function throttle(cdp, { kbps, rttMs, cpu }) {
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: rttMs,
    downloadThroughput: (kbps * 1000) / 8,
    uploadThroughput: (kbps * 1000) / 8,
    connectionType: 'cellular3g',
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
}

async function visit(options, run) {
  const {
    width = 390,
    height = 844,
    hints = {},
    network = fast,
    noJS = false,
    reduce = false,
    allowedResourceError,
  } = options;
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: options.deviceScaleFactor ?? 1,
    isMobile: width < 768,
    hasTouch: width < 768,
    javaScriptEnabled: !noJS,
    reducedMotion: reduce ? 'reduce' : 'no-preference',
  });
  try {
    await context.addInitScript(configureHints, hints);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.setDefaultNavigationTimeout(30_000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const detail = { url: message.location().url, message: message.text() };
      if (allowedResourceError?.(detail)) report.diagnostics.push(detail);
      else errors.push(detail);
    });
    const cdp = await context.newCDPSession(page);
    await throttle(cdp, network);
    await run(page, cdp, context);
  } finally {
    await context.close();
  }
}

async function go(page, path = '/') {
  const response = await page.goto(url + path, { waitUntil: 'load' });
  assert.equal(response.status(), 200, path);
}
const waitTier = (page, tier) =>
  page.waitForFunction((t) => document.documentElement.dataset.tier === String(t), tier, { timeout: 30_000 });
const assertTier = async (page, tier) =>
  assert.equal(await page.locator('html').getAttribute('data-tier'), String(tier));
const mode = (page, name) => page.locator('[data-mode="' + name + '"]');

async function waitLive(page) {
  await page.locator('html[data-tier="2"] ' + live).waitFor({ timeout: 30_000 });
}

async function screenshot(page, name) {
  const path = join(screenshots, name + '.png');
  await page.screenshot({ path, timeout: 30_000 });
  report.screenshots.push(path.slice(out.length + 1));
}

function observeVitals() {
  const samples = (window.qaVitals = { lcp: 0, events: [], shifts: [], first: [] });
  function watch(type, handle, options = {}) {
    new PerformanceObserver((list) => list.getEntries().forEach(handle)).observe({
      type,
      buffered: true,
      ...options,
    });
  }
  watch('largest-contentful-paint', (entry) => {
    samples.lcp = entry.startTime;
  });
  watch('layout-shift', (entry) => {
    if (!entry.hadRecentInput) samples.shifts.push([entry.startTime, entry.value]);
  });
  const input = (entry) => ({ name: entry.name, id: entry.interactionId, duration: entry.duration });
  watch(
    'event',
    (entry) => {
      if (entry.interactionId) samples.events.push(input(entry));
    },
    { durationThreshold: 16 },
  );
  watch('first-input', (entry) => samples.first.push(input(entry)));
}

async function performanceRun(page, cdp, context) {
  await context.addInitScript(observeVitals);
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await go(page, '/?tier=0');
  await page.waitForFunction(() => window.qaVitals.lcp > 0);
  const menu = page.locator('.mobile-menu summary');
  await menu.tap();
  await menu.tap();
  await page.waitForFunction(() => window.qaVitals.first.length);
  await delay(300); // Let Event Timing deliver the final paint.
  const samples = await page.evaluate(() => ({
    ...window.qaVitals,
    entries: [...performance.getEntriesByType('navigation'), ...performance.getEntriesByType('resource')]
      .filter((e) => e.name.startsWith(location.origin))
      .map((e) => ({
        path: new URL(e.name).pathname,
        type: e.initiatorType,
        bytes: e.encodedBodySize,
        transfer: e.transferSize,
      })),
  }));
  assert.ok(
    samples.entries.every((e) => e.bytes > 0),
    'Expected completed, uncached responses',
  );
  const htmlCSS = samples.entries.filter((e) => e.type === 'navigation' || e.path.endsWith('.css'));
  const bytes = (list) => list.reduce((sum, e) => sum + e.bytes, 0);
  budget('criticalHtmlCss', bytes(htmlCSS), 30_000, 'compressed bytes');
  budget('tier0', bytes(samples.entries), 100_000, 'compressed bytes');
  budget('lcp', samples.lcp, 2500, 'ms');
  let maximum = 0,
    start = -Infinity,
    previous = -Infinity,
    sum = 0;
  for (const [time, shift] of samples.shifts) {
    if (time - start >= 5000 || time - previous >= 1000) {
      start = time;
      sum = 0;
    }
    previous = time;
    sum += shift;
    maximum = Math.max(maximum, sum);
  }
  budget('cls', maximum, 0.05, 'score', true);
  // Fewer than 50 interactions: the largest interaction duration is the INP candidate.
  // The first-input observer includes fast interactions below the event observer's 16ms floor.
  const durations = [...samples.first, ...samples.events].map((e) => e.duration);
  const observed = Math.max(...durations);
  budget('labInteractionUpperBound', Math.max(16, observed), 200, 'ms', true);
  report.vitals = {
    ...samples,
    maxObservedInteractionMs: observed,
    interactions: 'Open and close native mobile navigation',
  };
}

async function screenshotsAndLayout(page, width, height) {
  await go(page, '/?tier=0');
  await waitTier(page, 0);
  await screenshot(page, 'home-' + width + 'x' + height);
  await page.locator('.mobile-menu summary').click();
  const small=await page.evaluate(()=>Array.from(document.querySelectorAll('a,summary,button'))
    .filter(node=>node.checkVisibility({checkVisibilityCSS:true}) && (node.offsetWidth<44 || node.offsetHeight<44))
    .map(node=>node.textContent.trim()));
  assert.deepEqual(small,[], 'Each navigation and action target must be at least 44 px');
  await page.keyboard.press('Escape');
  await homeContent(page);
  for (const route of routes) {
    if (route !== '/') await go(page, route + '?tier=0');
    const overflow = await page.evaluate(
      () => Math.max(document.body.scrollWidth, document.documentElement.scrollWidth) - innerWidth,
    );
    assert.ok(overflow <= 0, route + ' overflows by ' + overflow + 'px');
  }
}

async function homeContent(page) {
  const sections = await page.locator('.hero, .chapter').evaluateAll((nodes) =>
    nodes.map((node) => {
      const heading = node.querySelector(node.matches('.hero') ? 'h1' : 'h2');
      return {
        stage: node.dataset.stage,
        hero: node.matches('.hero'),
        heading:
          heading?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
          heading.innerText.trim(),
        top: node.getBoundingClientRect().top,
      };
    }),
  );
  assert.deepEqual(
    sections.map((s) => s.stage),
    ['0', '1', '2', '3', '4', '5'],
  );
  assert.deepEqual(
    await page.locator('.chapter .card').evaluateAll((links) => links.map((a) => a.pathname)),
    routes.slice(1),
  );
  for (const [index, section] of sections.entries()) {
    assert.equal(section.hero, index === 0);
    assert.ok(section.heading, 'Missing or hidden heading at stage ' + index);
    if (index) assert.ok(section.top > sections[index - 1].top, 'Sections out of order');
  }
  for (const selector of ['.hero .btn', '.chapter .card']) {
    const links = page.locator(selector);
    assert.ok(await links.count(), 'Missing ' + selector);
    for (const link of await links.all()) {
      assert.ok(
        await link.evaluate((a) => {
          const box = a.getBoundingClientRect();
          return (
            a.matches('a[href]') &&
            a.getAttribute('href').trim() &&
            a.getAttribute('href') !== '#' &&
            a.tabIndex >= 0 &&
            a.innerText.trim() &&
            box.width >= 44 &&
            box.height >= 44 &&
            box.left >= -1 &&
            box.right <= innerWidth + 1
          );
        }),
        'Unusable or clipped link ' + selector,
      );
      await link.click({ trial: true }); // Includes scrolling and hit testing, even without JS.
    }
  }
}

async function eventsNavigation(page, touch) {
  if (touch) {
    await page.locator('.mobile-menu summary').tap();
    await page.locator('.mobile-menu a[href="/events/"]').tap();
  } else {
    const events = page.locator('.desktop-links a[href="/events/"]');
    await events.click({ trial: true });
    await events.focus();
    await page.keyboard.press('Enter');
  }
  await page.waitForURL(url + '/events/');
  assert.match(await page.locator('h1').innerText(), /Events/i);
}

async function liveNavigation(page, touch) {
  await page.addInitScript(installFrameClock);
  await go(page, '/?tier=2');
  await waitLive(page);
  const canvas = await page.locator(live).elementHandle();
  const assertPersistent = async () => {
    await assertTier(page, 2);
    assert.equal(await page.locator(live).count(), 1);
    assert.ok(
      await canvas.evaluate((node) => node.isConnected && node.hasAttribute('data-live')),
      'Navigation replaced the live canvas',
    );
  };
  await eventsNavigation(page, touch);
  await assertPersistent();
  assert.match(await page.title(), /Events/i);
  assert.ok(await page.locator('main:focus').count(), 'Focus did not move to the new content');
  assert.equal(await page.locator('.mobile-menu[open]').count(), 0);
  assert.equal(await page.locator('.desktop-links a[aria-current="page"]').getAttribute('href'), '/events/');
  const events = await sampleScene(page, 'events');
  assert.ok(events.visible && events.fixed && events.max - events.min >= 12, 'Blank Events scene');
  await page.goBack();
  await page.locator('.hero h1').waitFor();
  await assertPersistent();
  await page.goForward();
  await page
    .locator('main h1')
    .filter({ hasText: /Events/i })
    .waitFor();
  await assertPersistent();
}

async function pointerResponse(page, selector) {
  const link = page.locator(selector).first();
  await link.scrollIntoViewIfNeeded();
  const box = await link.boundingBox();
  assert.ok(box, 'Missing ' + selector);
  const transform = () => link.evaluate((node) => getComputedStyle(node).transform);
  await link.hover({ position: { x: box.width * 0.25, y: box.height * 0.35 } });
  const left = await transform();
  await link.hover({ position: { x: box.width * 0.75, y: box.height * 0.65 } });
  assert.notEqual(await transform(), left, 'No pointer response on ' + selector);
  await page.mouse.move(2, 2);
  await page.waitForFunction(
    (css) => getComputedStyle(document.querySelector(css)).transform === 'none',
    selector,
  );
}

async function scrollStage(page, stage) {
  await page.locator('[data-stage="' + stage + '"]').evaluate((section) => {
    if (section.dataset.stage === '0') scrollTo({ top: 0, behavior: 'instant' });
    else section.scrollIntoView({ block: 'center', behavior: 'instant' });
  });
}

// Compare actual transforms, including wrappers. Sticky layout by itself also
// changes bounding boxes relative to the document.
function depthStyles(initial) {
  const styles = Array.from(document.querySelectorAll('.chapter h2, .chapter .card'), (node) => {
    const chain = [];
    for (let el = node; el && !el.matches('main'); el = el.parentElement) {
      const { transform, translate, scale, rotate } = getComputedStyle(el);
      chain.push(transform, translate, scale, rotate);
    }
    return chain.join(' ');
  });
  return initial ? styles.some((style, i) => style !== initial[i]) : styles;
}

async function depthOnScroll(page, tier) {
  await go(page, '/?tier=' + tier);
  if (tier === 2) await waitLive(page);
  else await waitTier(page, tier);
  const before = await page.evaluate(depthStyles);
  assert.ok(before.length >= 2);
  if (tier === 1) {
    const packet = page.locator('.spark').first();
    const start = await packet.evaluate((node) => getComputedStyle(node).transform);
    await page.waitForFunction(
      (initial) => getComputedStyle(document.querySelector('.spark')).transform !== initial,
      start,
    );

  }
  await page.mouse.wheel(0, 720);
  await page.waitForFunction(() => scrollY > 100);
  await scrollStage(page, 2);
  await page.waitForFunction(() => window.scrollY > innerHeight);
  await page.waitForFunction(depthStyles, before);
  await screenshot(page, 'depth-tier-' + tier);
  await assertTier(page, tier);
}

function pixelDifference(a, b) {
  let changed = 0,
    total = 0;
  for (let i = 0; i < a.length; i++) {
    const delta = Math.abs(a[i] - b[i]);
    if (delta >= 4) changed++;
    total += delta;
  }
  return { changed, mean: total / a.length };
}

async function sceneJourney(page, width) {
  await go(page, '/?tier=2');
  await waitLive(page);
  assert.equal(await page.locator('[data-art] canvas').count(), 1);
  const samples = (report.scenes[width] = []);
  const frames = [];
  const misses = [];
  for (const stage of [0, 1, 2, 3, 4, 5, 0]) {
    await scrollStage(page, stage);
    const previous = samples.at(-1);
    const returning = stage === 0 && !!previous;
    const { pixels, ...info } = await sampleScene(page, stage, returning ? 40 : 24);
    samples.push(info);
    if (!info.fixed || !info.visible || !info.coversViewport) misses.push('Canvas placement at ' + stage);
    if (info.max - info.min < 12) misses.push('Blank frame at ' + stage);
    if (returning) {
      info.returnDifference = pixelDifference(frames[0], pixels);
      if (info.scrollY !== 0) misses.push('Reverse scroll failed');
      if (info.returnDifference.mean >= pixelDifference(frames[5], pixels).mean)
        misses.push('Hero did not return');
      break;
    }
    if (previous && info.scrollY <= previous.scrollY) misses.push('No scroll progress at ' + stage);
    info.differences = frames.map((frame) => pixelDifference(frame, pixels));
    // Require a distributed change, not a single blinking pixel.
    if (info.differences.some((d) => d.changed < pixels.length * 0.01))
      misses.push('Repeated scene at ' + stage);
    frames.push(pixels);
    await screenshot(page, 'scene-' + width + '-' + stage);
    if (stage === 0) {
      const next = await sampleScene(page, stage, 10);
      info.idleDifference = pixelDifference(pixels, next.pixels);
      if (info.idleDifference.changed === 0 || next.max - next.min < 12)
        misses.push('No visible hero motion');
    }
  }
  const fractions = [];
  for (const pct of [0, 25, 50, 75, 100]) {
    await page.evaluate(
      (percent) => scrollTo(0, ((document.documentElement.scrollHeight - innerHeight) * percent) / 100),
      pct,
    );
    const { pixels, ...info } = await sampleScene(page, pct + '%', 24);
    info.differences = fractions.map((frame) => pixelDifference(frame, pixels));
    if (info.differences.some((d) => d.changed < pixels.length * 0.01))
      misses.push('Repeated scene at ' + pct + '%');
    fractions.push(pixels);
    samples.push(info);
  }
  assert.deepEqual(misses, []);
}

async function failedTransfer(asset, stalled) {
  const matches = (path) => path.startsWith('/motion/' + asset + '.');
  const allowedResourceError = (detail) =>
    detail.url.startsWith(url + '/') &&
    matches(new URL(detail.url).pathname) &&
    /net::ERR_/.test(detail.message);
  await visit({ allowedResourceError }, async (page) => {
    let started, closed;
    intercept = ({ pathname, res, body }) => {
      if (!matches(pathname)) return false;
      started = performance.now();
      res.once('close', () => {
        closed = performance.now();
      });
      res.write(body.subarray(0, 128));
      if (!stalled) setTimeout(() => res.end(), 70);
      return true;
    };
    try {
      const [request] = await Promise.all([
        page.waitForEvent('requestfailed', {
          predicate: (req) => matches(new URL(req.url()).pathname),
          timeout: 15_000,
        }),
        go(page, '/?tier=2'),
      ]);
      report.diagnostics.push({ asset, stalled, failure: request.failure() });
      const fallback = asset === 'light' ? 0 : 1;
      await waitTier(page, fallback);
      await delay(300);
      assert.ok(started && closed, 'Partial transfer was not closed by the browser');
      if (stalled) assert.ok(closed - started < 4500, 'Stalled transfer exceeded deadline');
      await assertTier(page, fallback);
      assert.equal(await page.locator(live).count(), 0);
      intercept = undefined;
      await page.locator('.hero .btn[href="/events/"]').click();
      await page.waitForURL(url + '/events/');
      assert.match(await page.title(), /Events/i);
    } finally {
      intercept = undefined;
    }
  });
}

async function auditAccessibility(page) {
  const violations = [];
  for (const route of routes) {
    await go(page, route + '?tier=0');
    await page.addScriptTag({ path: axePath });
    const result = await page.evaluate(() =>
      window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      }),
    );
    violations.push(
      ...result.violations.map(({ id, impact, nodes }) => ({
        route,
        id,
        impact,
        nodes: nodes.map((n) => ({ target: n.target, summary: n.failureSummary })),
      })),
    );
  }
  await save('accessibility.json', { routes, violations });
  assert.equal(violations.length, 0, JSON.stringify(violations));
}

async function lighthouseRun() {
  const profile = await mkdtemp(join(tmpdir(), 'student-builder-lh-'));
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      executablePath,
      args: ['--remote-debugging-port=0'],
    });
    const port = Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]);
    const { lhr } = await lighthouse(url + '/?tier=0', {
      port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      // Standard Lighthouse mobile scoring. Cold user-budget measurements above
      // use applied network and CPU throttling and actual Event Timing entries.
      formFactor: 'mobile',
      throttlingMethod: 'simulate',
    });
    await save('lighthouse.json', lhr);
    assert.ok(!lhr.runtimeError, lhr.runtimeError?.message);
    report.lighthouse = Object.fromEntries(
      Object.entries(lhr.categories).map(([id, category]) => [id, Math.round(category.score * 100)]),
    );
    assert.ok(
      Object.values(report.lighthouse).every((v) => v >= 95),
      JSON.stringify(report.lighthouse),
    );
  } finally {
    await context?.close();
    await rm(profile, { recursive: true, force: true });
  }
}

await mkdir(screenshots, { recursive: true });
try {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args });
  for (const [width, height] of sizes) {
    await check('Layout at ' + width + ' × ' + height, () =>
      visit({ width, height }, (page) => screenshotsAndLayout(page, width, height)),
    );
  }
  await check('Cold mobile timing', () => visit({ network: slow }, performanceRun));
  await check('JavaScript disabled', () =>
    visit({ noJS: true }, async (page) => {
      serverHits = [];
      await go(page);
      await screenshot(page, 'home-no-js');
      await homeContent(page);
      await eventsNavigation(page, true);
      assert.deepEqual(
        serverHits.filter((p) => /\.m?js$/.test(p)),
        [],
      );
      budget('requiredJavascript', 0, 5000, 'bytes');
    }),
  );
  await check('Forced tier 0 stays static', () =>
    visit({}, async (page) => {
      serverHits = [];
      await go(page, '/?tier=0');
      await waitTier(page, 0);
      for (const stage of [1, 2, 3]) {
        await scrollStage(page, stage);
        await screenshot(page, 'lite-' + stage);
      }
      await delay(1200);
      await assertTier(page, 0);
      assert.deepEqual(
        serverHits.filter((path) => motionPath.test(path)),
        [],
      );
      assert.equal(await page.locator(live).count(), 0);
      assert.equal(
        await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length),
        0,
      );
    }),
  );
  for (const tier of [1, 2]) {
    await check('Forced tier ' + tier + ' native scroll and content depth', () =>
      visit(desktop, async (page) => {
        serverHits = [];
        if (tier === 2) await page.addInitScript(installFrameClock);
        await depthOnScroll(page, tier);
        if (tier === 1) {
          await scrollStage(page, 0);
          await pointerResponse(page, '.hero .btn');
          await scrollStage(page, 1);
          await pointerResponse(page, '.chapter .card');
          assert.equal(await page.locator(live).count(), 0);
          assert.ok(!serverHits.some((p) => p.startsWith('/motion/scene.')));
        }
      }),
    );
  }
  for (const viewport of [mobile, desktop]) {
    const { width } = viewport;
    await check('Live pixels through all stages and back at ' + width, () =>
      visit(viewport, async (page) => {
        await page.addInitScript(installFrameClock);
        await sceneJourney(page, width);
      }),
    );
    await check('Native scroll FPS at ' + width, () =>
      visit(
        width === 360 ? { ...viewport, network: { ...fast, cpu: 4 }, deviceScaleFactor: 2 } : viewport,
        async (page) => {
          await go(page, '/?tier=2');
          await waitLive(page);
          const sample = (report.fps[width] = await measureScroll(page));
          sample.profile = width === 360 ? { cpu: 4, dpr: 2 } : { cpu: 1, dpr: 1 };
          sample.renderer = await page.evaluate(() => {
            const gl = document.querySelector('canvas').getContext('webgl2');
            const debug = gl.getExtension('WEBGL_debug_renderer_info');
            return debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
          });
          console.log(width + 'px SwiftShader scroll', sample);
          if (sample.belowFps.length) console.warn('Below reference FPS at ' + width, sample.belowFps);
          assert.ok(sample.frames > 1, 'No sustained WebGL draws');
          assert.ok(sample.live, 'Dropped to tier ' + sample.tier + ' during real-time scroll');
          assert.ok(
            sample.targetY > 0 && Math.abs(sample.scrollY - sample.targetY) <= 1,
            'Incomplete scroll',
          );
        },
      ),
    );
    await check('Persistent canvas and navigation history at ' + width, () =>
      visit(viewport, (page) => liveNavigation(page, width === mobile.width)),
    );
  }
  await check('Hero button and card respond to pointer position and reset', () =>
    visit(desktop, async (page) => {
      await page.addInitScript(installFrameClock);
      await go(page, '/?tier=2');
      await waitLive(page);
      await pointerResponse(page, '.hero .btn');
      await scrollStage(page, 1);
      await pointerResponse(page, '.chapter .card');
      await assertTier(page, 2);
    }),
  );
  await check('Resize live canvas, follow a chapter link and return', () =>
    visit(desktop, async (page) => {
      await page.addInitScript(installFrameClock);
      await go(page, '/?tier=2');
      await waitLive(page);
      const original = await page.locator(live).evaluate((canvas) => canvas.width);
      await page.setViewportSize(mobile);
      await scrollStage(page, 2);
      const sample = await sampleScene(page, 2);
      assert.ok(
        sample.coversViewport && sample.visible && sample.width < original && sample.max - sample.min >= 12,
      );
      await page.locator('.chapter .card[href="/events/"]').click();
      await page.waitForURL(url + '/events/');
      assert.equal(await page.evaluate(() => scrollY), 0);
      await page.goBack();
      await page.locator('.hero h1').waitFor();
      await page.waitForFunction((y) => Math.abs(scrollY - y) < 2, sample.scrollY);
      await waitLive(page);
      assert.equal(await page.locator(live).count(), 1);
    }),
  );
  await check('Mobile auto upgrade at 40 Mbps and 100 ms with external startup scripts blocked', () =>
    visit({ ...mobile, network: { ...fast, rttMs: 100 } }, async page => {
      await page.route('**/_astro/**', route => route.abort());
      await go(page);
      await mode(page, 'full').waitFor();
      await waitLive(page);
    }),
  );
  await check('Manual Full works with missing resource timing samples', () =>
    visit(mobile, async page => {
      await page.addInitScript(() => {
        const entries = performance.getEntriesByType.bind(performance);
        performance.getEntriesByType = type => type === 'resource' ? [] : entries(type);
      });
      await go(page);
      await delay(900);
      await assertTier(page, 0);
      await mode(page, 'full').tap();
      await waitLive(page);
    }),
  );
  await check('Fast auto, remembered choice and cached weak return', () =>
    visit({}, async (page) => {
      await page.addInitScript(installFrameClock);
      await go(page);
      await waitLive(page);
      await screenshot(page, 'home-full');
      await mode(page, 'lite').click();
      await assertTier(page, 0);
      assert.equal(await page.locator(live).count(), 0);
      serverHits = [];
      await page.reload();
      await delay(1200);
      await assertTier(page, 0);
      assert.equal(await mode(page, 'lite').getAttribute('aria-pressed'), 'true');
      await page.evaluate(() => {
        navigator.connection.effectiveType = '2g';
      });
      await mode(page, 'full').click();
      await waitLive(page);
      assert.equal(await mode(page, 'full').getAttribute('aria-pressed'), 'true');
      assert.deepEqual(
        serverHits.filter((path) => motionPath.test(path)),
        [],
      );
    }),
  );
  await check('Context loss returns to tier 0 with working hero links', () =>
    visit({}, async (page) => {
      await go(page, '/?tier=2');
      await waitLive(page);
      await page.locator(live).evaluate((canvas) => {
        const extension = canvas.getContext('webgl2').getExtension('WEBGL_lose_context');
        if (!extension) throw Error('WEBGL_lose_context unavailable');
        extension.loseContext();
      });
      await waitTier(page, 0);
      assert.equal(await page.locator(live).count(), 0);
      await screenshot(page, 'context-loss');
      await page.locator('.hero .btn[href="/join/"]').tap();
      await page.waitForURL(url + '/join/');
    }),
  );
  await check('Live scene respects changes to reduced motion and Save-Data', () =>
    visit({}, async (page) => {
      await page.addInitScript(installFrameClock);
      await go(page, '/?tier=2');
      await waitLive(page);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await waitTier(page, 0);
      assert.equal(await page.locator(live).count(), 0);
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await waitLive(page);
      await page.evaluate(() => {
        navigator.connection.saveData = true;
        navigator.connection.dispatchEvent(new Event('change'));
      });
      await waitTier(page, 0);
      assert.equal(await page.locator(live).count(), 0);
    }),
  );
  await check('Slow second transfer vetoes further upgrades', () =>
    visit({}, async page => {
      let delayed = false;
      serverHits = [];
      try {
        intercept = ({ pathname, res, body }) => {
          if (!pathname.startsWith('/motion/light.')) return false;
          delayed = true;
          res.write(body.subarray(0, 32));
          setTimeout(() => res.end(body.subarray(32)), 700);
          return true;
        };
        await go(page);
        await delay(1700);
        assert.ok(delayed, 'The fast samples did not start the light request');
        await assertTier(page, 0);
        assert.ok(!serverHits.some(p => p.startsWith('/motion/scene.')));
      } finally { intercept = undefined; }
    }));
  for (const [label, options, tier] of [
    ['Slow network hint', { network: slow, hints: { connection: { effectiveType: '2g' } } }, 0],
    ['High latency hint', { hints: { connection: { rtt: 450 } } }, 0],
    ['Low downlink hint', { hints: { connection: { downlink: 0.5 } } }, 0],
    ['Measured slow link without hints', { network: slow, hints: { connection: null } }, 0],
    ['Measured slow link despite fast hints', { network: slow }, 0],
    ['Reduced motion', { reduce: true }, 0],
    ['Save data', { hints: { connection: { saveData: true } } }, 0],
    ['Limited memory and CPU', { hints: { weak: true } }, 0],
    ['Intermediate device', { hints: { memory: 2 } }, 1],
    ['WebGL unavailable', { hints: { noGL: true } }, 1],
  ])
    await check(label, () =>
      visit(options, async (page) => {
        serverHits = [];
        await go(page);
        await waitTier(page, tier);
        await delay(1500); // Include idle startup, even when the initial tier is already 0.
        await assertTier(page, tier);
        assert.equal(await page.locator(live).count(), 0);
        const requested = serverHits.filter((path) => motionPath.test(path));
        if (tier === 0) assert.deepEqual(requested, [], 'Static visit fetched motion code');
        else
          assert.ok(
            requested.length && requested.every((p) => p.startsWith('/motion/light.')),
            requested.join(', '),
          );
      }),
    );
  for (const asset of ['light', 'scene']) {
    await check('Interrupted ' + asset + ' transfer', () => failedTransfer(asset, false));
    await check('Deadline aborts a stalled ' + asset + ' body', () => failedTransfer(asset, true));
  }
  await check('Sustained slow frames step down quality 0 → 1 → 2 → tier 1', () =>
    visit({ deviceScaleFactor: 2 }, async (page) => {
      await page.addInitScript(installFrameClock, true);
      await page.addInitScript(observeQuality);
      await go(page, '/?tier=2');
      try {
        await page.waitForFunction(
          () =>
            window.qaQuality.some((entry) => entry.live && entry.tier === '2') &&
            document.documentElement.dataset.tier === '1' &&
            !document.querySelector('canvas[data-live]'),
          undefined,
          { timeout: 60_000, polling: 100 },
        );
      } finally {
        report.quality = await page.evaluate(() => window.qaQuality);
        report.points = await page.evaluate(() => window.qaPoints);
      }
      const levels = report.quality.filter((entry) => entry.live && entry.tier === '2');
      assert.deepEqual(
        levels.map((entry) => entry.quality),
        ['0', '1', '2'],
      );
      assert.ok(levels[1].width < levels[0].width, 'Drawing buffer did not shrink');
      assert.ok(report.points[2] > 0 && report.points[2] < report.points[1], 'Point count did not decrease');
      await assertTier(page, 1);
      await screenshot(page, 'slow-frame-fallback');
    }),
  );
  await check('Payload sizes and model files', async () => {
    const assets = JSON.parse(await readFile(join(root, 'src/motion/generated/assets.json'), 'utf8'));
    for (const [name, limit] of [
      ['light', 70000],
      ['scene', 250000],
    ]) {
      const res = await fetch(url + '/' + assets[name].path, { headers: { 'Accept-Encoding': 'gzip' } });
      assert.equal(res.headers.get('content-encoding'), 'gzip');
      budget(name, Number(res.headers.get('content-length')), limit, 'compressed bytes');
      await res.arrayBuffer();
    }
    assert.ok(
      !(await readdir(join(root, 'dist'), { recursive: true })).some((p) => /\.(glb|gltf|fbx|obj)$/i.test(p)),
    );
  });
  await check('Accessibility', () => visit({}, auditAccessibility));
  await check('Lighthouse mobile', lighthouseRun);
  await check('Transfer, loading and interaction budgets', async () => {
    const misses = Object.entries(report.measurements).filter(([, result]) => !result.passed);
    assert.deepEqual(misses, [], 'Missed budgets ' + JSON.stringify(misses));
  });
} finally {
  await browser?.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
