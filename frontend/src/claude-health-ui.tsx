import { useEffect, useRef, useState } from 'react';
import { Activity, Zap, Check, CircleAlert, CircleDashed, Copy, Globe2, LockKeyhole, Monitor, Play, RefreshCw, Square, ShieldCheck, Trash2 } from 'lucide-react';
import { ClaudeQuickSetup } from './claude-quick';
import { ClaudePrivacy } from './claude-privacy-ui';
import { ProxyRow, TerminalImport, type ClaudePanelProps } from './claude-terminal';
import { useWorkbenchConfigurationBusy, workbenchConfigurationBusy } from './claude-setup';
import { healthSession, measure, readContext } from './claude-health-api';
import { advice, browserRoute, browserWarning, changes, endpoints, listenerLabel, priority, probeLabel, redactedReport, responded, routeLabel,
  type Context, type Probe, type Route, type Snapshot, type Terminal } from './claude-health';

const timeLabel = (time: number) => new Date(time).toLocaleTimeString('zh-CN', { hour12: false });
const empty = { browser: [] as Probe[], native: [] as Probe[] };

function Reading({ row, pending }: { row?: Probe; pending: boolean }) {
  const ok = responded(row), warning = row && (!ok || (row.status ?? 0) >= 400);
  const Icon = warning ? CircleAlert : ok ? Check : CircleDashed;
  return <span className="ch-reading" data-tone={warning ? 'warn' : ok ? 'ok' : 'idle'}>
    <Icon size={14} aria-hidden/>{!row && pending ? '检测中' : probeLabel(row)}
    {row && <small>{row.milliseconds} ms</small>}
  </span>;
}

function Health({ active, terminal, setTerminal }: ClaudePanelProps) {
  const [context, setContext] = useState<Context | null>(null);
  const [mode, setMode] = useState<Route>('clash');
  const [runs, setRuns] = useState<Snapshot[]>([]);
  const [draft, setDraft] = useState(empty);
  const [operation, setOperation] = useState<'offline' | 'online' | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [message, setMessage] = useState('');
  const controller = useRef<AbortController | null>(null);
  const externalBusy = useWorkbenchConfigurationBusy();
  const busy = operation !== null, locked = busy || externalBusy;
  useEffect(() => {
    if (!active || externalBusy) controller.current?.abort();
    if (externalBusy) { setRuns([]); setContext(null); setDraft(empty); setMessage(''); setResetKey(key => key + 1); }
    const stop = () => controller.current?.abort();
    window.addEventListener('pagehide', stop);
    return () => { window.removeEventListener('pagehide', stop); stop(); };
  }, [active, externalBusy]);

  async function run(online: boolean) {
    if (!active || controller.current || workbenchConfigurationBusy()) return;
    const check = controller.current = new AbortController();
    setOperation(online ? 'online' : 'offline'); setMessage(''); setDraft(empty);
    try {
      const api = await healthSession();
      check.signal.throwIfAborted();
      const local = await readContext(api);
      check.signal.throwIfAborted();
      setContext(local);
      if (!online) { setMessage('本机信息已更新，未发起外部请求。'); return; }
      const results = await measure(api, mode, local, check.signal, (native, browser) => {
        if (!check.signal.aborted) setDraft({ native, browser });
      });
      check.signal.throwIfAborted();
      const snapshot = { ...results, context: local, mode, terminal, time: Date.now() };
      setRuns(previous => [snapshot, ...previous.slice(0, 1)]);
    } catch (error) {
      setMessage(check.signal.aborted ? '已停止，本次未加入对比。' :
        error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : '体检未完成，请检查本机服务后重试。');
    } finally { controller.current = null; setOperation(null); }
  }

  const [latest, previous] = runs;
  const testing = operation === 'online';
  const rows = testing ? draft : latest ?? empty;
  const notes = latest ? advice(latest) : [];
  const diff = latest && previous ? changes(latest, previous) : [];
  const count = [...rows.browser, ...rows.native].filter(responded).length;
  async function copyReport() {
    try { await navigator.clipboard.writeText(redactedReport(latest)); setMessage('已复制上次完整体检的脱敏报告，包含本机端口和响应耗时。'); }
    catch { setMessage('剪贴板不可用，请允许复制后重试。'); }
  }

  if (!active) return null;
  return <div className="ch-health" data-sampled={!!latest || testing}>
    <header className="ch-heading">
      <div><h1>Claude 服务连通性</h1><p>分别检查网页登录、令牌刷新、模型接口和客户端更新。</p></div>
      <div className="ch-actions">
        {latest && <button type="button" disabled={busy} onClick={copyReport}><Copy size={14}/>复制脱敏报告</button>}
        {(context || terminal || latest) && <button type="button" disabled={busy} onClick={() => {
          setRuns([]); setTerminal(null); setContext(null); setDraft(empty); setResetKey(key => key + 1); setMessage('已清除本页记录。');
        }}><Trash2 size={14}/>清空</button>}
      </div>
    </header>
    <div className="ch-banner">
      <div>
        <div className="ch-title"><Activity size={18}/><h2 aria-live="polite">{testing ? '正在检查 · ' + (rows.browser.length + rows.native.length) + ' / 10'
          : latest ? count + ' / 10 次请求收到响应' : '对照两条访问路径'}</h2></div>
        <p>{latest && !testing ? priority(latest)
          : testing ? '可随时停止，离开此页会中止本轮体检。' : '内置页面使用浏览器网络，工具箱可选 Clash 或默认网络。'}</p>
      </div>
      <div className="ch-actions">
        <select aria-label="工具箱检测路径" disabled={locked} value={mode} onChange={e => setMode(e.target.value as Route)}>
          <option value="clash">Clash 端口</option><option value="default">工具箱默认网络</option>
        </select>
        {testing ? <button className="ch-primary" type="button" onClick={() => controller.current?.abort()}><Square size={14}/>停止体检</button>
          : <button className="ch-primary" type="button" disabled={locked} onClick={() => void run(true)}>
            {latest ? <RefreshCw size={14}/> : <Play size={14}/>} {latest ? '重新体检' : '开始联网体检'}</button>}
      </div>
    </div>
    <div className="ch-privacy"><LockKeyhole size={13}/><span>联网体检会读取本机配置，对下方 5 个域名发送匿名 HEAD 请求。{mode === 'clash' ? '工具箱找不到 Clash 端口时停止，不回退直连。' : '默认网络可能直连。'}不登录、不调用模型、不改配置。</span></div>
    {(externalBusy || message) && <div className="ch-message" role="status">{externalBusy ? '配置操作进行中，请稍后再体检。' : message}</div>}
    <div className="ch-grid">
      <div>
        <section className="ch-card"><div className="ch-title"><Globe2 size={16}/><h2>服务响应</h2>
          <span>{testing ? '检测中' : latest ? timeLabel(latest.time) + ' · ' + routeLabel(latest.mode, latest.context.clashPort) : '等待开始'}</span></div>
          {!latest && !testing ? <ul className="ch-targets">
            {endpoints.map(([host, label]) => <li key={host}><span>{label}</span><code>{host}</code></li>)}
          </ul> : <table aria-label="Claude 服务响应"><thead><tr><th>服务与域名</th><th>内置页面</th><th>工具箱</th></tr></thead>
            <tbody>{endpoints.map(([host, label]) => <tr key={host}><th scope="row">{label}<small>{host}</small></th>
              <td><Reading row={rows.browser.find(row => row.host === host)} pending={testing}/></td>
              <td><Reading row={rows.native.find(row => row.host === host)} pending={testing}/></td></tr>)}</tbody></table>}
          <p>内置页面跟随跳转，无法读取跨域状态码。工具箱显示首次响应，4xx 和 5xx 也计入响应次数。根路径响应不能证明登录、订阅或模型调用可用。</p>
        </section>
        {latest && !testing && <section className="ch-card ch-conclusion"><h2>如何排查</h2>
          {notes.length ? <ul>{notes.map(note => <li key={note}>{note}</li>)}</ul>
            : <p>两条路径均有响应。若 Claude Code 仍报错，请核对终端摘要，并在 Claude Code 中运行 /doctor。</p>}
          {rows.native.some(row => row.status != null && row.status >= 400) && <p>部分服务不接受根路径或 HEAD。请结合实际报错核对，不要仅根据状态码更改配置。</p>}
        </section>}
      </div>
      <div>
        <section className="ch-card ch-local"><div className="ch-title"><Monitor size={16}/><h2>本机代理</h2>
          <button type="button" disabled={locked} onClick={() => void run(false)}>{operation === 'offline' ? '读取中' : '仅读取本机'}</button></div>
          <p>只读检查，不联网。工具箱进程与启动 Claude Code 的终端可能使用不同配置。</p>
          {context?.demo && <p className="ch-warning">演示配置 · 不连接外网</p>}
          {context && <>
            <div className="ch-proxy"><div><span>Clash 监听端口</span><strong>{context.clashPort ?? '未确定'}</strong></div></div>
            {!context.demo && <div className="ch-proxy"><div><span>端口归属 · 按进程名</span><strong>{listenerLabel(context.listenerState)}</strong></div></div>}
            {!context.demo && <div className="ch-proxy"><div><span>内置页面</span><strong>{browserRoute(context)}</strong></div>
              {browserWarning(context) && <p>{browserWarning(context)}</p>}</div>}
            <ProxyRow label="用户 settings.json" info={context.settings} port={context.clashPort}/>
            {!context.demo && <ProxyRow label="工具箱进程" info={context.process} port={context.clashPort}/>}
          </>}
          {terminal && <><ProxyRow label="PowerShell 摘要" info={terminal} port={context?.clashPort ?? null}/>
            <p>{terminal.installed ? '终端可找到 claude 命令。' : '终端未找到 claude 程序，请核对安装和 PATH。'} 摘要仅反映生成时的环境。</p></>}
          <TerminalImport key={resetKey} terminal={terminal} set={setTerminal} locked={locked}/>
        </section>
        {latest && <section className="ch-card ch-compare"><div className="ch-title"><RefreshCw size={16}/><h2>复测变化</h2></div>
          {previous ? <><p>{timeLabel(previous.time)} → {timeLabel(latest.time)}</p>
            {diff.length ? <ul>{diff.map(line => <li key={line}>{line}</li>)}</ul> : <p>两次响应状态和已核对的端口相同。</p>}</>
            : <p>{latest ? '调整网络后点击“重新体检”，这里会列出变化。' : '完成两次体检后，对比各服务的响应状态和本机端口。'}</p>}
          <p>只在本页内存中保留最近两次完整体检，刷新即清除。</p>
        </section>}
        <div className="ch-links"><a href="#browser-network">检查 DNS 与 WebRTC</a><a href="https://status.claude.com/" target="_blank" rel="noopener noreferrer">官方服务状态 ↗</a><a href="https://code.claude.com/docs/en/network-config" target="_blank" rel="noopener noreferrer">网络文档 ↗</a></div>
      </div>
    </div>
  </div>;
}

export type ClaudeTab = 'setup' | 'privacy' | 'services' | 'recovery';
export function claudeTab(hash: string): ClaudeTab {
  if (hash === '#claude-privacy') return 'privacy';
  if (hash === '#claude-services') return 'services';
  if (hash === '#claude-recovery') return 'recovery';
  return 'setup';
}

export function ClaudeNavigation({ tab }: { tab: ClaudeTab }) {
  const busy = useWorkbenchConfigurationBusy();
  return <nav className="ch-tabs" aria-label="Claude Code 工具">
    <button type="button" disabled={busy} aria-pressed={tab === 'setup' || tab === 'recovery'} onClick={() => { location.hash = 'claude'; }}><Zap size={16}/>一键配置</button>
    <button type="button" disabled={busy} aria-pressed={tab === 'privacy'} onClick={() => { location.hash = 'claude-privacy'; }}><ShieldCheck size={16}/>IP 防护</button>
    <button type="button" disabled={busy} aria-pressed={tab === 'services'} onClick={() => { location.hash = 'claude-services'; }}><Activity size={16}/>服务连通性</button>
  </nav>;
}

export function ClaudeWorkspace({ active, tab }: { active: boolean; tab: ClaudeTab }) {
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const busy = useWorkbenchConfigurationBusy();
  useEffect(() => { if (busy) setTerminal(null); }, [busy]);
  return <>
    <ClaudeQuickSetup active={active && (tab === 'setup' || tab === 'recovery')} recovery={tab === 'recovery'}/>
    <ClaudePrivacy active={active && tab === 'privacy'} terminal={terminal} setTerminal={setTerminal}/>
    <Health active={active && tab === 'services'} terminal={terminal} setTerminal={setTerminal}/>
  </>;
}
