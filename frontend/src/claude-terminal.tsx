import { useRef, useState } from 'react';
import { Copy, TerminalSquare } from 'lucide-react';
import { parseTerminal, proxyAdvice, proxyLabel, terminalCommand, type ProxyInfo, type Terminal } from './claude-health';

export type ClaudePanelProps = { active: boolean; terminal: Terminal | null; setTerminal: (info: Terminal | null) => void };
export function ProxyRow({ label, info, port }: { label: string; info: ProxyInfo | null; port: number | null }) {
  return <div className="ch-proxy"><div><span>{label}</span><strong>{proxyLabel(info)}</strong></div>
    {proxyAdvice(info, port).map(note => <p key={note}>{note}</p>)}</div>;
}

export function TerminalImport({ terminal, set, locked }: { terminal: Terminal | null; set: (info: Terminal | null) => void; locked: boolean }) {
  const [message, setMessage] = useState('');
  const input = useRef<HTMLInputElement>(null);
  async function copy() {
    try { await navigator.clipboard.writeText(terminalCommand); setMessage('命令已复制，请在启动 Claude Code 的 PowerShell 中运行。'); }
    catch { setMessage('请展开命令并手动复制。'); }
  }
  return <details className="ch-terminal"><summary><TerminalSquare size={16}/>核对实际终端<span>{terminal ? '重新导入' : '可选'}</span></summary>
    <p>在启动 Claude Code 的 PowerShell 中运行以下只读命令。它不联网，不启动 Claude，仅输出代理类型、本机端口和几项开关。</p>
    <details><summary>查看 PowerShell 命令</summary><pre>{terminalCommand}</pre></details>
    <button type="button" onClick={copy}><Copy size={14}/>复制只读命令</button>
    <form onSubmit={event => {
      event.preventDefault();
      if (locked || !input.current) return;
      const parsed = parseTerminal(input.current.value);
      input.current.value = '';
      if (!parsed) { setMessage('格式不符。仅粘贴 ROSE1 开头的输出，请勿粘贴配置或密钥。'); return; }
      set(parsed); setMessage('已导入本次终端摘要。修改终端环境后，请重新生成。');
    }}>
      <input aria-label="终端摘要" ref={input} autoComplete="off" spellCheck={false} maxLength={48} disabled={locked} placeholder="粘贴 ROSE1 开头的输出"/>
      <button disabled={locked}>核对</button>
    </form>
    {message && <p role="status">{message}</p>}
    {terminal && <button type="button" disabled={locked} onClick={() => { set(null); setMessage('已移除当前终端摘要。'); }}>移除摘要</button>}
  </details>;
}
