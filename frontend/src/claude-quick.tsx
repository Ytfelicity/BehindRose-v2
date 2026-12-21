import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, CircleAlert, FolderClock, LoaderCircle, LockKeyhole, Network, RotateCw, ShieldCheck, Terminal, Zap } from 'lucide-react';
import { ClaudeRecovery, claudeSetupApi, validateClaudePort, useWorkbenchConfigurationBusy, workbenchConfigurationBusy } from './claude-setup';

type Outcome = {
  state: 'applied' | 'unchanged' | 'blocked' | 'unverified' | 'rolled-back' | 'rollback-failed';
  message: string; proxyPort: number | null; backedUp: boolean; bypassApi: boolean; customRoute: boolean;
};
type Reply = { demo: boolean; result: Outcome };

function verified(result: Outcome) {
  return (result.state === 'applied' && result.backedUp || result.state === 'unchanged')
    && result.proxyPort !== null && validateClaudePort(String(result.proxyPort)) === result.proxyPort;
}

export function ClaudeQuickSetup({ active, recovery }: { active: boolean; recovery: boolean }) {
  const [reply, setReply] = useState<Reply | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const busy = useWorkbenchConfigurationBusy();

  useEffect(() => {
    // A restore or a change elsewhere invalidates the previous port and result.
    if (busy && !pending.current) { setReply(null); setError(''); }
  }, [busy]);

  async function configure() {
    if (!active || pending.current || workbenchConfigurationBusy()) return;
    pending.current = true;
    setReply(null); setError(''); setSaving(true);
    window.dispatchEvent(new CustomEvent('claude-config-busy', { detail: true }));
    try {
      const response = await claudeSetupApi<Reply>('claude-proxy-configure');
      if (!response?.result?.message || typeof response.demo !== 'boolean'
        || (['applied', 'unchanged'].includes(response.result.state) && !verified(response.result)))
        throw Error('未收到完整的配置结果，请先检查本机设置和恢复记录。');
      setReply(response);
    } catch (cause) {
      setError(cause instanceof Error && /[\u4e00-\u9fff]/.test(cause.message) ? cause.message
        : '本机服务没有返回结果。请先检查本机设置和恢复记录。');
    } finally {
      window.dispatchEvent(new CustomEvent('claude-config-busy', { detail: false }));
      pending.current = false; setSaving(false);
    }
  }

  if (!active) return null;
  const result = reply?.result;
  const done = !!result && verified(result);
  const warning = !!error || !!result && !done;
  const locked = saving || busy;
  const title = saving ? '正在配置 Claude Code' : warning ? result?.state === 'unverified' ? '需要复核代理' : '配置未完成'
    : done ? result.state === 'unchanged' ? '代理设置已一致' : '代理配置完成' : '让 Claude Code 使用 Clash';
  const detail = saving ? '正在识别端口并核对代理设置，请稍候。'
    : error || result?.message || '自动识别 Clash 端口，备份并更新 Claude Code 的代理设置。';
  const StatusIcon = saving ? LoaderCircle : done ? Check : warning ? CircleAlert : ShieldCheck;
  const Action = saving ? LoaderCircle : warning || done ? RotateCw : Zap;

  return <div className="cq-home">
    <header className="cq-top">
      <h1>{recovery ? 'Claude Code 恢复记录' : '本机代理配置'}</h1>
      <button type="button" className="cq-history" disabled={locked} aria-expanded={recovery}
        onClick={() => { location.hash = recovery ? 'claude' : 'claude-recovery'; }}>
        <FolderClock size={15}/>{recovery ? '收起恢复记录' : '恢复记录'}
      </button>
    </header>
    {recovery ? <ClaudeRecovery active/> :
      <section className="cq-hero" data-state={saving ? 'saving' : done ? 'done' : warning ? 'warning' : 'idle'}
        aria-labelledby="cq-title" aria-busy={saving}>
        <div className="cq-route" aria-hidden="true">
          <span className="cq-end"><Terminal size={24} strokeWidth={1.8}/></span>
          <i/><span className="cq-center"><StatusIcon size={32} strokeWidth={1.7}/></span><i/>
          <span className="cq-end"><Network size={22} strokeWidth={1.8}/></span>
        </div>
        <div className="cq-result" role={warning ? 'alert' : 'status'} aria-atomic="true">
          <h2 id="cq-title">{reply?.demo && <span>演示 · </span>}{title}</h2>
          {done && <code>127.0.0.1:{result.proxyPort}</code>}
          <p>{reply?.demo ? '仅操作了演示数据，本机配置未更改。' : detail}</p>
          {result?.bypassApi && <p className="cq-caution">已保留 NO_PROXY，API 请求仍可能绕过代理。</p>}
          {result?.customRoute && !reply?.demo && <p>已保留自定义接入方式。</p>}
        </div>
        <div className="cq-actions">
          {done && !locked && <a className="cq-verify" href="#claude-privacy">核对 IP 出口<ArrowRight size={16}/></a>}
          <button type="button" className="cq-action" disabled={locked} onClick={() => void configure()}>
            <Action size={17} aria-hidden/>{saving ? '正在配置…' : busy ? '其他配置进行中' : warning ? '重试配置' : done ? '重新配置' : '一键配置 Claude Code'}
          </button>
        </div>
        <div className="cq-scope"><LockKeyhole size={14} aria-hidden/><span>
          只更新 <b>HTTP_PROXY</b> 和 <b>HTTPS_PROXY</b>，保留密钥、模型和系统设置。
        </span></div>
      </section>}
  </div>;
}
