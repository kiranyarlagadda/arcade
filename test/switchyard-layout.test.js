// @vitest-environment node
// Set PLAYWRIGHT_PATH to an installed Playwright module to run this Chrome check
// without adding a browser dependency to the package.
import { createRequire } from 'node:module';
import { expect, it } from 'vitest';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);
let playwright = process.env.PLAYWRIGHT_PATH;
if (!playwright) {
  try {
    playwright = require.resolve('playwright');
  } catch {
    // Chrome automation is optional for dependency-only installs.
  }
}

it.skipIf(!playwright)('keeps the painted yard, legible signals and controls inside the unscrolled host', async () => {
  const { chromium } = require(playwright);
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ channel: 'chrome' });
    await Promise.all([[1100, 800], [390, 844], [320, 844]].map(async ([width, height]) => {
      const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 600,
        hasTouch: width < 600, reducedMotion: 'reduce' });
      await page.goto(server.resolvedUrls.local[0]);
      await page.locator('#tabs button', { hasText: 'switchyard' }).click();
      const host = page.locator('arcade-game');
      await host.locator('.sw-board').waitFor();
      async function check(size) {
        const issues = await host.evaluate(async (el, size) => {
          if (size) el.style.cssText = 'position:fixed;inset:0;width:' + size + 'px;height:600px';
          await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
          const rect = x => x.getBoundingClientRect();
          const box = rect(el);
          const errors = [];
          if (el.scrollTop || el.scrollLeft || el.scrollWidth > el.clientWidth ||
              el.scrollHeight > el.clientHeight) errors.push('scroll');
          const lamp = el.querySelector('[data-lamp=jam]');
          const lit = lamp.dataset.lit;
          lamp.dataset.lit = 'true';
          if (getComputedStyle(lamp).backgroundColor !== 'rgb(255, 119, 110)') errors.push('jam color');
          lamp.dataset.lit = lit;
          for (const x of el.querySelectorAll('button, .sw-board, .sw-strip, .sw-ticket, .sw-hint, .sw-results, .sw-socket, .sw-engine')) {
            if (!x.getClientRects().length) continue;
            const r = rect(x);
            if (r.top < box.top || r.left < box.left || r.bottom > box.bottom || r.right > box.right)
              errors.push(x.dataset.action || x.getAttribute('class'));
            if (x.matches('button') && Math.min(r.width, r.height) < 44) errors.push('target');
          }
          const tickets = [...el.querySelectorAll('.sw-ticket')];
          if (box.width < 560 && new Set(tickets.map(x => rect(x).top)).size > 1) errors.push('wrapped tickets');
          const point = rect(el.querySelector('[data-point=A]'));
          const id = el.querySelector('.sw-engine-id');
          if (point.height < 10) errors.push('point size');
          if (id && (rect(id).height < 10 || rect(id).bottom > point.top)) errors.push('engine ID');
          return errors;
        }, size);
        expect(issues, width + '/' + size).toEqual([]);
      }
      await check(null);
      await host.focus();
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      const armed = host.locator('[data-action=dispatch]');
      expect(await armed.getAttribute('aria-pressed')).toBe('true');
      expect(await armed.evaluate(x => getComputedStyle(x).backgroundColor)).toBe('rgb(113, 227, 202)');
      await check(null);
      await host.locator('[data-block="1"][data-id="1"]').waitFor({ timeout: 8000 });
      await page.keyboard.press('p');
      await check(null);
      await check(width < 600 ? 320 : 900);
      await page.close();
    }));
  } finally {
    await browser?.close();
    await server.close();
  }
}, 30000);
