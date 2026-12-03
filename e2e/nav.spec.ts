import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The header renders its nav items twice (an inline row and a disclosure) and CSS
// shows one copy per width. These tests assert what a visitor can see and click,
// not what is in the DOM. Until 2026-12-03 all eight links were in the DOM and
// none was visible on desktop: a closed <details> hides its content whatever
// `display` the content is given, and no test looked.

const NAV_ITEMS = 8;
// Widest classic desktop scrollbar. Headless Chromium draws none, so the row must
// fit with this much room to spare to fit in a real desktop browser.
const SCROLLBAR = 17;

// Single source for the breakpoint: the one min-width query in the header's CSS.
const headerSrc = readFileSync(
  path.join(process.cwd(), 'src/components/Header.astro'),
  'utf-8',
);
// Any width query counts (min- or max-, any unit, any spelling), so a second
// breakpoint written differently cannot slip past; the one allowed query must have
// exactly the form `@media (min-width: <n>px) {`.
const widthQueries = [...headerSrc.matchAll(/@media[^{]*width[^{]*\{/g)].map((m) => m[0]);
const only = widthQueries.length === 1 ? widthQueries[0].match(/^@media \(min-width: (\d+)px\) \{$/) : null;
if (!only) {
  throw new Error(
    `Header.astro must hold exactly one width query, written "@media (min-width: <n>px) {"; found: ${JSON.stringify(widthQueries)}`,
  );
}
const BREAKPOINT = Number(only[1]);

const nav = (page: Page) => page.getByRole('navigation', { name: 'Site navigation' });
// Role queries skip hidden elements, so this counts only links a visitor can reach.
const links = (page: Page) => nav(page).getByRole('link');

// Every nav link is rendered, and is the element under its own centre point.
async function expectAllClickable(page: Page) {
  await expect(links(page)).toHaveCount(NAV_ITEMS);
  for (const link of await links(page).all()) {
    await expect(link).toBeVisible();
    const state = await link.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        label: el.textContent?.trim() ?? '',
        rendered: el.checkVisibility(),
        hit: top === el || el.contains(top),
      };
    });
    expect(state.rendered, `"${state.label}" passes checkVisibility()`).toBe(true);
    expect(state.hit, `"${state.label}" is the element under its own centre`).toBe(true);
  }
}

for (const route of ['/', '/work/']) {
  test(`nav at 1440px on ${route}: every item is visible and clickable`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(route, { waitUntil: 'load' });
    await expectAllClickable(page);
    await expect(nav(page).locator('summary')).toBeHidden();
  });
}

test('nav at the breakpoint: one row, no overflow, room for a scrollbar', async ({ page }) => {
  await page.setViewportSize({ width: BREAKPOINT, height: 900 });
  await page.goto('/', { waitUntil: 'load' });
  await expectAllClickable(page);

  const m = await links(page).evaluateAll((els) => {
    const rects = els.map((el) => el.getBoundingClientRect());
    const brand = document.querySelector('header.site-header .brand')!;
    const inner = document.querySelector('header.site-header .site-header-inner')!;
    const innerStyle = getComputedStyle(inner);
    const row = els[0].closest('ul')!.getBoundingClientRect();
    const brandRect = brand.getBoundingClientRect();
    return {
      tops: rects.map((r) => Math.round(r.top)),
      firstLeft: rects[0].left,
      lastRight: rects[rects.length - 1].right,
      brandRight: brandRect.right,
      brandLines: brand.getClientRects().length,
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      needed:
        brandRect.width +
        row.width +
        parseFloat(innerStyle.columnGap) +
        parseFloat(innerStyle.paddingLeft) +
        parseFloat(innerStyle.paddingRight),
    };
  });

  expect(new Set(m.tops).size, `link tops ${m.tops.join(',')} share one row`).toBe(1);
  expect(m.brandLines, 'the name sits on one line').toBe(1);
  expect(m.brandRight, 'the name ends before the first item').toBeLessThan(m.firstLeft);
  expect(m.lastRight, 'the last item ends inside the viewport').toBeLessThanOrEqual(m.clientWidth);
  expect(m.scrollWidth, 'no horizontal overflow').toBeLessThanOrEqual(m.clientWidth);
  expect(
    m.needed,
    `name + items need ${m.needed.toFixed(1)}px; the ${BREAKPOINT}px breakpoint must leave ${SCROLLBAR}px for a scrollbar`,
  ).toBeLessThanOrEqual(BREAKPOINT - SCROLLBAR);
});

test('nav one pixel below the breakpoint: the toggle opens the list', async ({ page }) => {
  await page.setViewportSize({ width: BREAKPOINT - 1, height: 900 });
  await page.goto('/', { waitUntil: 'load' });

  // Closed: no link is reachable, the toggle is.
  await expect(links(page)).toHaveCount(0);
  const toggle = nav(page).locator('summary');
  await expect(toggle).toBeVisible();

  await toggle.click();
  await expectAllClickable(page);
  const scroll = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scroll.scrollWidth, 'the open list causes no horizontal overflow').toBeLessThanOrEqual(
    scroll.clientWidth,
  );
});

test('nav: the inline row and the disclosure list the same items in the same order', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load' });
  const read = (selector: string) =>
    page
      .locator(`header.site-header nav ${selector} a`)
      .evaluateAll((els) =>
        els.map(
          (a) => `${a.textContent?.trim()} -> ${a.getAttribute('href')} [${a.getAttribute('aria-current') ?? '-'}]`,
        ),
      );
  const inline = await read('ul.nav-inline');
  const dropdown = await read('details ul');
  expect(inline).toHaveLength(NAV_ITEMS);
  expect(dropdown).toEqual(inline);
});
