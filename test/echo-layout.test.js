// @vitest-environment node
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
let playwright = process.env.PLAYWRIGHT_PATH;
if (!playwright) {
  try { playwright = require.resolve('playwright'); } catch { /* Optional Chrome check. */ }
}

it.skipIf(!playwright)('paints the orchard inside the host and scores A-S-A after a delayed mount', async () => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  let browser;
  try {
    await server.listen();
    browser = await require(playwright).chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, reducedMotion: 'reduce' });
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('#tabs button', { hasText: 'echo' }).click();
    await page.locator('.echo-root').waitFor();
    const failures = await page.evaluate(async () => {
      const original = document.querySelector('arcade-game');
      original.remove();
      const errors = new Set();
      const frames = new Map();
      let id = 0, now = 947.25;
      performance.now = () => now;
      window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
      window.cancelAnimationFrame = key => frames.delete(key);
      const host = document.createElement('arcade-game');
      host.setAttribute('name', 'echo');
      host.setAttribute('sound', 'false');
      const ready = new Promise(resolve => host.addEventListener('game-ready', resolve, { once: true }));
      document.body.append(host);
      await ready;
      const q = selector => host.querySelector(selector);
      const action = key => q('[data-action=' + key + ']').click();
      function check(phase) {
        for (const width of [320, 340, 365, 390, 480, 578, 910]) {
          host.style.cssText = 'position:fixed;inset:0;z-index:99;border:0;width:' + width +
            'px;height:' + Math.floor(width * 2 / 3) + 'px';
          const box = host.getBoundingClientRect();
          const parts = [
            '.echo-root', '.echo-hud', '.echo-middle', '.echo-score', '.echo-round', '.echo-phase-label',
            '.echo-apples', '.echo-strip', '.echo-cell', '.echo-bird', 'button', '.echo-decision',
            '.echo-stats', '.echo-practice', '.echo-route', '.echo-flashes', '.echo-menu', '.echo-pads',
          ];
          for (const item of host.querySelectorAll(parts.join(','))) {
            if (!item.getClientRects().length) continue;
            const r = item.getBoundingClientRect();
            const fail = why => errors.add([width, phase, item.className, why].join(' '));
            if (r.left < box.left - .5 || r.top < box.top - .5 || r.bottom > box.bottom + .5 ||
                r.right > box.right + .5 || item.scrollTop || item.scrollLeft ||
                item.scrollWidth > item.clientWidth + 1 || item.scrollHeight > item.clientHeight + 1) fail('overflow');
            if (item.matches('button')) {
              if (Math.min(r.width, r.height) < 44) fail('small');
              for (const y of [r.top + 2, r.bottom - 2]) {
                if (!item.contains(document.elementFromPoint(r.left + r.width / 2, y))) fail('clipped');
              }
            }
          }
        }
      }
      function advance(to) {
        while (now < to) {
          now = Math.min(to, now + 200);
          const callbacks = [...frames.values()];
          frames.clear();
          callbacks.forEach(fn => fn(now));
        }
      }
      check('idle');
      for (const key of 'ASDFASDF') q('[data-pad=' + key + ']').click();
      check('practice');
      action('calibrate');
      check('sampling');
      advance(now + 6000);
      check('decision');
      action('reset');
      now += 1000;
      const start = now;
      action('play');
      advance(start + 1200);
      check('call');
      if (host.querySelectorAll('.echo-bird > svg').length !== 4) errors.add('missing bird art');
      advance(start + 6000);
      check('ready');
      for (const [time, code] of [[7200, 'KeyA'], [8400, 'KeyS'], [9600, 'KeyA']]) {
        advance(start + time);
        const event = new KeyboardEvent('keydown', { code, bubbles: true });
        Object.defineProperty(event, 'timeStamp', { value: now });
        host.dispatchEvent(event);
      }
      check('answer');
      advance(start + 12000);
      if (!q('.echo-score').textContent.includes('400 / 4800')) errors.add('A-S-A score');
      check('review');
      if (q('.echo-apple').dataset.gold !== 'true') errors.add('missing gold seed');
      advance(start + 105600);
      check('results');
      host.restart();
      host.addEventListener('game-state', () => host.pause(), { once: true });
      action('play');
      if (frames.size) errors.add('frame after synchronous pause');
      host.remove();
      return [...errors];
    });
    expect(failures).toEqual([]);
  } finally {
    await browser?.close();
    await server.close();
  }
}, 30000);

it.skipIf(!playwright)('SW-039 echo motion tracks the live preference without remount', async () => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  let browser;
  try {
    await server.listen();
    browser = await require(playwright).chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage({ viewport: { width: 320, height: 568 }, reducedMotion: 'reduce' });
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('#tabs button', { hasText: 'echo' }).click();
    const play = page.locator('.echo-root [data-action="play"]');
    await play.focus();
    await page.evaluate(() => {
      let now = 10000;
      const frames = new Map();
      let id = 0;
      performance.now = () => now;
      window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
      window.cancelAnimationFrame = key => frames.delete(key);
      window.advance = ms => {
        while (ms > 0) {
          now += Math.min(ms, 200);
          ms -= 200;
          const callbacks = [...frames.values()];
          frames.clear();
          callbacks.forEach(fn => fn(now));
        }
      };
    });
    const advance = ms => page.evaluate(delta => window.advance(delta), ms);
    await page.keyboard.press('Enter');

    // The first call is A, rest, S, rest, A, rest on 600 ms pulses.
    let untilNote = 1200;
    for (const [key, motion] of [['A', 'reduce'], ['S', 'no-preference'], ['A', 'reduce']]) {
      const reduced = motion === 'reduce';
      await page.emulateMedia({ reducedMotion: motion });
      await advance(untilNote);
      const bird = page.locator(`[data-bird="${key}"]`);
      const song = bird.locator('.echo-song');
      expect(await bird.evaluate(el => ({
        wing: getComputedStyle(el.querySelector('.echo-wing')).animationName,
        label: getComputedStyle(el.querySelector('.echo-song')).animationName,
        outline: getComputedStyle(el.closest('.echo-pad')).boxShadow,
      }))).toEqual({
        wing: reduced ? 'none' : 'echo-flap',
        label: reduced ? 'none' : 'echo-pop',
        outline: expect.stringContaining('2px'),
      });
      await advance(159);
      expect(await song.isVisible()).toBe(true);
      await advance(1);
      expect(await song.isVisible()).toBe(false);
      await advance(440);
      const leaf = page.locator('.echo-cell[data-rest=true] .echo-cell-mark');
      expect(await leaf.evaluate(el => getComputedStyle(el, '::before').animationName))
        .toBe(reduced ? 'none' : 'echo-leaf');
      untilNote = 600;
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}, 30000);
