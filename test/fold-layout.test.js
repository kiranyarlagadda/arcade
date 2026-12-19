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

it.skipIf(!playwright)('paints the chart and actions inside the host before scrolling', async () => {
  const { chromium } = require(playwright);
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ channel: 'chrome' });
    for (const [width, height] of [[1100, 800], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 600, isMobile: width < 600 });
      await page.goto(server.resolvedUrls.local[0]);
      await page.locator('#tabs button', { hasText: 'fold' }).click();
      await page.locator('.fold-root').waitFor();
      for (const size of [null, width < 600 ? 360 : 900]) {
        const host = page.locator('arcade-game');
        if (size) {
          await host.evaluate((el, w) => {
            el.style.cssText = 'position:fixed;inset:0;z-index:10;box-sizing:content-box;width:' +
              w + 'px;height:' + w * 2 / 3 + 'px';
          }, size);
        }
        for (const action of ['fold', 'next', 'restart']) {
          // No locator.click or scrollIntoView here. Test what a player can see.
          const bounds = await host.evaluate(async (el, action) => {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const box = el.getBoundingClientRect();
            const chartNode = el.querySelector('.fold-chart');
            const chart = chartNode.getBoundingClientRect();
            const panel = el.querySelector('.fold-panel');
            const controls = [...el.querySelectorAll('button,select')].filter(x => x.getClientRects().length);
            const ticket = panel.getBoundingClientRect();
            const outside = [chartNode, panel, ...controls].filter(x => {
              const r = x.getBoundingClientRect();
              if (controls.includes(x) && (r.top < ticket.top || r.bottom > ticket.bottom ||
                  r.left < ticket.left || r.right > ticket.right)) return true;
              return r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom;
            }).map(x => x.dataset.action || x.getAttribute('class'));
            const small = controls.some(x => x.offsetWidth < 44 || x.offsetHeight < 44);
            const button = el.querySelector('[data-action="' + action + '"]');
            const r = button.getBoundingClientRect();
            return { outside, small, square: Math.abs(chart.width - chart.height) < 1,
              beside: chart.right <= ticket.left,
              scroll: el.scrollTop + panel.scrollTop + el.scrollLeft + panel.scrollLeft,
              side: chart.width, x: r.x + r.width / 2, y: r.y + r.height / 2 };
          }, action);
          expect(bounds, [width, size, action].join('/')).toMatchObject({
            outside: [], small: false, square: true, beside: true, scroll: 0,
          });
          if (size === 900) expect(bounds.side).toBe(540);
          if (width < 600) await page.touchscreen.tap(bounds.x, bounds.y);
          else await page.mouse.click(bounds.x, bounds.y);
        }
        expect(await host.locator('.fold-hud').textContent()).toBe('0 folds · par 2');
        await host.evaluate(el => el.setAttribute('stage', '1'));
      }
      // A deliberately short frame scrolls only the ticket, never the board.
      const scroll = await page.locator('arcade-game').evaluate(async el => {
        el.style.height = '140px';
        el.setAttribute('stage', '8');
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const panel = el.querySelector('.fold-panel');
        const chart = el.querySelector('.fold-chart');
        const top = chart.getBoundingClientRect().top;
        panel.scrollTop = panel.scrollHeight;
        return {
          moved: panel.scrollTop > 0 && getComputedStyle(panel).overflowY === 'auto',
          fixed: el.scrollTop === 0 && chart.getBoundingClientRect().top === top,
          fits: chart.getBoundingClientRect().height <= el.clientHeight,
        };
      });
      expect(scroll).toEqual({ moved: true, fixed: true, fits: true });
      await page.close();
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}, 30000);
