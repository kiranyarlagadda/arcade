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

it.skipIf(!playwright)('keeps both moves visible and keyboard focus on the square at phone width', async () => {
  const { chromium } = require(playwright);
  const server = await createServer({ server: { host: '127.0.0.1', port: 0, open: false } });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ channel: 'chrome' });
    for (const [game, destination, side, flipped] of [
      ['chess', 'e4', 'black', 'e6'],
      ['draughts', 'd4', 'blue', 'f5'],
    ]) {
      const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
      page.setDefaultTimeout(6000);
      await page.goto(server.resolvedUrls.local[0]);
      await page.locator('#tabs button', { hasText: game }).click();
      const host = page.locator('arcade-game');
      await host.evaluate(el => {
        el.style.cssText = 'position:fixed;inset:0;z-index:10;width:300px;height:200px';
      });
      // The board starts below the phone viewport. Wait for IntersectionObserver
      // to resume play after repositioning it, or the opening Enter is ignored.
      await host.getByText('Your move', { exact: true }).waitFor();
      const entry = host.locator('[role=gridcell][tabindex="0"]');
      await entry.focus();
      for (const key of ['Enter', 'ArrowUp', game === 'chess' ? 'ArrowUp' : 'ArrowRight', 'Space']) {
        await page.keyboard.press(key);
      }
      const moves = host.locator('.' + game + '-moves');
      await moves.locator('span:last-child:not(:empty)').waitFor();
      expect(await page.evaluate(() => document.activeElement.dataset.square)).toBe(destination);
      expect(await moves.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);

      // Arrows follow the screen when the opponent's side faces the player.
      await host.evaluate((el, side) => el.setAttribute('side', side), side);
      await host.locator('.' + game + '-newgame').click();
      await entry.focus();
      await page.keyboard.press('ArrowUp');
      expect(await page.evaluate(() => document.activeElement.dataset.square)).toBe(flipped);
      await page.close();
    }
  } finally {
    await browser?.close();
    await server.close();
  }
}, 30000);
