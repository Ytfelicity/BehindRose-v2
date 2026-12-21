import { Waypoints } from 'lucide-react';
import { listenerLabel, proxyLabel, systemProxyLabel, type Terminal } from './claude-health';
import { connectionNote, proxyStep, type ConnectionReport, type LocalProtection } from './claude-privacy';

type Props = {
  readLocal: () => void;
  local: LocalProtection | null; terminal: Terminal | null; locked: boolean; stale: boolean;
  connections: ConnectionReport | null; checkConnections: () => void;
};

export function ClaudeProxyPanel({ readLocal, local, terminal, locked, stale, connections, checkConnections }: Props) {
  const context = local?.context;
  return <section className="ch-card cp-setup">
    <div className="ch-title"><Waypoints size={17}/><h2>Claude Code 代理</h2>
      <button type="button" onClick={readLocal} disabled={locked}>仅查本机</button>
    </div>
    <p>{stale ? '端口状态已变化，请重新读取本机设置。' : local ? proxyStep(local, terminal)
      : '只读核对 Claude、Clash 和 Windows 的代理设置，不查询公网。'}</p>
    {context && !context.demo && <dl className="cp-route" data-stale={stale}>
      <div><dt>Claude 用户设置</dt><dd>{proxyLabel(context.settings)}</dd></div>
      <div><dt>Clash 监听端口</dt><dd>{context.clashPort ?? '未确认'}</dd></div>
      <div><dt>端口归属 · 按进程名</dt><dd>{listenerLabel(context.listenerState)}</dd></div>
      <div><dt>Windows HTTPS 代理</dt><dd>{systemProxyLabel(context.systemProxy)}</dd></div>
    </dl>}
    <div className="cp-peers">
      <div className="cp-setup-head">
        <p>只统计当前 Windows 会话中同名 claude.exe 的已建立 TCP 连接，可能包含桌面端。不会启动程序或发出探测请求。</p>
        <button type="button" onClick={checkConnections} disabled={locked || context?.demo}>{connections ? '重新核对连接' : '核对 Claude 连接'}</button>
      </div>
      {connections && <div role="status">
        {connections.state === 'observed' && <dl className="cp-route">
          <div><dt>本机代理 {connections.proxyPort || ''}</dt><dd>{connections.proxyPort ? connections.matched : '未确认'}</dd></div>
          <div><dt>{connections.proxyPort ? '其他回环连接' : '回环连接'}</dt><dd>{connections.otherLoopback}</dd></div>
          <div><dt>非回环 IPv4</dt><dd>{connections.nonLoopbackV4}</dd></div>
          <div><dt>非回环 IPv6</dt><dd>{connections.nonLoopbackV6}</dd></div>
        </dl>}
        <p>{new Date(connections.at).toLocaleTimeString('zh-CN', { hour12: false })} · {connections.processes > 0 && connections.processes + ' 个同名进程 · '}{connectionNote(connections)}</p>
        {connections.state === 'observed' && <p>非回环连接可能仍受 TUN 接管。此处仅统计当时的 TCP 对端，无法区分业务、更新等流量，也不覆盖 UDP。</p>}
      </div>}
    </div>
  </section>;
}
