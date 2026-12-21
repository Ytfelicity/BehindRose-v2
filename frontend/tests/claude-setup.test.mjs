import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

// No browser, listener or HTTP client is started. Every fetch goes to this
// fixture; a non-local URL or unexpected command fails the test immediately.
const output = await build({
  entryPoints: [fileURLToPath(new URL('../src/claude-setup.tsx', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
  jsx: 'automatic', logLevel: 'silent',
});
let state = 'success';
const requests = [];
const allowed = new Set(['claude-proxy-configure', 'claude-backups', 'claude-restore-plan', 'claude-restore', 'claude-timezone-backups', 'claude-timezone-restore-plan', 'claude-timezone-restore']);
const fetchFixture = async (url, options = {}) => {
  assert.ok(['/api/session', '/api/local'].includes(url), 'Only the local application bridge is allowed');
  requests.push({ url, options });
  if (url === '/api/session') return {
    ok: state !== 'session-http-error',
    json: async () => ({ ready: state !== 'not-ready', token: 'fixture-session', desktop: state === 'desktop', error: state === 'not-ready' ? '服务未就绪' : undefined }),
  };
  const body = JSON.parse(options.body);
  assert.ok(allowed.has(body.command), 'No diagnostic or network-test commands are allowed');
  assert.equal(options.headers['X-BehindRose-Token'], 'fixture-session');
  return {
    ok: state !== 'conflict',
    json: async () => state === 'conflict' ? { error: '配置已被其他程序修改，请重新预览' } : { data: { echoed: body } },
  };
};
const module = { exports: {} };
vm.runInNewContext(output.outputFiles[0].text, { module, exports: module.exports, require: createRequire(import.meta.url), fetch: fetchFixture, AbortSignal, console }, { filename: 'claude-setup-fixture.cjs' });
const { validateClaudePort, claudeSetupApi, ClaudeRecovery, claudeBackupModeLabel, claudeBackupStateLabel, claudeDateLabel } = module.exports;

for (const [text, expected] of [['1', 1], ['7897', 7897], ['65535', 65535], [' 7897 ', 7897], ['0', null], ['65536', null], ['-1', null], ['7.5', null], ['1e3', null], ['', null], ['http://127.0.0.1:7897', null], ['7897abc', null]]) {
  assert.equal(validateClaudePort(text), expected, `Port validation: ${text}`);
}
assert.equal(claudeBackupModeLabel('restore'), '恢复前备份');
assert.equal(claudeBackupModeLabel('unknown'), '无法识别');
assert.equal(claudeBackupStateLabel('rollback-failed'), '自动回退未完成，需恢复');
assert.equal(claudeBackupStateLabel('prepared'), '备份已创建，等待确认恢复');
assert.equal(claudeBackupStateLabel('unreadable'), '记录无法读取');
assert.equal(claudeBackupStateLabel('applying'), '执行状态待核对');
assert.equal(claudeBackupStateLabel('completion-unknown'), '完成状态不明确（需人工核对）');
assert.equal(claudeDateLabel(null), '时间无法读取');
assert.equal(claudeDateLabel('bad-date'), '时间无法读取');
assert.equal(renderToStaticMarkup(React.createElement(ClaudeRecovery, { active: false })), '');
const recoveryMarkup = renderToStaticMarkup(React.createElement(ClaudeRecovery, { active: true }));
assert.match(recoveryMarkup, /恢复会还原对应的 settings.json/);
assert.doesNotMatch(recoveryMarkup, /预览一键配置|value="preserve"|选择 HTTP \/ Mixed 端口|配置手册|旧版时区备份/);
assert.equal(requests.length, 0, 'Rendering recovery does not perform a mutation');

await claudeSetupApi('claude-proxy-configure');
assert.deepEqual(JSON.parse(requests.at(-1).options.body), { command: 'claude-proxy-configure' });
assert.equal(requests.length, 2, 'A click uses the local session and local API once each');
assert.equal(requests[1].options.method, 'POST');
assert.ok(requests[1].options.signal instanceof AbortSignal);
const backupId = 'a'.repeat(32), planId = 'b'.repeat(32);
await claudeSetupApi('claude-restore-plan', { backupId });
assert.deepEqual(JSON.parse(requests.at(-1).options.body), { command: 'claude-restore-plan', backupId });
await claudeSetupApi('claude-restore', { planId });
assert.deepEqual(JSON.parse(requests.at(-1).options.body), { command: 'claude-restore', planId });
await assert.rejects(() => claudeSetupApi('claude-timezone-backups'), /桌面端/);
state = 'desktop';
await claudeSetupApi('claude-timezone-restore-plan', { backupId });
assert.deepEqual(JSON.parse(requests.at(-1).options.body), { command: 'claude-timezone-restore-plan', backupId });
assert.ok(!requests.some(request => request.url.includes('claude.ai')), 'No Claude service is contacted');

const beforeUnsupported = requests.length;
for (const command of ['claude-apply','claude-plan','claude-timezone-apply','claude-proxy-plan','claude-proxy-apply'])
  await assert.rejects(() => claudeSetupApi(command), /不支持此配置操作/);
for (const fields of [{}, { backupId }, { planId: 'bad' }, { planId, command: 'claude-apply' }])
  await assert.rejects(() => claudeSetupApi('claude-restore', fields), /不支持此配置操作/);
await assert.rejects(() => claudeSetupApi('claude-proxy-configure', { proxyPort: 7897 }), /不支持此配置操作/);
await assert.rejects(() => claudeSetupApi('quality-start'), /不支持此配置操作/);
assert.equal(requests.length, beforeUnsupported, 'Unsupported commands fail before making a request');
state = 'not-ready';
const beforeNotReady = requests.length;
await assert.rejects(() => claudeSetupApi('claude-backups'), /服务未就绪/);
assert.equal(requests.length, beforeNotReady + 1, 'Not-ready sessions never submit a local command');
state = 'session-http-error';
await assert.rejects(() => claudeSetupApi('claude-backups'), /无法读取本机服务状态/);
state = 'conflict';
const beforeConflict = requests.length;
await assert.rejects(() => claudeSetupApi('claude-restore', { planId }), /配置已被其他程序修改/);
assert.equal(requests.length, beforeConflict + 2, 'A failed mutation is not automatically retried');
console.log('PASS: Claude port boundaries, inactive/default UI, exact local bridge commands, session errors, conflict reporting and no mutation retries. All requests mocked; no network tests or real settings access.');
