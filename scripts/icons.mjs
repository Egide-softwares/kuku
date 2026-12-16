// Draws the PNG app icons from the SVGs. Run again only when an icon changes.
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
for (const [svg, out, size] of [
  ['icon', 'icon-192', 192], ['icon', 'icon-512', 512],
  ['icon-maskable', 'icon-maskable-512', 512], ['icon-maskable', 'apple-touch-icon', 180],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>${readFileSync(`public/${svg}.svg`, 'utf8')}`);
  await page.screenshot({ path: `public/${out}.png`, omitBackground: true });
  await page.close();
}
await browser.close();
