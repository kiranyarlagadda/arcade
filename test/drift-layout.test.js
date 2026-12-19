// @vitest-environment node
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
let playwright = process.env.PLAYWRIGHT_PATH;
if (!playwright) {
  try { playwright = require.resolve('playwright'); } catch { /* Optional Chrome check. */ }
}

it.skipIf(!playwright)('keeps the painted coupe, controls and completed splits inside the cabinet', async () => {
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  let browser;
  try {
    await server.listen();
    browser = await require(playwright).chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    await page.goto(server.resolvedUrls.local[0]);
    await page.locator('#tabs button', { hasText: 'drift' }).click();
    await page.locator('.drift-view').waitFor();
    const errors = await page.evaluate(() => {
      const host = document.querySelector('arcade-game');
      const q = selector => host.querySelector(selector);
      const failures = new Set();
      const frames = new Map();
      let id = 0;
      window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
      window.cancelAnimationFrame = key => frames.delete(key);
      // Exercise the additional session warning at the smallest height.
      Storage.prototype.setItem = () => { throw Error('denied'); };
      function check(phase) {
        for (const width of [298, 320, 365, 390, 578, 910]) {
          const height = Math.floor(width * 2 / 3);
          host.style.cssText = 'position:fixed;inset:0;z-index:99;border:0;width:' +
            width + 'px;height:' + height + 'px';
          host.game.resize(width, height);
          const box = host.getBoundingClientRect();
          const fail = why => failures.add([width, phase, why].join(' '));
          const parts = host.querySelectorAll('button,.drift-hud span,.drift-bottom span,.drift-results p');
          const visible = [];
          for (const part of parts) {
            if (!part.offsetWidth) continue;
            const r = part.getBoundingClientRect();
            if (r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom ||
                part.scrollHeight > part.clientHeight + 1 || part.scrollWidth > part.clientWidth + 1) {
              fail('overflow ' + part.innerText);
            }
            for (const other of visible) {
              if (other.left < r.right && r.left < other.right && other.top < r.bottom && r.top < other.bottom) {
                fail('overlap ' + part.innerText);
              }
            }
            visible.push(r);
            if (part.matches('button')) {
              if (Math.min(r.width, r.height) < 48) fail('small button');
              for (const y of [r.top + 2, r.bottom - 2]) {
                if (!part.contains(document.elementFromPoint(r.left + r.width / 2, y))) fail('blocked ' + part.innerText);
              }
            }
          }
          if (phase === 'results') {
            const splits = [...host.querySelectorAll('.drift-result-splits span')];
            if (splits.length !== 8 || splits.some(n => n.scrollWidth > n.clientWidth + 1)) fail('split bounds');
            if (q('.drift-bottom').offsetHeight || !q('.drift-result-session').offsetHeight ||
                !q('.drift-results button').offsetHeight) fail('wrong result controls');
          } else {
            const canvas = q('canvas');
            const r = canvas.getBoundingClientRect();
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            if (document.elementFromPoint(x, y) !== canvas) fail('covered coupe');
            const pixels = canvas.getContext('2d').getImageData(canvas.width/2-6, canvas.height/2-4, 12, 8).data;
            if (!pixels.some((v,i) => i%4 === 0 && v === 238 && pixels[i+1] === 241 && pixels[i+2] === 248)) {
              fail('no ivory body');
            }
          }
        }
      }
      check('idle');
      q('.drift-start').focus();
      q('.drift-start').click();
      if (document.activeElement !== host) failures.add('lost keyboard');
      let gate = 0;
      for (let t = 0; t < 40000 && frames.size; t += 100) {
        const callbacks = [...frames.values()];
        frames.clear();
        for (const cb of callbacks) cb(t);
        const passed = parseInt(q('.drift-gates').textContent, 10);
        if (passed > gate) {
          gate = passed;
          if (gate === 2) check('running');
          if (gate < 8) q('[data-action=recover]').click();
        }
      }
      if (gate !== 8 || frames.size) failures.add('no finish');
      check('results');
      q('.drift-results button').focus();
      q('.drift-results button').click();
      if (document.activeElement !== host || frames.size !== 1) failures.add('retry');
      host.remove();
      return [...failures];
    });
    expect(errors).toEqual([]);

    // Exercise the actual demo grid without forcing a cabinet width.
    const phone = await browser.newPage({
      viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    });
    await phone.goto(server.resolvedUrls.local[0]);
    await phone.locator('#tabs button', { hasText: 'drift' }).tap();
    await phone.locator('.drift-start').waitFor();
    await phone.locator('.stage').evaluate(stage => window.scrollTo(0, stage.offsetTop));
    const bounds = await phone.evaluate(() => {
      const viewport = window.visualViewport;
      const visible = action => {
        const button = document.querySelector('[data-action="' + action + '"]');
        const r = button.getBoundingClientRect();
        return r.left >= 0 && r.right <= viewport.width && r.top >= 0 && r.bottom <= viewport.height
          && button.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      };
      return { width: document.documentElement.scrollWidth, start: visible('start'), slide: visible('slide') };
    });
    expect(bounds).toEqual({ width: 390, start: true, slide: true });
  } finally {
    await browser?.close();
    await server.close();
  }
}, 20000);
