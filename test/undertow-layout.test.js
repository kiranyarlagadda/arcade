// @vitest-environment node
// Like the other cartridge layout checks, use PLAYWRIGHT_PATH on dependency-only installs.
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
let playwright = process.env.PLAYWRIGHT_PATH;
if (!playwright) {
  try { playwright = require.resolve('playwright'); } catch { /* Optional Chrome check. */ }
}

it.skipIf(!playwright)('paints the first deck and fits every dive and receipt without scrolling', async () => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  let browser;
  try {
    await server.listen();
    browser = await require(playwright).chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage({
      viewport: { width: 1100, height: 800 }, deviceScaleFactor: 2, reducedMotion: 'reduce',
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('#tabs button', { hasText: 'undertow' }).click();
    const host = page.locator('arcade-game');
    await host.locator('.undertow-chart').waitFor();
    for (const width of [270, 299, 320, 340, 390, 480, 578, 910]) {
      const failures = await host.evaluate(async (el, width) => {
        const height = Math.floor(width * 2 / 3);
        el.style.cssText = 'position:fixed;inset:0;border:0;width:' + width + 'px;height:' + height + 'px';
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const errors = new Set();
        function check(phase) {
          const box = el.getBoundingClientRect();
          if (el.scrollTop || el.scrollLeft || el.scrollWidth > width || el.scrollHeight > height)
            errors.add(phase + ' scroll');
          const canvas = el.querySelector('canvas');
          if (width === 320 && canvas.width !== 324) errors.add('chart size');
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          // Lit helmet and warm specimens must actually reach the canvas.
          let bone = 0, amber = 0, rose = 0, drawer = 0;
          for (let i = 0; i < pixels.length; i += 4) {
            if (pixels[i] > 230 && pixels[i+2] > 230) bone++;
            if (pixels[i] > 120 && pixels[i+1] > 75 && pixels[i+2] < 100) {
              amber++;
              if (i < 4 * canvas.width * canvas.height / 9 && (i / 4) % canvas.width < canvas.width * .4) drawer++;
            }
            if (pixels[i] > 200 && pixels[i+1] < 120 && pixels[i+2] > 100) rose++;
          }
          if (bone < 30 || amber < 80) errors.add(phase + ' blank chart');
          if (el.querySelector('.undertow-marker').textContent && rose < 10) errors.add('missing air costs');
          if (el.querySelector('.undertow-result').textContent.startsWith('Base') && !drawer)
            errors.add('empty drawer');
          for (const item of el.querySelectorAll('canvas,button,.undertow-controls *')) {
            if (!item.getClientRects().length || item.closest('svg') && item.tagName !== 'svg') continue;
            const r = item.getBoundingClientRect();
            if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom ||
                item.scrollWidth > item.clientWidth + 1 || item.scrollHeight > item.clientHeight + 1)
              errors.add(phase + ' ' + item.getAttribute('class'));
            if (item.matches('button') && Math.min(r.width, r.height) < 44) errors.add('small target');
          }
        }
        check('deck');
        if (!el.innerText.includes('Hold ↓') || !el.querySelector('svg')) errors.add('missing launch panel');
        // Drive the real registered instance synchronously with a temporary frame queue.
        const frames = new Map();
        let now = performance.now(), id = 0;
        const raf = window.requestAnimationFrame, cancel = window.cancelAnimationFrame;
        window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
        window.cancelAnimationFrame = key => frames.delete(key);
        performance.now = () => now;
        function advanceTick() {
          for (let i = 0; i < 6; i++) {
            now += 100;
            const callbacks = [...frames.values()];
            frames.clear();
            callbacks.forEach(fn => fn(now));
          }
        }
        try {
          el.focus();
          for (const route of ['DDDDDDDDUUUUUUUU', 'DDDDDDDDUUUUUUURRRU', 'DDDDDDDDUUUUUUULLLU']) {
            for (const dir of route) {
              const code = 'Arrow' + ({ D:'Down', U:'Up', L:'Left', R:'Right' })[dir];
              for (const type of ['keydown','keyup']) el.dispatchEvent(new KeyboardEvent(type, { code }));
              advanceTick();
              check('dive');
            }
          }
          if (!el.innerText.includes('1062')) errors.add('route');
          el.restart();
          el.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowDown' }));
          for (let tick = 1; tick <= 26; tick++) {
            advanceTick();
            if (tick === 14) {
              check('warning');
              if (!el.innerText.includes('RETURN')) errors.add('missing warning');
            }
          }
          check('loss');
          if (!el.innerText.includes('Cargo forfeited')) errors.add('missing loss');
          el.restart();
        } finally {
          delete performance.now;
          window.requestAnimationFrame = raf;
          window.cancelAnimationFrame = cancel;
        }
        return [...errors];
      }, width);
      expect.soft(failures, String(width)).toEqual([]);
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}, 30000);
