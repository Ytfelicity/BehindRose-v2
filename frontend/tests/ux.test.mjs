import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { expect } from '@playwright/test';
import { launchCaptureBrowser } from '../scripts/browser-runtime.mjs';

const base = new URL(process.env.BEHINDROSE_TEST_URL || 'http://127.0.0.1:4317/');
const output = new URL('../../artifacts/ux/', import.meta.url);
await mkdir(output, { recursive: true });
const browser = await launchCaptureBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 820 }, locale: 'zh-CN', serviceWorkers: 'block', reducedMotion: 'reduce' });
page.setDefaultTimeout(5500);
const frame = page.frameLocator('#network-frame');
const commands = [], external = [], errors = [];
const widths = [320, 360, 393, 480, 555, 640, 720, 767, 768, 820, 912, 990, 1024, 1080, 1200, 1280, 1440, 1920];
const localState = {
  status: { operation: null },
  health: {
    demo: true, checkedAt: '2026-12-14T08:00:00Z', detectionProxyPort: 7897,
    host: { found: true, compatible: true, running: true, version: '2.5.7' },
    findings: ['系统接管', 'Chrome DNS', 'Edge DNS', 'Firefox DNS'].map(title => ({ title, state: '已配置', detail: '离线测试' })),
    clashIpv6: { title: 'Clash IPv6', state: '已关闭', detail: '离线测试' },
    singMix: { title: '分流规则', state: '已配置', detail: '离线测试' },
  },
  'quality-proxies': { candidates: [7897, 10809].map(port => ({ port, sources: ['测试'], loopbackOnly: true })), notes: [] },
  'quality-status': { state: 'idle', family: 4, route: 'proxy', stage: '尚未开始', current: 0, total: 1, report: null },
  'claude-backups': [], 'claude-timezone-backups': [], backups: [], 'clash-full-backups': [],
};
const setHash = async hash => {
  await page.evaluate(target => { location.hash = target; }, hash);
  await expect(page).toHaveURL(new RegExp('#' + hash + '$'));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
};
const tab = name => page.locator('.network-jump-links a[href="#' + name + '"]');
const screenshot = async name => {
  await page.mouse.move(4,4);
  const bytes = await page.screenshot({ animations: 'disabled' });
  await writeFile(new URL(name + '.png', output), bytes);
};
let release;
const paused = new Promise(resolve => { release = resolve; });
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  window.RTCPeerConnection = undefined;
  window.__native = [];
  window.chrome = window.chrome || {};
  window.chrome.webview = { postMessage: message => window.__native.push(message), addEventListener() {} };
});
await page.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin !== base.origin) {
    external.push(url.hostname);
    if (!['api.ipify.org', 'api6.ipify.org'].includes(url.hostname)) return route.abort('blockedbyclient');
    await paused;
    const ip = url.hostname === 'api.ipify.org' ? '203.0.113.8' : '2001:db8:3333:4444:5555:6666:7777:8888';
    return route.fulfill({ json: { ip }, headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
  }
  if (url.pathname === '/api/session') return route.fulfill({ json: { token: 'mock-ux', ready: true } });
  if (url.pathname === '/api/local') {
    const { command } = route.request().postDataJSON();
    commands.push(command);
    if (!Object.hasOwn(localState, command)) {
      errors.push(command); return route.fulfill({ status: 400, json: { error: '测试不允许此操作' } });
    }
    return route.fulfill({ json: { data: localState[command] } });
  }
  if (url.pathname.startsWith('/api/')) { errors.push(url.pathname); return route.abort('blockedbyclient'); }
  return route.continue();
});

async function inspect(width, view, action) {
  const detector = ['browser-network', 'ip-quality', 'connectivity'].includes(view);
  const result = await page.evaluate(({ action, detector }) => {
    const frame = document.querySelector('#network-frame');
    const doc = detector ? frame.contentDocument : document;
    const target = doc.querySelector(action);
    if (!target) return { missing: action };
    const bounds = target.getBoundingClientRect();
    const top = detector ? frame.getBoundingClientRect().top : 0;
    const title = doc.querySelector(detector ? '[data-detector]:not([hidden]) h2' : '.page:not([hidden]) h1');
    const heading = title?.getBoundingClientRect();
    const nav = document.querySelector('.network-jump-links, .ch-tabs');
    const cutoffs = [...doc.querySelectorAll('button,a,select,summary')].filter(el =>
      el.getClientRects().length && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 3 && !el.closest('.ch-terminal')
    ).map(el => (el.getAttribute('aria-label') || el.textContent || el.className).trim().slice(0,25));
    return {
      shellOverflow: document.documentElement.scrollWidth - innerWidth,
      panelOverflow: doc.documentElement.scrollWidth - (detector ? frame.clientWidth : innerWidth),
      navOverflow: nav ? nav.scrollWidth - nav.clientWidth : 0, headingHeight: heading?.height,
      actionWidth: bounds.width, actionHeight: bounds.height, actionBottom: bounds.bottom + top,
      limit: document.getElementById('status-ui').getBoundingClientRect().top, cutoffs,
    };
  }, { action, detector });
  const message = view + ' ' + width + 'px ' + JSON.stringify(result);
  assert.ok(!result.missing && result.shellOverflow <= 1 && result.panelOverflow <= 1 && result.navOverflow <= 1, message);
  assert.ok(result.actionWidth >= 36 && result.actionHeight >= 34, message);
  assert.ok(result.headingHeight && result.headingHeight <= 76, message);
  if (view === 'browser-network' || view === 'claude') assert.ok(result.actionBottom <= result.limit, message);
  assert.deepEqual(result.cutoffs, [], message);
}

try {
  await page.goto(base.href);
  await expect(frame.locator('#start')).toBeEnabled();
  const layouts = [
    ['browser-network', '#start'], ['ip-quality', '.quality-controls button'], ['connectivity', '.connectivity-tools button'],
    ['claude', '.cq-action'], ['claude-privacy', '.ch-primary'], ['claude-services', '.ch-primary'],
    ['overview', '#protect-now'], ['backups', '#full-backup-create'], ['settings', '#copy-report'],
  ];
  for (const [view, action] of layouts) {
    await setHash(view);
    for (const width of widths) {
      await page.setViewportSize({ width, height: width < 768 ? 790 : 720 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))));
      await inspect(width, view, action);
      if (width === 393 && view === 'browser-network') await screenshot('narrow');
    }
  }
  assert.equal(external.length, 0, 'Opening every route must not start probes');
  assert.ok(!commands.some(cmd => cmd.startsWith('claude-') || cmd.endsWith('-start')));
  await page.setViewportSize({ width:1280, height:820 });
  await setHash('browser-network');
  await expect(frame.locator('[data-detector]:visible')).toHaveCount(1);
  await expect(frame.locator('#browser-progress')).toBeHidden();
  await expect(frame.locator('#network-map .probe-branch')).toHaveCount(3);
  await screenshot('home');
  await frame.locator('#probe-rtc').click();
  await expect(frame.locator('#rtc-title')).toBeFocused();
  const heading = await frame.locator('#rtc-title').boundingBox();
  const toolbar = await page.locator('#tabs-ui').boundingBox();
  assert.ok(heading.y > toolbar.y + toolbar.height, 'The sticky navigation must not cover the anchor target');
  await page.evaluate(() => scrollTo(0,0));
  const options = page.locator('.context-trigger');
  await options.click();
  const close = page.locator('.context-close');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.locator('.context-source')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await options.click();
  await page.locator('.context-source').click();
  await expect(frame.locator('#sources')).toHaveJSProperty('open', true);
  await expect(frame.locator('#sources summary')).toBeInViewport();
  await expect(frame.locator('#sources summary')).toBeFocused();
  assert.equal(browser.contexts()[0].pages().length, 1);
  await frame.locator('#sources summary').click();
  await page.evaluate(() => scrollTo(0,0));
  await options.click();
  for (const input of await page.getByRole('switch').all()) { await input.click(); }
  await close.click();
  await expect(frame.locator('#start')).toBeDisabled();
  await expect(frame.locator('#scan-description')).toContainText('至少选择一项');
  await frame.locator('#ip-run').click();
  await expect.poll(() => external.length).toBe(2);
  await expect(frame.locator('#stop')).toBeVisible();
  await expect(frame.locator('#ip-run')).toHaveAccessibleName('停止 IP 检测');
  await tab('ip-quality').click();
  await expect(options).toHaveCount(0);
  await expect(frame.locator('#quality-root')).toBeVisible();
  await expect(frame.locator('#browser-network')).toBeHidden();
  await expect(page.locator('.task-return')).toBeVisible();
  await frame.getByRole('combobox', { name: '检测代理端口' }).selectOption('10809');
  await page.locator('.console-sidebar-content a[href="#overview"]').click();
  await expect(page.locator('#page-overview')).toBeVisible();
  await page.locator('.task-return').click();
  await expect(frame.locator('#browser-network')).toBeVisible();
  await expect(frame.locator('#stop')).toBeEnabled();
  await screenshot('pending');
  release();
  await expect(frame.locator('#ip4-address')).toHaveText('203.0.113.8');
  await expect(frame.locator('#stop')).toBeDisabled();
  await expect(frame.locator('#ip6-address')).toContainText('7777:8888');
  await expect(frame.locator('.dashboard-metric:visible')).toHaveCount(2);
  await expect(frame.locator('.resolver-summary')).toBeHidden();
  await expect(frame.locator('.rtc-summary')).toBeHidden();
  assert.ok(await frame.locator('.ip-card').first().evaluate(el => parseInt(getComputedStyle(el).paddingLeft) >= 12));
  const statuses = await frame.locator('body').evaluate(() => window.__native.findLast(m => m.kind === 'completed').statuses);
  assert.deepEqual(statuses, ['ready', 'ready', ...Array(6).fill('skipped')]);
  await frame.locator('#probe-ip').click();
  await expect(frame.locator('#ipv4-title')).toBeFocused();
  await frame.locator('#geo-retry').click();
  await expect(tab('ip-quality')).toHaveAttribute('aria-current', 'location');
  await expect(frame.getByRole('combobox', { name: '检测代理端口' })).toHaveValue('10809');
  await page.goBack();
  await expect(frame.locator('#ip4-address')).toBeVisible();
  await expect(frame.locator('#ip4-address')).toHaveText('203.0.113.8');
  await frame.locator('#clear').click();
  await expect(frame.locator('#browser-network')).toHaveAttribute('data-stage','idle');
  await expect(frame.locator('#ip4-address')).toHaveText('—');
  await setHash('backups');
  await page.locator('.recovery-shortcut').click();
  await expect(page).toHaveURL(/#claude-recovery$/);
  await expect(page.locator('#page-claude')).toBeVisible();
  await expect(page.locator('.cq-hero')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('#page-backups')).toBeVisible();
  assert.deepEqual(errors, []);
  assert.deepEqual(external.sort(), ['api.ipify.org','api6.ipify.org']);
  console.log('PASS: ' + widths.length * layouts.length + ' view/width checks, options focus and sources, IP-only run, activity link, retained selections, history and Claude recovery. Only local fixtures.');
} finally {
  release();
  await browser.close();
}
