import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { launchCaptureBrowser } from '../scripts/browser-runtime.mjs';
import { mkdir } from 'node:fs/promises';

const base = new URL(process.env.BEHINDROSE_TEST_URL || 'http://127.0.0.1:4317/');
const browser = await launchCaptureBrowser();
const page = await browser.newPage({ viewport: { width: 1360, height: 1080 }, reducedMotion: 'reduce' });
const hosts = ['claude.ai', 'claude.com', 'platform.claude.com', 'api.anthropic.com', 'downloads.claude.ai'];
const commands = [], probes = [], errors = [];
const proxy = { kind: 'local', port: 7897, split: false, bypassApi: false, override: false };
let demo = false, port = null, iteration = 0, delay = false, fallback = false, dnsRequests = 0, changed = false;
let exitRun = false, oldPort = false, nextIp = '1.1.1.1', echoRequests = 0;
let owner = 'recognized', configured = false, conflict = false, holdSetup, bypass = false;
let processState = 'not-found', desktop = false;
const zoneId = 'e'.repeat(32), zonePlanId = 'f'.repeat(32);
const backupId = 'c'.repeat(32), undoId = 'd'.repeat(32);
const output = '../artifacts/ux';
await mkdir(output, { recursive: true });
page.setDefaultTimeout(8000);
page.on('pageerror', error => errors.push(error.message));
await page.addInitScript(() => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
  window.RTCPeerConnection = undefined;
});
await page.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin === base.origin) {
    if (url.pathname === '/api/session') return route.fulfill({ json: { ready: true, token: 'test', desktop } });
    if (!url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/api/update-status') return route.fulfill({ json: { status: 'test', enabled: false } });
    if (url.pathname !== '/api/local') return route.abort();
    const { command, mode } = request.postDataJSON();
    commands.push(command);
    if (command === 'claude-process-check') assert.deepEqual(request.postDataJSON(), { command });
    if (command === 'claude-proxy-configure') {
      assert.deepEqual(request.postDataJSON(), { command });
      if (holdSetup) await holdSetup;
      if (conflict) return route.fulfill({ status: 409, json: { error: '监听进程已更换，未修改 Claude 配置。' } });
      const state = !port || owner !== 'recognized' ? 'blocked' : configured ? 'unchanged' : 'applied';
      const message = state === 'blocked' ? '请先启动 Clash Verge Rev。'
        : state === 'unchanged' ? '代理已指向当前端口，无需写入或创建新备份。'
        : '已备份并核对代理设置。请重新打开 Claude Code 会话。';
      if (state === 'applied') configured = true;
      return route.fulfill({ json: { data: { demo, result: { state, message, proxyPort: port, backedUp: state === 'applied', bypassApi: bypass, customRoute: false } } } });
    }
    if (command === 'claude-timezone-restore-plan') assert.deepEqual(request.postDataJSON(), { command, backupId: zoneId });
    if (command === 'claude-restore-plan') assert.deepEqual(request.postDataJSON(), { command, backupId });
    if (command === 'claude-restore') {
      assert.deepEqual(request.postDataJSON(), { command, planId: undoId });
      configured = false;
    }
    if (command === 'claude-health-start') { exitRun = false; iteration++; assert.equal(mode, 'clash'); }
    if (command === 'claude-ip-start') {
      assert.deepEqual(request.postDataJSON(), { command, proxyPort: 7897 });
      assert.equal(demo, false);
      exitRun = true;
    }
    const runId = String(iteration).padStart(32, '0');
    const results = hosts.map((host, i) => {
      const state = iteration === 1 && i === 3 ? 'tls' : 'http';
      return { host, state, status: state !== 'http' ? null : i === 0 ? 403 : 200, milliseconds: 85 + i * 6 };
    });
    const data = {
      status: { operation: null }, health: { host: { compatible: true, running: !!port }, checkedAt: new Date(),
        tunRuntime: { title: '虚拟网卡运行状态', state: '运行中' }, clashIpv6: { title: 'Clash IPv6', state: '已关闭' }, singMix: { title: 'DNS 防护配置', state: '已配置' },
        findings: ['系统流量接管', 'Chrome DNS', 'Edge DNS', 'Firefox DNS'].map(title => ({ title, state: '已配置' })) },
      'quality-status': { state: 'idle' }, 'quality-proxies': { candidates: [], notes: [] },
      'proxy-network-status': { state: 'idle' },
      'claude-health-inspect': { demo, clashPort: port, webViewProxyPort: oldPort ? 7899 : 7897, process: proxy,
        settings: configured ? { ...proxy, localPair: true } : { ...proxy, kind: 'none', port: null },
        systemProxy: { kind: 'local', port: 7897 }, listenerState: demo ? 'demo' : port ? owner : 'missing' },
      'claude-timezone-backups': [{ id: zoneId, beforeLabel: 'UTC', afterLabel: 'UTC+08', canRestore: true, state: 'applied', createdAt: new Date() }],
      'claude-timezone-restore-plan': { id: zonePlanId, currentLabel: 'UTC+08', targetLabel: 'UTC', action: 'restore', hasChanges: true, expires: new Date(Date.now() + 600000), warnings: [] },
      'claude-backups': configured ? [{ id: backupId, createdAt: new Date(), canRestore: true, mode: 'preserve', state: 'applied' }] : [],
      'claude-restore-plan': { id: undoId, mode: 'preserve', action: 'restore', proxyPort: 0, expires: new Date(Date.now() + 600000),
        hasChanges: true, changes: [{ title: 'Claude 用户配置', beforeText: '当前配置', afterText: '恢复备份中的配置' }], warnings: [] },
      'claude-restore': { success: true, state: 'restored', message: '已恢复配置。' },
      'claude-ip-start': { state: 'running', proxyPort: port, runId, results: [] },
      'claude-ip-port': { port, listenerState: owner },
      'claude-process-check': { state: processState, at: new Date(), proxyPort: port, processes: processState === 'observed' ? 1 : 0,
        matched: 2, otherLoopback: 0, nonLoopbackV4: 1, nonLoopbackV6: 0 },
      'claude-health-start': { state: 'running', proxyPort: port, runId, results: [] },
      'claude-health-status': { state: delay ? 'running' : 'done', proxyPort: port, runId, results: delay ? [] : results,
        exit: !exitRun ? null : { ipv4: nextIp, ipv6: null, quality: { ip: nextIp, countryCode: 'US', fraudScore: 0, asn: nextIp === '1.1.1.1' ? 13335 : 15169, residential: false } } },
      'claude-health-stop': { state: 'stopped', proxyPort: port, runId, results: [] },
    }[command];
    assert.ok(data, 'Unexpected command ' + command);
    return route.fulfill({ json: { data } });
  }
  if (hosts.includes(url.hostname)) {
    probes.push(url.href);
    assert.equal(request.method(), 'HEAD');
    assert.equal(url.href, 'https://' + url.hostname + '/');
    assert.ok(!request.headers().referer && !request.headers().authorization && !request.headers().cookie);
    return route.fulfill({ status: 200 });
  }
  const headers = { 'Access-Control-Allow-Origin': '*' };
  if (['api.ipify.org', 'api6.ipify.org'].includes(url.hostname)) {
    echoRequests++;
    return route.fulfill({ headers, json: { ip: url.hostname === 'api.ipify.org' ? '1.1.1.1' : '2606:4700:4700::1111' } });
  }
  dnsRequests++;
  if (fallback && url.hostname === 'bash.ws' && url.pathname === '/id') return route.fulfill({ headers, body: 'fixture' });
  if (fallback && url.hostname.endsWith('.bash.ws')) return route.fulfill({ headers, body: '' });
  if (fallback && url.hostname === 'bash.ws') return route.fulfill({ headers, json: [{ type: 'dns', ip: '8.8.4.4' }] });
  if (fallback) return route.abort();
  if (url.hostname.endsWith('.edns.ip-api.com')) return route.fulfill({ headers, json: { dns: { ip: changed ? '8.8.8.8' : '1.1.1.1' } } });
  if (url.hostname.endsWith('.ipv4.surfsharkdns.com')) return route.fulfill({ headers, json: { 7: { IP: '1.1.1.1' } } });
  if (url.hostname.endsWith('.dns.myipstack.com')) return route.fulfill({ headers, body: 'udp:2606:4700:4700::1111:41321' });
  if (url.hostname.endsWith('.u.fastly-analytics.com')) return route.fulfill({ headers, json: { dns_resolver_info: { ip: '9.9.9.9' } } });
  errors.push('Unexpected request: ' + url.hostname);
  return route.abort();
});
const button = name => page.getByRole('button', { name, exact: true });
try {
  await page.goto(new URL('#claude', base).href);
  const configure = page.locator('.cq-action');
  const quickCalls = () => commands.filter(command => command === 'claude-proxy-configure').length;
  await expect(page.locator('.ch-tabs button')).toHaveText(['一键配置', 'IP 防护', '服务连通性']);
  await expect(configure).toHaveText('一键配置 Claude Code');
  await expect(page.locator('#claude-ui')).not.toContainText(/配置手册|预览 Claude 代理配置|下载脚本/);
  await expect(page.locator('#claude-ui input, #claude-ui select, #claude-ui .handbook-step-card')).toHaveCount(0);
  assert.equal(commands.filter(c => c.startsWith('claude')).length, 0);
  await page.setViewportSize({ width: 1360, height: 870 });
  await page.screenshot({ path: output + '/one-click.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await expect(configure).toBeInViewport();
  await page.screenshot({ path: output + '/one-click-mobile.png' });
  await page.setViewportSize({ width: 1360, height: 870 });
  let release;
  holdSetup = new Promise(resolve => { release = resolve; });
  port = 7897;
  await configure.evaluate(el => { el.click(); el.click(); });
  await expect(configure).toBeDisabled();
  await expect(button('恢复记录')).toBeDisabled();
  await expect(button('IP 防护')).toBeDisabled();
  await expect.poll(quickCalls).toBe(1);
  release(); holdSetup = null;
  await expect(page.locator('.cq-hero')).toHaveAttribute('data-state', 'done');
  await expect(page.locator('.cq-result')).toContainText('127.0.0.1:7897');
  assert.equal(configured, true);
  assert.deepEqual(commands.filter(c => c.startsWith('claude')), ['claude-proxy-configure']);
  assert.equal(echoRequests + dnsRequests + probes.length, 0);
  await page.screenshot({ path: output + '/one-click-done.png' });
  await configure.click();
  await expect(page.locator('.cq-result')).toContainText('无需写入或创建新备份');
  assert.equal(quickCalls(), 2);
  await page.getByRole('link', { name: '核对 IP 出口', exact: true }).click();
  await expect(page).toHaveURL(/#claude-privacy$/);
  await expect(page.getByRole('heading', { name: 'Claude IP 防护' })).toBeVisible();
  await expect(page.locator('.cp-identity')).toHaveCount(0);
  assert.equal(echoRequests + dnsRequests + probes.length, 0, 'The post-setup link changes view without probing');
  await expect(page.locator('.cp-consent input')).not.toBeChecked();
  await expect(page.locator('#message')).toBeHidden();
  await page.setViewportSize({ width: 1360, height: 1080 });
  await page.screenshot({ path: output + '/privacy-start.png' });
  await button('仅查本机').click();
  await expect(page.locator('.ch-message')).toContainText('未查询公网出口');
  await expect(page.locator('.cp-setup')).toContainText('Mihomo 系列进程');
  await expect(page.locator('.cp-setup')).toContainText('Windows HTTPS 代理');
  assert.ok(!commands.includes('claude-process-check'), 'A write must not inspect running clients');
  await button('核对 Claude 连接').click();
  await expect(page.locator('.cp-peers')).toContainText('未找到同一 Windows 会话');
  processState = 'observed';
  await button('重新核对连接').click();
  await expect(page.locator('.cp-peers')).toContainText('非回环连接可能仍受 TUN 接管');
  await expect(page.locator('.cp-peers dd')).toHaveText(['2', '0', '1', '0']);
  await page.screenshot({ path: output + '/privacy-connections.png' });
  processState = 'changed';
  await button('重新核对连接').click();
  await expect(page.locator('.cp-peers')).toContainText('本次结果已丢弃');
  await expect(page.locator('.cp-peers dd')).toHaveCount(0);
  assert.equal(quickCalls(), 2);
  port = null;
  await button('一键配置').click();
  await button('恢复记录').click();
  await expect(page.locator('.claude-setup')).not.toContainText('旧版时区备份');
  await button('预览恢复').click();
  await expect(button('确认恢复')).toBeDisabled();
  await page.screenshot({ path: output + '/restore.png' });
  await page.locator('.claude-confirm input').check();
  await button('确认恢复').click();
  await expect(page.locator('.claude-success')).toContainText('已恢复配置');
  await button('收起恢复记录').click();
  desktop = true;
  await button('恢复记录').click();
  await button('预览恢复时区').click();
  await expect(page.locator('.claude-review')).toContainText('Windows 显示时区');
  await expect(button('确认恢复时区')).toBeDisabled();
  await button('取消').click();
  assert.ok(!commands.some(c => ['claude-timezone-apply','claude-timezone-restore'].includes(c)));
  await button('收起恢复记录').click();
  desktop = false;
  await expect(configure).toHaveText('一键配置 Claude Code');
  await configure.click();
  await expect(page.locator('.cq-result')).toContainText('请先启动 Clash');
  await expect(page.locator('.cq-result code')).toHaveCount(0);
  await expect(configure).toHaveText('重试配置');
  await page.screenshot({ path: output + '/one-click-blocked.png' });
  port = 7897; conflict = true;
  await configure.click();
  await expect(page.locator('.cq-result')).toContainText('监听进程已更换');
  assert.equal(quickCalls(), 4, 'A conflict never retries a write');
  assert.equal(configured, false);
  conflict = false; bypass = true;
  await configure.click();
  await expect(page.locator('.cq-caution')).toContainText('NO_PROXY');
  assert.equal(quickCalls(), 5);
  await button('IP 防护').click();
  await expect(page.locator('.cp-peers')).not.toContainText('本次结果已丢弃');
  port = null;
  await button('检查代理出口').click();
  await expect(page.locator('.ch-message')).toContainText('未尝试直连');
  port = 7897; owner = 'other';
  await button('检查代理出口').click();
  await expect(page.locator('.ch-message')).toContainText('由其他或多个进程监听');
  owner = 'recognized';
  await button('清空').click();
  assert.equal(configured, true);
  assert.equal(commands.includes('claude-ip-start'), false);
  assert.equal(echoRequests + dnsRequests + probes.length, 0);
  port = 7897;
  await button('检查代理出口').click();
  await expect(page.locator('.cp-identity')).toContainText('0 / 100');
  await expect(page.locator('.cp-identity')).toContainText('非住宅');
  assert.ok(!commands.includes('claude-ip-port'), 'No port polling by default');
  await expect(page.locator('.cp-privacy')).not.toContainText('1.1.1.1');
  await button('显示完整地址').click();
  await expect(page.locator('.cp-identity')).toContainText('1.1.1.1');
  await page.locator('.cp-consent input').check();
  oldPort = true;
  await button('重新检查出口').click();
  await expect(page.locator('.cp-notes')).toContainText('浏览器对照未执行');
  assert.equal(echoRequests + dnsRequests + probes.length, 0);
  oldPort = false;
  await button('重新检查出口').click();
  await expect(page.locator('.cp-compare')).toContainText('0 / 4 个来源有结果');
  await expect(page.locator('.cp-compare')).toContainText('4 / 4 个来源');
  assert.equal(echoRequests, 2);
  await page.frames().find(frame => frame.url().endsWith('/network')).evaluate(() => {
    window.RoseMyIP.probeRtc = async host => ({ status: 'ready', address: host.includes('google') ? '9.9.9.9' : '1.1.1.1' });
  });
  nextIp = '8.8.8.8';
  await button('重新检查出口').click();
  await expect(page.locator('.cp-notes')).toContainText('WebRTC 返回了额外地址');
  await expect(page.locator('.cp-privacy')).toContainText('IPv4 已变化');
  await expect(page.locator('.cp-notes')).toContainText('浏览器 IPv4 与代理出口不同');
  await expect(page.locator('.cp-notes')).toContainText('没有同协议样本');
  await page.locator('.cp-compare + details summary').click();
  const hidden = await page.locator('.cp-privacy').innerText();
  assert.doesNotMatch(hidden, /8\.8\.8\.8|2606:4700:4700|9\.9\.9\.9|1\.1\.1\.1/);
  await expect(page.locator('#message')).toBeHidden();
  await page.locator('.cp-compare + details summary').click();
  await page.setViewportSize({ width: 1360, height: 1340 });
  await page.screenshot({ path: output + '/privacy-result.png', fullPage: true });
  await button('复制脱敏摘要').click();
  const copied = await page.evaluate(() => window.copied);
  assert.match(copied, /IPv4 已变化/);
  assert.doesNotMatch(copied, /7897|8\.8\.8\.8|2606:4700|9\.9\.9\.9|1\.1\.1\.1/);
  assert.equal(probes.length, 0, 'IP protection must not send any Claude service requests');
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: output + '/privacy-mobile.png', fullPage: true });
  await page.setViewportSize({ width: 1360, height: 1080 });
  await button('将本次设为参考').click();
  await expect(page.locator('.cp-privacy')).not.toContainText('IPv4 已变化');
  const beforeWatch = commands.filter(c => c === 'claude-ip-port').length;
  assert.equal(beforeWatch, 3, 'Only one local recheck per browser opt-in');
  const probesBeforeWatch = dnsRequests + echoRequests + probes.length;
  await button('开启端口提醒').click();
  await expect.poll(() => commands.filter(c => c === 'claude-ip-port').length).toBeGreaterThan(beforeWatch);
  await page.locator('.cp-consent input').uncheck();
  delay = true;
  await button('重新检查出口').click();
  await expect(page.locator('.cp-summary')).toContainText('正在通过 Clash');
  port = 9876;
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('alert')).toContainText('变为 9876', { timeout: 500 });
  }).toPass({ timeout: 6000 });
  await expect.poll(() => commands.includes('claude-health-stop')).toBe(true);
  await expect(button('重新检查出口')).toBeEnabled();
  assert.equal(dnsRequests + echoRequests + probes.length, probesBeforeWatch);
  delay = false;
  await button('清空').click();
  await expect(page.locator('.cp-identity')).toHaveCount(0);
  await expect(page.locator('.cp-privacy')).not.toContainText('AS15169');
  port = 7897;
  await button('仅查本机').click();
  await button('开启端口提醒').click();
  owner = 'other';
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('alert')).toContainText('监听进程已无法确认', { timeout: 500 });
  }).toPass({ timeout: 5000 });
  assert.equal(quickCalls(), 5);
  await button('清空').click();
  owner = 'recognized';
  port = null;
  dnsRequests = 0;
  commands.length = 0;
  await button('一键配置').click();
  await expect(configure).toBeVisible();
  await button('服务连通性').click();
  await expect(page).toHaveURL(/#claude-services$/);
  await expect(page.locator('.ch-targets li')).toHaveCount(5);
  await expect(page.locator('.ch-health table')).toHaveCount(0);
  assert.equal(commands.filter(c => c.startsWith('claude')).length, 0);
  await page.screenshot({ path: output + '/start.png' });
  await button('仅读取本机').click();
  await expect(page.locator('.ch-message')).toContainText('未发起外部请求');
  await expect(page.locator('.ch-local')).toContainText('重启工具箱');
  await button('开始联网体检').click();
  await expect(page.locator('.ch-message')).toContainText('未检测到');
  demo = true; port = 7897;
  await button('开始联网体检').click();
  await expect(page.locator('.ch-message')).toContainText('演示模式');
  assert.equal(probes.length + dnsRequests + iteration, 0);
  demo = false;
  await page.locator('.ch-terminal>summary').click();
  await page.getByLabel('终端摘要').fill('https://private.invalid');
  await button('核对').click();
  await expect(page.locator('.ch-terminal')).toContainText('格式不符');
  await page.getByLabel('终端摘要').fill('ROSE1|local|7888|0101');
  await button('核对').click();
  await expect(page.locator('.ch-local')).toContainText('NO_PROXY');
  await page.locator('.ch-terminal>summary').click();
  await button('开始联网体检').click();
  await expect(page.locator('.ch-banner')).toContainText('9 / 10');
  assert.equal(probes.length, 5);
  await expect(page.locator('.ch-conclusion')).toContainText('TLS 握手失败');
  await expect(page.locator('.ch-local')).toContainText('端口不同');
  await page.screenshot({ path: output + '/result.png', fullPage: true });
  await button('复制脱敏报告').click();
  const report = await page.evaluate(() => window.copied);
  assert.match(report, /TLS 失败/);
  assert.doesNotMatch(report, /private|ROSE1|https:|127\.0\.0\.1/);
  await button('重新体检').click();
  await expect(page.locator('.ch-compare')).toContainText('TLS 失败 → HTTP 200');
  assert.equal(probes.length, 10);
  delay = true;
  await button('重新体检').click();
  await expect.poll(() => probes.length).toBe(15);
  await button('停止体检').click();
  await expect.poll(() => commands.includes('claude-health-stop')).toBe(true);
  await expect(page.locator('.ch-message')).toContainText('已停止');
  await expect(page.locator('.ch-compare')).toContainText('TLS 失败 → HTTP 200');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: output + '/mobile.png', fullPage: true });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await button('清空').click();
  await expect(page.locator('.ch-health')).not.toContainText('HTTP 200');
  await page.setViewportSize({ width: 1360, height: 940 });
  await page.getByRole('link', { name: '检查 DNS 与 WebRTC' }).click();
  const frame = page.frameLocator('#network-frame');
  await frame.locator('#dns-mode').selectOption('cross');
  assert.equal(dnsRequests, 0);
  await frame.locator('#dns-run').click();
  await expect(frame.locator('#dns-status')).toHaveAttribute('data-state', 'ready');
  await expect(frame.locator('#dns-rows li')).toHaveCount(3);
  await expect(frame.locator('.dns-cross-slots>div')).toHaveCount(4);
  await expect(frame.locator('#dns-rows')).toContainText('ip-api.com · surfsharkdns.com');
  await frame.locator('.dns-card').screenshot({ path: output + '/crosscheck.png' });
  changed = true;
  await frame.locator('#dns-run').click();
  await expect(frame.locator('#history-rows')).toContainText('新增 8.8.8.8');
  await expect(frame.locator('#browser-history')).toBeVisible();
  fallback = true;
  await frame.locator('#dns-run').click();
  await expect(frame.locator('#dns-status')).toHaveAttribute('data-state', 'unavailable');
  await expect(frame.locator('#dns-source-list')).toContainText('1 个独立来源');
  await expect(frame.locator('#history-rows')).toContainText('数据不完整');
  await expect(frame.locator('#dns-rows li')).toHaveCount(1);
  await frame.locator('#copy').click();
  const dnsReport = await page.frames().find(frame => frame.url().endsWith('/network')).evaluate(() => window.copied);
  assert.match(dnsReport, /多来源快查/);
  assert.doesNotMatch(dnsReport, /300 次/);
  await frame.locator('#dns-run').click();
  await frame.locator('#dns-run').click();
  await expect(frame.locator('#dns-status')).toHaveAttribute('data-state', 'cancelled');
  await frame.locator('#clear').click();
  await expect(frame.locator('#history-rows')).toBeEmpty();
  assert.deepEqual(errors, []);
  console.log('PASS: Claude one-click/duplicate guard/no-op/conflict/restore, explicit process sample, owner change, no passive probes, isolated terminal, cancellation, mobile and DNS.');
} finally { await browser.close(); }
