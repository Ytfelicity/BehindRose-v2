import assert from 'node:assert/strict';
import { expect as baseExpect } from '@playwright/test';
import { launchCaptureBrowser } from '../scripts/browser-runtime.mjs';

const expect = baseExpect.configure({ timeout: 10000 });
const base = new URL(process.env.BEHINDROSE_TEST_URL || 'http://127.0.0.1:4317/');
const browser = await launchCaptureBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 910 }, serviceWorkers: 'block' });
const errors = [], probes = [], metadata = [], pending = [];
const resolver = '1.1.1.1';
let hold = 0;
const headers = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  window.RTCPeerConnection = undefined;
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => { window.report = value; } } });
});
await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin === base.origin && url.pathname === '/api/session') return route.fulfill({ json: { ready: false } });
  if (url.origin === base.origin && !url.pathname.startsWith('/api/')) return route.continue();
  const sample = /^([a-z0-9]{40})-(\d+)\.ipleak\.net$/.exec(url.hostname);
  if (sample && url.pathname === '/dnsdetection/') {
    const step = Number(sample[2]);
    probes.push(step);
    if (step === hold) await new Promise(resolve => pending.push(resolve));
    return route.fulfill({ headers, json: { session: sample[1], ip: { [resolver]: step } } }).catch(() => {});
  }
  if (url.hostname === 'ipleak.net' && url.pathname === '/json/' + resolver) {
    metadata.push(url.href);
    if (hold === 'metadata') await new Promise(resolve => pending.push(resolve));
    return route.fulfill({ headers, json: { ip: resolver, isp_name: 'Cloudflare' } }).catch(() => {});
  }
  if (['api.ipify.org', 'api6.ipify.org'].includes(url.hostname)) {
    return route.fulfill({ headers, json: { ip: url.hostname === 'api.ipify.org' ? '192.0.2.1' : '2001:db8::1' } });
  }
  errors.push('Unexpected request ' + url.origin + url.pathname);
  return route.abort();
});

const release = () => { hold = 0; for (const resolve of pending.splice(0)) resolve(); };
const status = value => expect(page.locator('#dns-status')).toHaveAttribute('data-state', value);
const progress = async (text, percent) => {
  await expect(page.locator('#progress-text')).toHaveText(text);
  await expect(page.locator('#progress')).toHaveAttribute('aria-valuetext', text);
  await expect(page.locator('#progress')).toHaveAttribute('aria-valuenow', String(percent));
  assert.equal(await page.locator('#progress-fill').evaluate(el => el.style.width), percent + '%');
};
const run = () => page.locator('#dns-run').click();
try {
  await page.goto(new URL('/network#browser-network', base).href);
  await expect(page.locator('#dns-mode')).toHaveValue('quick');
  await expect(page.locator('#scan-description')).toContainText('最长 6 秒');
  assert.equal(probes.length + metadata.length, 0);
  hold = 4;
  await run();
  await progress('3 / 5 次', 60);
  await expect(page.locator('#probe-dns-value')).toHaveText('3 / 5');
  await expect(page.locator('#dns-list')).toContainText('3 次命中');
  await expect(page.locator('#dns-mode')).toBeDisabled();
  await page.locator('#browser-progress').screenshot({ path: 'artifacts/dns-quick-progress.png' });
  release();
  await status('ready');
  assert.deepEqual(probes, [1, 2, 3, 4, 5]);
  assert.equal(metadata.length, 1);
  await expect(page.locator('#dns-source-list')).toContainText('5 / 5 次请求');
  await page.locator('#dns-mode').selectOption('continuous');
  await expect(page.locator('#dns-mode-hint')).toContainText('下次检测生效');
  await expect(page.locator('#dns-source-list')).toContainText('快速采样');
  await page.locator('#copy').click();
  const report = await page.evaluate(() => window.report);
  assert.match(report, /快速采样.*5 次/);
  assert.match(report, /5 \/ 5 次请求/);
  assert.doesNotMatch(report, /300 次|连续采样/);
  assert.equal(probes.length, 5, 'Changing selection does not start a new sample');

  hold = 4;
  await run();
  await progress('3 / 300 次', 1);
  await run();
  await status('cancelled');
  release();
  await expect(page.locator('#dns-list')).toContainText('3 次命中');
  await page.locator('#dns-mode').selectOption('quick');
  hold = 'metadata';
  await run();
  await progress('5 / 5 次 · 查询归属', 100);
  await status('ready');
  await expect(page.locator('#dns-list')).toContainText('归属信息未取得');
  release();

  await page.setViewportSize({ width: 375, height: 810 });
  await page.locator('#select-rtc').uncheck();
  hold = 3;
  const started = await page.evaluate(() => performance.now());
  await page.locator('#start').click();
  await progress('2 / 3 项 · DNS 2 / 5 次', 80);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('#browser-progress').screenshot({ path: 'artifacts/dns-quick-mobile.png' });
  await status('unavailable');
  const elapsed = await page.evaluate(start => performance.now() - start, started);
  await expect(page.locator('#stop')).toBeDisabled();
  await expect(page.locator('#dns-list')).toContainText('2 次命中');
  await expect(page.locator('#overall')).toContainText('DNS 采样超时');
  await expect(page.locator('#browser-network-title')).toHaveText('DNS 采样超时');
  const displayed = await page.locator('#elapsed').textContent();
  await expect(page.locator('#dns-note')).toContainText('不能视为无泄漏');
  await expect(page.locator('#ip4-address')).toHaveText('192.0.2.1');
  await expect(page.locator('#history-rows')).toContainText('本次数据不完整');
  assert.ok(elapsed >= 5800 && elapsed < 8000, 'Stalled probe should release in about six seconds: ' + elapsed);
  release();
  await run();
  await status('ready');
  await expect(page.locator('#dns-list')).toContainText('5 次命中');
  await expect(page.locator('#history-rows')).toContainText('地址未变化');
  await page.locator('#clear').click();
  await expect(page.locator('#progress-text')).toHaveText('0 / 0');
  assert.deepEqual(errors, []);
  console.log('PASS: IPLeak quick/continuous progress, partial results, metadata, mobile, reuse. Stalled mock finished in ' + Math.round(elapsed) + ' ms (UI: ' + displayed + ').');
} finally {
  release();
  await browser.close();
}
