#!/usr/bin/env node
// Screenshots of the static prototype with headless Chrome over the DevTools
// protocol. No dependencies: Node 22+ (global WebSocket) and Google Chrome.
//
//   node design/tools/shoot.mjs                 # every shot in SHOTS
//   node design/tools/shoot.mjs store-taqueria  # only shots whose name matches (a regular expression)
//
// Output: the full set goes to design/screens/all/<name>-<width>.png (git-ignored; CI uploads it as
// an artifact). design/tools/optimise.py then writes the curated set listed in its KEEP to
// design/screens/ as lossless WebP: the only screenshots kept in git.
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const OUT = join(ROOT, 'screens', 'all');

// [name, page, widths, options]  options: theme 'dark', full (whole page height)
const D = { theme: 'dark' };
const SHOTS = [
  ['index', 'index.html', [390, 1440]],
  ['themes', 'themes.html', [1440], { full: true }],
  ['brand', 'brand.html', [1440], { full: true }],
  ['brand-dark', 'brand.html', [1440], { full: true, theme: 'dark' }],
  ['store-taqueria-rtl', 'store-taqueria.html?dir=rtl', [390]],
  ['checkout-en-XA', 'checkout.html?lang=en-XA', [390]],
  ['app-home', 'app.html#screen=home', [390]],
  ['app-home-dark', 'app.html#screen=home', [390], D],
  ['app-store', 'app.html#screen=store', [390]],
  ['app-track', 'app.html#screen=track', [390]],
  ['app-track-push', 'app.html#screen=track-push', [390]],
  ['app-mode', 'app.html#screen=mode', [390]],
  ['app-biz-orders', 'app.html#screen=biz-orders', [390]],
  ['app-biz-orders-dark', 'app.html#screen=biz-orders', [390], D],
  ['app-biz-orders-offline', 'app.html#screen=biz-orders-offline', [390]],
  ['app-biz-menu', 'app.html#screen=biz-menu', [390]],
  ['app-biz-menu-dark', 'app.html#screen=biz-menu', [390], D],
  ['app-biz-camera', 'app.html#screen=biz-camera', [390]],
  ['store-taqueria', 'store-taqueria.html', [390, 1440]],
  ['store-taqueria-dark', 'store-taqueria.html', [390, 1440], D],
  ['store-taqueria-item', 'store-taqueria.html#open=item-pastor', [390, 1440]],
  ['store-taqueria-nophotos', 'store-taqueria.html?photos=0', [390]],
  ['store-brand-picker', 'store-taqueria.html?try=F5E663#open=brand-picker', [390]],
  ['cart', 'cart.html', [390, 1440]],
  ['cart-dark', 'cart.html', [390], D],
  ['checkout-separate', 'checkout.html?fee=separate', [390, 1440], { full: true }],
  ['checkout-included', 'checkout.html?fee=included', [390, 1440], { full: true }],
  ['checkout-dark', 'checkout.html', [390], D],
  ['track', 'track.html', [390, 1440]],
  ['track-dark', 'track.html', [390], D],
  ['booking-service', 'booking.html#step=1', [390, 1440]],
  ['booking-staff', 'booking.html#step=2', [390]],
  ['booking-slot', 'booking.html#step=3', [390, 1440]],
  ['booking-slot-dark', 'booking.html#step=3', [390, 1440], D],
  ['booking-deposit', 'booking.html#step=4', [390, 1440]],
  ['shop-product', 'shop-product.html', [390, 1440]],
  ['shop-product-dark', 'shop-product.html', [390], D],
  ['marketplace', 'marketplace.html', [390, 1440]],
  ['marketplace-dark', 'marketplace.html', [390], D],
  ['dash-home', 'dash-home.html', [390, 834, 1440]],
  ['dash-home-dark', 'dash-home.html', [834, 1440], D],
  ['dash-orders', 'dash-orders.html', [834, 1440]],
  ['dash-orders-dark', 'dash-orders.html', [1440], D],
  ['dash-orders-bulk', 'dash-orders.html?sel=1', [1440]],
  ['dash-orders-loading', 'dash-orders.html?state=loading', [1440]],
  ['dash-orders-empty', 'dash-orders.html?state=empty', [834]],
  ['dash-orders-error', 'dash-orders.html?state=error', [1440]],
  ['dash-orders-keys', 'dash-orders.html?keys=1', [1440]],
  ['dash-orders-en-XA', 'dash-orders.html?lang=en-XA', [1440]],
  ['dash-menu-loading', 'dash-menu.html?state=loading', [1440]],
  ['dash-palette', 'dash-orders.html?palette=1', [1440]],
  ['dash-menu', 'dash-menu.html', [834, 1440]],
  ['dash-menu-dark', 'dash-menu.html', [1440], D],
  ['dash-menu-edit', 'dash-menu.html?edit=1', [834, 1440]],
  ['dash-billing', 'dash-billing.html', [834, 1440]],
  ['dash-billing-dark', 'dash-billing.html', [1440], D],
  ['kitchen', 'kitchen.html', [390, 1440], D],
  ['kitchen-light', 'kitchen.html', [1440]],
  ['signup-account', 'signup.html#step=1', [390, 1440]],
  ['signup-import', 'signup.html#step=3', [390, 1440]],
  ['signup-review', 'signup.html#step=4', [390, 1440]],
  ['signup-review-dark', 'signup.html#step=4', [1440], D],
];

const HEIGHT = { 390: 844, 834: 1112, 1440: 900 };
const filter = process.argv[2];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), 'proto-cdp-'));
  const chrome = spawn(
    CHROME,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--use-mock-keychain',
      '--password-store=basic',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  const [port] = readFileSync(portFile, 'utf8').split('\n');
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const page = targets.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const waiters = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else if (m.method) waiters.filter((w) => w.method === m.method).forEach((w) => w.resolve(m));
  });
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (m) =>
        m.error ? rej(new Error(method + ': ' + m.error.message)) : res(m.result),
      );
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const once = (method) => new Promise((resolve) => waiters.push({ method, resolve }));
  await send('Page.enable');

  for (const [name, target, widths, opts = {}] of SHOTS) {
    if (filter && !new RegExp(filter).test(name)) continue;
    for (const w of widths) {
      const mobile = w < 768;
      await send('Emulation.setDeviceMetricsOverride', {
        width: w,
        height: HEIGHT[w] || 900,
        deviceScaleFactor: mobile ? 1.5 : 1,
        mobile,
      });
      await send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-color-scheme', value: opts.theme || 'light' },
          { name: 'prefers-reduced-motion', value: 'reduce' },
        ],
      });
      const [path, hash] = target.split('#');
      const q = (path.includes('?') ? '&' : '?') + 'shot=1&theme=' + (opts.theme || 'light');
      const url =
        'file://' +
        join(ROOT, 'prototype', path.split('?')[0]) +
        (path.includes('?') ? '?' + path.split('?')[1] : '') +
        q +
        (hash ? '#' + hash : '');
      await send('Page.navigate', { url: 'about:blank' });
      const loaded = once('Page.loadEventFired');
      await send('Page.navigate', { url });
      await loaded;
      await sleep(opts.full ? 1200 : 400);
      if (opts.full) {
        const { result } = await send('Runtime.evaluate', {
          expression: 'Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)',
          returnByValue: true,
        });
        await send('Emulation.setDeviceMetricsOverride', {
          width: w,
          height: Math.min(result.value, 4000),
          deviceScaleFactor: mobile ? 1.5 : 1,
          mobile,
        });
        await sleep(300);
      }
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      const file = join(OUT, `${name}-${w}.png`);
      writeFileSync(file, Buffer.from(shot.data, 'base64'));
      console.log('wrote', file);
    }
  }
  ws.close();
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
  spawnSync('python3', [join(ROOT, 'tools', 'optimise.py')], { stdio: 'inherit' });
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
