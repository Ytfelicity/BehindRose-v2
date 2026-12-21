import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';

async function load(file) {
  const result = await build({ entryPoints: ['src/' + file + '.ts'], bundle: true, platform: 'node', format: 'esm', write: false });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { terminalCommand, parseTerminal, endpoints, advice, changes, redactedReport, proxyAdvice, browserWarning, listenerLabel, listenerWarning } = await load('claude-health');
const { summarizeCrosscheck } = await load('dns-crosscheck');
const { createBrowserHistory } = await load('browser-history');
const { asReference, compareReference, compareAddress, compareRtc, displayIp, exitWarnings, localWarnings, proxyStep, proxyBlocker, connectionNote } = await load('claude-privacy');
const sameIssue = { kind: 'local', port: 7898, split: false, bypassApi: true, override: false };
const observed = { running: true, tun: '运行中', policies: [], dns: '已配置', capture: '已配置',
  context: { settings: sameIssue, process: sameIssue, clashPort: 7897, listenerState: 'recognized', systemProxy: { kind: 'local', port: 7900 } } };
const issues = localWarnings(observed, { ...sameIssue, installed: true });
assert.equal(issues.filter(line => line.includes('NO_PROXY')).length, 1);
assert.match(issues.join(), /终端、用户设置、工具箱进程/);
assert.match(issues.join(), /Windows 的 HTTPS 代理/);
assert.match(proxyStep(observed, null), /NO_PROXY/);
assert.equal(proxyBlocker(observed), '');
assert.match(listenerLabel('restricted'), /启动时间未核实/);
assert.match(listenerWarning({ ...observed.context, listenerState: 'restricted' }), /7897.*启动时间/);
for (const listenerState of ['other', 'ambiguous', 'missing', 'unknown', 'restricted', undefined])
  assert.ok(proxyBlocker({ ...observed, context: { ...observed.context, listenerState } }));
assert.ok(proxyBlocker({ ...observed, context: { ...observed.context, settings: null } }));
const emptyPeers = { state: 'observed', matched: 0, otherLoopback: 0, nonLoopbackV4: 0, nonLoopbackV6: 0 };
assert.match(connectionNote(emptyPeers), /没有观察到已建立/);
assert.match(connectionNote({ state: 'observed', matched: 1 }), /统计不完整/);
assert.match(connectionNote({ ...emptyPeers, nonLoopbackV4: 1, proxyPort: 7897 }), /没有观察到连接本机代理/);
assert.match(connectionNote({ ...emptyPeers, otherLoopback: 1, proxyPort: null }), /未能确认 Clash/);
assert.match(connectionNote({ state: 'unknown' }), /路径未知/);
const firstExit = { time: 1, port: 7897, exit: { ipv4: '1.1.1.1', ipv6: '2606:4700:4700::1111', quality: null }, browser: null };
assert.equal(compareAddress(firstExit.exit, '2606:4700:4700:0:0:0:0:1111'), 'same');
assert.equal(compareAddress({ ipv4: '1.1.1.1', ipv6: null }, firstExit.exit.ipv6), 'unknown');
assert.equal(compareAddress(firstExit.exit, '8.8.8.8'), 'different');
assert.equal(compareAddress(firstExit.exit, '999.0.1.2'), 'unknown');
assert.equal(compareRtc({ ...firstExit.exit, rtc: [{ address: null }] }), 'unknown');
assert.equal(compareRtc({ ...firstExit.exit, rtc: [{ address: '1.1.1.1' }, { address: null }] }), 'unknown');
assert.equal(compareRtc({ ...firstExit.exit, rtc: [{ address: '8.8.8.8' }, { address: null }] }), 'different');
assert.equal(displayIp(firstExit.exit.ipv6, false), '2606:4700:••••');
assert.equal(displayIp(firstExit.exit.ipv4, false), '1.1.•••.•••');
const reference = asReference(firstExit);
const secondExit = { ...firstExit, exit: { ipv4: '8.8.8.8', ipv6: null, quality: { ip: '1.1.1.1' } } };
assert.deepEqual(compareReference(reference, secondExit), ['IPv4 已变化', 'IPv6 缺少同协议结果，无法对比']);
assert.match(exitWarnings(secondExit, reference).join(), /同协议出口不同/);
assert.match(exitWarnings(firstExit, null).join(), /未取得 IPPure/);
assert.match(localWarnings({ context: { clashPort: 7897 }, running: true, capture: '已配置', tun: '待核对', dns: '已配置', policies: [] }, null).join(), /TUN 网卡/);
const history = createBrowserHistory();
const batch = { selected: { ip: true, rtc: false, dns: true }, ip4: { status: 'ready', address: '192.0.2.1' },
  ip6: { status: 'unavailable' }, dns: { status: 'ready', sources: [{ sourceId: 'provider' }], rows: [{ address: '1.1.1.1' }] } };
assert.deepEqual(history.record('a', batch).map(x => x.state), ['first', 'unknown', 'first']);
assert.deepEqual(history.record('b', { ...batch, ip4: { status: 'unavailable' } }).map(x => x.state), ['unknown', 'unknown', 'same']);
const changed = history.record('c', { ...batch, ip4: { status: 'ready', address: '192.0.2.2' }, dns: { ...batch.dns, cross: true } });
assert.equal(changed[0].previous, 'a');
assert.match(changed[0].detail, /192\.0\.2\.2.*192\.0\.2\.1/);
assert.equal(changed[2].state, 'different');
history.clear();
assert.equal(history.record('d', batch)[0].state, 'first');
const quick = { ...batch, dns: { ...batch.dns, mode: 'quick' } };
assert.equal(history.record('e', quick)[2].state, 'different', 'Short and continuous IPLeak sessions use distinct baselines');
assert.equal(history.record('f', quick)[2].state, 'same');
assert.equal(history.record('g', { ...batch, dns: { ...batch.dns, mode: 'continuous' } })[2].state, 'different');
const sample = parseTerminal('  ROSE1|local|7897|1110  ');
assert.deepEqual(sample, { kind: 'local', port: 7897, split: true, bypassApi: true, override: true, installed: false });
const proxyFixture = new URL('http://127.0.0.1:7897/');
proxyFixture.username = 'fixture';
proxyFixture.password = crypto.randomUUID();
for (const invalid of ['ROSE1|remote|7897|1110', 'ROSE1|local|0|1110', 'ROSE1|local|65536|0000', 'ROSE1|other|0|0001', 'ROSE1|local|7897|0010\nsecret', proxyFixture.href]) assert.equal(parseTerminal(invalid), null);
assert.equal(proxyAdvice(sample, 7898).length, 4);

if (process.platform === 'win32') {
  // Start in a minimal, synthetic environment. No user profile or caller
  // environment values and no Claude installation are used by the fixture.
  for (const [vars, expected] of [
    [{}, 'ROSE1|none|0|0000'],
    [{ HTTPS_PROXY: proxyFixture.href, HTTP_PROXY: 'http://127.0.0.1:7777', NO_PROXY: '.anthropic.com,localhost', ANTHROPIC_BASE_URL: 'https://private.invalid' }, 'ROSE1|local|7897|1110'],
    [{ HTTP_PROXY: 'socks5://localhost:1234', NO_PROXY: 'localhost api.anthropic.com:443' }, 'ROSE1|socks|0|0100'],
    [{ HTTPS_PROXY: 'https://private.invalid', NO_PROXY: 'api.anthropic.com.invalid', ANTHROPIC_BASE_URL: 'https://api.anthropic.com/' }, 'ROSE1|remote|0|0000'],
    [{ HTTPS_PROXY: 'missing-scheme', NO_PROXY: '*', CLAUDE_CODE_USE_VERTEX: '1' }, 'ROSE1|invalid|0|0110'],
  ]) {
    const env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, Path: process.env.SystemRoot, ...vars };
    const shell = process.env.SystemRoot + '\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
    const result = spawnSync(shell, ['-NoProfile', '-NonInteractive', '-Command', terminalCommand], { windowsHide: true, encoding: 'utf8', env, timeout: 8000 });
    assert.equal(result.status, 0, result.stderr || String(result.error));
    assert.equal(result.stdout.trim(), expected);
    assert.ok(parseTerminal(result.stdout));
  }
}

const native = endpoints.map(([host]) => ({ host, state: 'http', status: 401, milliseconds: 16 }));
const browser = native.map(row => ({ ...row, state: 'opaque', status: null }));
const context = { clashPort: 7897, settings: sample, process: null, privateField: 'secret-value' };
assert.equal(browserWarning({ ...context, webViewProxyPort: null }), '');
assert.equal(browserWarning({ ...context, webViewProxyPort: 7897 }), '');
assert.match(browserWarning({ ...context, webViewProxyPort: 0 }), /未绑定/);
assert.match(browserWarning({ ...context, webViewProxyPort: 7899 }), /不一致/);
const run = { time: Date.now(), mode: 'clash', context, terminal: sample, native, browser };
assert.equal(advice(run).length, 1);
assert.match(advice(run)[0], /不能据此判断/);
assert.doesNotMatch(redactedReport(run), /secret-value/);
const different = { ...run, native: native.map(row => ({ ...row, state: 'tls', status: null })) };
assert.equal(changes(run, different).length, 5);
assert.deepEqual(changes(run, run), []);
assert.match(changes(run, { ...different, mode: 'default' })[0], /路径已改变/);
assert.equal(changes(run, { ...different, context: { ...context, clashPort: 7898 } }).length, 1);
const results = [
  { sourceId: 'a', sourceName: 'A', status: 'ready', address: '2001:db8::1' },
  { sourceId: 'b', sourceName: 'B', status: 'ready', address: '2001:0db8:0:0:0:0:0:1' },
  { sourceId: 'a', sourceName: 'A', status: 'ready', address: '2001:db8::1' },
  { sourceId: 'c', sourceName: 'C', status: 'cancelled' },
];
assert.deepEqual(summarizeCrosscheck(results), { distinct: 2, complete: false, rows: [{ address: '2001:db8::1', sources: ['A', 'B'] }] });
console.log('PASS: terminal output format, privacy, failure explanations, snapshot scope and DNS fallback deduplication.');
