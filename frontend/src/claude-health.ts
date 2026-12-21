export const endpoints = [
  ['claude.ai', 'Claude 网页'], ['claude.com', '登录入口'], ['platform.claude.com', '令牌交换与刷新'],
  ['api.anthropic.com', '模型 API'], ['downloads.claude.ai', '安装与更新'],
] as const;
export type Host = typeof endpoints[number][0];
export type Route = 'clash' | 'default';
export type ProxyInfo = {
  kind: 'local' | 'remote' | 'none' | 'invalid' | 'socks';
  port: number | null; split: boolean; bypassApi: boolean; override: boolean; localPair?: boolean;
};
export type ListenerState = 'recognized' | 'missing' | 'ambiguous' | 'other' | 'restricted' | 'unknown' | 'demo';
export type Context = {
  demo: boolean; settings: ProxyInfo | null; process: ProxyInfo | null; clashPort: number | null; webViewProxyPort: number | null;
  listenerState: ListenerState; systemProxy: { kind: 'off' | 'pac' | 'local' | 'other' | 'unknown'; port: number | null } | null;
};
export function listenerLabel(state: ListenerState) {
  return ({ recognized: 'Mihomo 系列进程', missing: '未找到监听', ambiguous: '多个进程', other: '其他进程', restricted: 'Mihomo · 启动时间未核实', unknown: '无法核实', demo: '演示模式' })[state] ?? '无法核实';
}
export function systemProxyLabel(info: Context['systemProxy']) {
  if (!info) return '未确认';
  return ({ off: '手动代理已关闭', pac: 'PAC · 需核对', local: '本机代理 · ' + info.port, other: '其他代理', unknown: '未确认' })[info.kind];
}
export function listenerWarning(context: Context) {
  if (context.listenerState === 'recognized') return '';
  if (context.listenerState === 'restricted')
    return '检测到端口 ' + context.clashPort + ' 上的 Mihomo，但 Windows 无法核实进程启动时间。请稍后重试。';
  if (context.listenerState === 'other' || context.listenerState === 'ambiguous')
    return '端口 ' + context.clashPort + ' 由其他或多个进程监听。请在 Clash 中核对混合端口，再重新检查。';
  return '无法确认 Mihomo 正在监听此端口。请检查 Clash 内核和端口后重试。';
}
export type Terminal = ProxyInfo & { installed: boolean };
export type Probe = { host: Host; state: keyof typeof probeText; status: number | null; milliseconds: number };
export type NativeRun = { runId: string; state: 'running' | 'done' | 'stopped' | 'failed'; proxyPort: number | null; results: Probe[] };
export type Snapshot = { time: number; context: Context; mode: Route; native: Probe[]; browser: Probe[]; terminal: Terminal | null };
const proxyKinds = { local: '本机代理', remote: '远程代理', none: '未指定代理', invalid: '代理格式异常', socks: 'SOCKS 代理' };
const probeText = { http: '已响应', opaque: '收到响应', timeout: '超时', tls: 'TLS 失败', dns: '解析失败',
  connection: '连接失败', proxy: '代理隧道失败', stopped: '已停止', unknown: '无法确认' };
export function proxyLabel(info: ProxyInfo | null) {
  if (!info) return '无法读取';
  return proxyKinds[info.kind] + (info.port ? ' · ' + info.port : '');
}
export const probeLabel = (probe?: Probe) => !probe ? '待检测' : probe.state === 'http' ? 'HTTP ' + probe.status : probeText[probe.state];
export const responded = (probe?: Probe) => probe?.state === 'http' || probe?.state === 'opaque';
export const routeLabel = (mode: Route, port?: number | null) => mode === 'clash' ? 'Clash' + (port ? ' · ' + port : '') : '工具箱默认网络';
export const browserRoute = (context: Context) => context.webViewProxyPort == null ? '当前浏览器'
  : context.webViewProxyPort === 0 ? 'WebView2 · 系统默认' : 'WebView2 · ' + context.webViewProxyPort;
export function browserWarning(context: Context) {
  const { webViewProxyPort, clashPort } = context;
  if (webViewProxyPort == null || webViewProxyPort === (clashPort ?? 0)) return '';
  if (!webViewProxyPort) return '内置页面启动时未绑定 Clash。若要使用当前端口，请重启工具箱。';
  return '内置页面启动时绑定的端口与当前 Clash 检测结果不一致，请确认 Clash 运行状态并重启工具箱。';
}

// Pasted output is a strict, short, offline summary. Never accept a user's
// settings.json, raw environment dump, URL, or a command to execute.
export function parseTerminal(value: string): Terminal | null {
  const match = /^ROSE1\|(none|local|remote|invalid|socks)\|(\d{1,5})\|([01])([01])([01])([01])$/.exec(value.trim());
  if (!match) return null;
  const port = Number(match[2]);
  if (port > 65535 || (match[1] === 'local') !== (port > 0)) return null;
  return { kind: match[1] as ProxyInfo['kind'], port: port || null, split: match[3] === '1', bypassApi: match[4] === '1',
    override: match[5] === '1', installed: match[6] === '1' };
}

// Run manually in the user's own PowerShell. A child scope prevents changing
// the session. No files or network requests, no Claude process is launched.
export const terminalCommand = [
  '& { $h = "$env:HTTP_PROXY".Trim(); $s = "$env:HTTPS_PROXY".Trim(); $v = if ($s) { $s } else { $h }',
  '$p = 0; $k = "none"; $u = $null',
  'if ($v) { if (![uri]::TryCreate($v,[UriKind]::Absolute,[ref]$u) -or !$u.Host) { $k = "invalid" } elseif ($u.Scheme -like "socks*") { $k = "socks" } elseif ($u.Scheme -notin "http","https" -or $u.Port -lt 1) { $k = "invalid" } elseif ($u.IsLoopback) { $k = "local"; $p = $u.Port } else { $k = "remote" } }',
  '$b = [bool](($env:NO_PROXY -split "[,\\s]+") -match "^(\\*|((\\*?\\.)?api\\.anthropic\\.com|\\*?\\.anthropic\\.com)(:443)?)$")',
  '$c = ($env:ANTHROPIC_BASE_URL -and $env:ANTHROPIC_BASE_URL -notmatch "^https://api\\.anthropic\\.com(:443)?/?$") -or [bool](@($env:CLAUDE_CODE_USE_VERTEX,$env:CLAUDE_CODE_USE_BEDROCK,$env:CLAUDE_CODE_USE_FOUNDRY) -match "^(1|true)$")',
  '$found = [bool](Get-Command claude -CommandType Application,ExternalScript -ErrorAction SilentlyContinue)',
  '"ROSE1|{0}|{1}|{2}{3}{4}{5}" -f $k,$p,[int]($h -and $s -and $h -cne $s),[int]$b,[int]$c,[int]$found }',
].join('; ');

export function proxyAdvice(info: ProxyInfo | null, port: number | null): string[] {
  if (!info) return ['无法读取这项配置，请检查文件格式和访问权限。'];
  const notes: string[] = [];
  if (info.kind === 'invalid') notes.push('代理地址格式异常，检查协议、主机名和端口。');
  if (info.kind === 'socks') notes.push('Claude Code 不支持 SOCKS 代理，请核对 HTTP 或混合端口。');
  if (info.bypassApi) notes.push('NO_PROXY 可能让 API 绕过代理，请核对例外列表。');
  if (info.port && port && info.port !== port) notes.push('代理端口与检测到的 Clash 端口不同。若要使用 Clash，请确认目标端口。');
  if (info.split) notes.push('HTTP_PROXY 与 HTTPS_PROXY 不同，请确认 HTTPS 使用的路径。');
  if (info.override) notes.push('发现自定义服务或云接入。官方域名结果不能代表该服务。');
  return notes;
}

export function priority(snapshot: Snapshot) {
  const { terminal, context, native, browser } = snapshot;
  if (terminal && !terminal.installed) return '终端找不到 claude，请先检查安装和 PATH。';
  if (terminal?.kind === 'socks' || terminal?.kind === 'invalid') return '先核对终端的 HTTP_PROXY 和 HTTPS_PROXY 格式。';
  if (terminal?.override || context.settings?.override || context.process?.override)
    return '检测到其他接入方式，请另行核对网关。以下仅为官方域名结果。';
  if (terminal?.port && context.clashPort && terminal.port !== context.clashPort)
    return '终端代理设为 ' + terminal.port + '，Clash 监听 ' + context.clashPort + '。请核对端口，修改后重新启动 Claude Code。';
  if (terminal?.bypassApi || context.settings?.bypassApi) return 'API 可能绕过代理，请先核对 NO_PROXY 的适用范围。';
  if (browserWarning(context)) return browserWarning(context);
  for (const index of [3, 2, 0, 1, 4]) {
    const [host, label] = endpoints[index];
    const row = native.find(item => item.host === host);
    if (row && !responded(row)) return label + ' · 工具箱' + probeLabel(row) + '，请查看下方排查建议。';
  }
  if (browser.some(row => !responded(row))) return '工具箱收到了响应，内置页面有未确认的请求。请检查浏览器路径。';
  if (native.some(row => (row.status ?? 0) >= 400)) return '部分地址返回 HTTP 错误，请结合实际报错核对。';
  return '两条路径都有响应。若仍无法使用，请在启动 Claude Code 的终端核对代理。';
}

export function advice(snapshot: Snapshot) {
  const notes = new Set<string>();
  for (const [host, label] of endpoints) {
    const native = snapshot.native.find(row => row.host === host);
    const browser = snapshot.browser.find(row => row.host === host);
    const code = native?.status;
    if (native?.state === 'tls') notes.add('TLS 握手失败，检查系统时钟、证书信任链和代理证书。请保留证书校验。');
    if (native?.state === 'dns') notes.add('名称解析失败，请检查当前网络的 DNS 与代理主机解析。');
    if (native?.state === 'proxy' || code === 407) notes.add('代理隧道或认证失败，先确认代理端口和认证要求。');
    if (native?.state === 'timeout' || native?.state === 'connection') notes.add('连接超时或失败，请检查当前路径的代理、分流和防火墙，再复测。');
    if (code === 401 || code === 403) notes.add('未携带认证信息的请求收到 401 / 403。不能据此判断账号或订阅状态。');
    if (code === 429 || (code && code >= 500)) notes.add('出现限流或服务端错误，请稍后复测并对照官方服务状态。');
    if (responded(browser) !== responded(native)) notes.add(label + '的两条路径结果不同，请核对浏览器和工具箱的代理配置。');
  }
  if (snapshot.native.some(row => row.state === 'unknown') || snapshot.browser.some(row => row.state === 'unknown'))
    notes.add('部分请求无法确认，可能与浏览器限制或网络中断有关。请复测，勿据此认定服务不可用。');
  return [...notes];
}

export function changes(current: Snapshot, previous: Snapshot) {
  const lines: string[] = [];
  const comparable = current.mode === previous.mode && (current.mode !== 'clash' || current.context.clashPort === previous.context.clashPort);
  if (!comparable) lines.push('工具箱路径已改变，' + routeLabel(previous.mode, previous.context.clashPort) + ' → ' + routeLabel(current.mode, current.context.clashPort) + '，不作同路径比较。');
  const sameBrowser = current.context.webViewProxyPort === previous.context.webViewProxyPort;
  if (!sameBrowser) lines.push('内置页面代理已改变，不作同路径比较。');
  for (const [host, label] of endpoints) {
    for (const side of ['browser', 'native'] as const) {
      if (side === 'native' ? !comparable : !sameBrowser) continue;
      const before = previous[side].find(row => row.host === host), after = current[side].find(row => row.host === host);
      if (probeLabel(before) !== probeLabel(after))
        lines.push(label + ' · ' + (side === 'browser' ? '内置页面' : '工具箱') + '　' + probeLabel(before) + ' → ' + probeLabel(after));
    }
  }
  for (const [name, before, after] of [
    ['用户设置', previous.context.settings, current.context.settings], ['进程环境', previous.context.process, current.context.process],
    ['终端', previous.terminal, current.terminal],
  ] as const) {
    if (before && after && proxyLabel(before) !== proxyLabel(after)) lines.push(name + '　' + proxyLabel(before) + ' → ' + proxyLabel(after));
    if (!!before !== !!after) lines.push(name + '只在一次体检中有摘要，无法对比。');
    if (before && after && before.bypassApi !== after.bypassApi) lines.push(name + '的 API 代理例外匹配已改变。');
    if (before && after && before.split !== after.split) lines.push(name + '的 HTTP 与 HTTPS 代理一致性已改变。');
    if (before && after && before.override !== after.override) lines.push(name + '的服务接入方式已改变。');
  }
  return lines;
}

export function redactedReport(snapshot: Snapshot) {
  const lines = ['Rose in my wake · Claude 网络体检', new Date(snapshot.time).toLocaleString('zh-CN'),
    '工具箱路径：' + routeLabel(snapshot.mode, snapshot.context.clashPort), '内置页面：' + browserRoute(snapshot.context), '服务 / 内置页面 / 工具箱'];
  for (const [host, label] of endpoints) lines.push([label, ...[snapshot.browser, snapshot.native].map(rows => {
    const row = rows.find(r => r.host === host);
    return probeLabel(row) + (row ? ' (' + row.milliseconds + ' ms)' : '');
  })].join(' / '));
  for (const [name, info] of [['用户设置', snapshot.context.settings], ['进程环境', snapshot.context.process], ['终端', snapshot.terminal]] as const) {
    lines.push(name + '：' + (name === '终端' && !info ? '未导入' : proxyLabel(info)));
    if (info) lines.push(...proxyAdvice(info, snapshot.context.clashPort));
  }
  return [...lines, priority(snapshot), ...advice(snapshot), '仅验证匿名 HEAD 请求。未验证账户、模型调用或 Claude 进程实际路由。'].join('\n');
}
