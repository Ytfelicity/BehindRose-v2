import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Clock3, FolderClock, Info, RotateCcw } from 'lucide-react';

export type ClaudeMode = 'preserve' | 'official';
export type ClaudeInspection = {
  settingsFound: boolean; canConfigure: boolean; route: string;
  configuredProxyPort: number | null; suggestedProxyPorts: number[];
  conflictingEnvironmentVariables: string[]; customModelVariables: string[]; warnings: string[];
};
export type ClaudePlan = {
  id: string; expires: string; action: 'apply' | 'restore'; mode: ClaudeBackup['mode']; proxyPort: number;
  hasChanges: boolean; changes: { title: string; beforeText: string; afterText: string }[]; warnings: string[];
};
export type ClaudeBackup = { id: string; createdAt: string | null; mode: ClaudeMode | 'restore' | 'unknown'; canRestore: boolean; state: string };
export type ClaudeResult = { success: boolean; state: string; message: string; backupId: string | null };
type ClaudeCommand = 'claude-proxy-configure' | 'claude-backups' | 'claude-restore-plan' | 'claude-restore'
  | 'claude-timezone-backups' | 'claude-timezone-restore-plan' | 'claude-timezone-restore';
type ClaudeFields = { planId?: string; backupId?: string };
const commands: Record<ClaudeCommand, keyof ClaudeFields | null> = {
  'claude-proxy-configure': null, 'claude-backups': null, 'claude-restore-plan': 'backupId', 'claude-restore': 'planId',
  'claude-timezone-backups': null, 'claude-timezone-restore-plan': 'backupId', 'claude-timezone-restore': 'planId',
};

export function validateClaudePort(value: string): number | null {
  if (!/^\d{1,5}$/.test(value.trim())) return null;
  const port = Number(value.trim());
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

// This bridge only addresses the local workbench. It has no probe, login,
// installer, proxy-controller or model-request commands.
export async function claudeSetupApi<T>(command: ClaudeCommand, fields: ClaudeFields = {}): Promise<T> {
  const required = commands[command];
  if (!Object.hasOwn(commands, command) || Object.keys(fields).length !== (required ? 1 : 0)
    || required && (!Object.hasOwn(fields, required) || typeof fields[required] !== 'string' || !/^[a-f0-9]{32}$/.test(fields[required]!)))
    throw Error('不支持此配置操作。');
  return setupRequest<T>(await setupSession(), command, fields);
}

type Session = { token: string; desktop?: boolean };
async function setupSession(): Promise<Session> {
  const sessionResponse = await fetch('/api/session', { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!sessionResponse.ok) throw Error('无法读取本机服务状态，请稍后重试。');
  const session = await sessionResponse.json();
  if (!session.ready || !session.token) throw Error(session.error || '本机服务尚未就绪，请稍后重试。');
  return session;
}

async function setupRequest<T>(session: Session, command: ClaudeCommand, fields: ClaudeFields): Promise<T> {
  if (command.startsWith('claude-timezone-') && !session.desktop) throw Error('旧版时区记录仅可在桌面端恢复。');
  const response = await fetch('/api/local', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-BehindRose-Token': session.token },
    body: JSON.stringify({ ...fields, command }), signal: AbortSignal.timeout(45000),
  });
  const result = await response.json();
  if (!response.ok || result.error) throw Error(result.error || '本机配置操作未完成。');
  return result.data as T;
}

export const claudeBackupModeLabel = (mode: ClaudeBackup['mode']) => ({ preserve: '代理设置', official: '官方订阅', restore: '恢复前备份', unknown: '无法识别' })[mode] ?? '无法识别';
export const claudeBackupStateLabel = (state: string) => ({
  prepared: '备份已创建，等待确认恢复', applied: '配置已应用', restored: '恢复已完成',
  'rolled-back': '已回退到操作前', 'rollback-failed': '自动回退未完成，需恢复', applying: '执行状态待核对', 'completion-unknown': '完成状态不明确（需人工核对）', unreadable: '记录无法读取',
} as Record<string, string>)[state] ?? '记录状态无法识别';
export const claudeDateLabel = (value: string | null) => {
  if (!value) return '时间无法读取';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '时间无法读取' : date.toLocaleString('zh-CN', { hour12: false });
};
const errorLabel = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请刷新本机配置后重试。';
export const workbenchConfigurationBusy = () => typeof document !== 'undefined' && document.body?.dataset.configBusy === 'true';
export function useWorkbenchConfigurationBusy() {
  const [busy, setBusy] = useState(workbenchConfigurationBusy);
  useEffect(() => {
    setBusy(workbenchConfigurationBusy());
    const changed = (event: Event) => setBusy(!!(event as CustomEvent<boolean>).detail);
    addEventListener('workbench-config-busy', changed);
    return () => removeEventListener('workbench-config-busy', changed);
  }, []);
  return busy;
}

function PlanChanges({ changes }: { changes: ClaudePlan['changes'] }) {
  return <div className="claude-changes">{changes.map((change, index) => <article className="claude-change" key={index}>
    <h4>{change.title}</h4>
    <div className="claude-diff"><div><span>当前</span><pre>{change.beforeText || '未设置'}</pre></div><ArrowRight size={15} aria-hidden="true"/><div><span>调整后</span><pre>{change.afterText || '移除该设置'}</pre></div></div>
  </article>)}</div>;
}

type ZoneBackup = Omit<ClaudeBackup, 'mode'> & { beforeLabel: string; afterLabel: string };
type ZonePlan = Pick<ClaudePlan, 'id' | 'expires' | 'action' | 'hasChanges' | 'warnings'> & { currentLabel: string; targetLabel: string };
type Recovery = Pick<ClaudePlan, 'id' | 'expires' | 'action' | 'hasChanges' | 'warnings' | 'changes'> & { zone: boolean };

export function ClaudeRecovery({ active }: { active: boolean }) {
  const [settings, setSettings] = useState<ClaudeBackup[]>([]);
  const [zones, setZones] = useState<ZoneBackup[]>([]);
  const [plan, setPlan] = useState<Recovery | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const externalBusy = useWorkbenchConfigurationBusy();
  const pending = useRef(false);
  const review = useRef<HTMLHeadingElement>(null);
  const disabled = !!stage || externalBusy;

  function discard() { setPlan(null); setConfirmed(false); }

  async function readBackups() {
    const session = await setupSession();
    // Only the desktop edition previously offered time-zone changes.
    // Keep old backups recoverable without adding any new time-zone action.
    const [files, history] = await Promise.allSettled([
      setupRequest<ClaudeBackup[]>(session, 'claude-backups', {}),
      session.desktop ? setupRequest<ZoneBackup[]>(session, 'claude-timezone-backups', {}) : Promise.resolve([]),
    ]);
    setSettings(files.status === 'fulfilled' ? files.value : []);
    setZones(history.status === 'fulfilled' ? history.value : []);
    if (files.status === 'rejected' || history.status === 'rejected')
      throw Error('部分恢复记录读取失败，请刷新恢复记录。');
  }

  async function perform(label: string, run: () => Promise<void>) {
    if (pending.current || !active || workbenchConfigurationBusy()) return;
    pending.current = true;
    setStage(label); setError(''); setMessage(''); discard();
    try { await run(); }
    catch (cause) { setError(errorLabel(cause)); }
    finally { pending.current = false; setStage(''); }
  }

  const refresh = () => perform('正在读取备份…', readBackups);
  useEffect(() => { if (active) void refresh(); }, [active]);
  useEffect(() => { if (plan && active) review.current?.focus(); }, [plan, active]);
  useEffect(() => { if (externalBusy) discard(); }, [externalBusy]);

  function preview(backupId: string, zone: boolean) {
    return perform('正在核对备份…', async () => {
      let next: Recovery;
      if (zone) {
        const saved = await claudeSetupApi<ZonePlan>('claude-timezone-restore-plan', { backupId });
        next = { ...saved, zone: true, changes: [{ title: 'Windows 显示时区', beforeText: saved.currentLabel, afterText: saved.targetLabel }] };
      } else {
        next = { ...await claudeSetupApi<ClaudePlan>('claude-restore-plan', { backupId }), zone: false };
      }
      if (next.action !== 'restore' || !/^[a-f0-9]{32}$/.test(next.id)) throw Error('恢复预览无效，请重新读取备份。');
      if (!workbenchConfigurationBusy()) setPlan(next);
    });
  }

  function restore() {
    if (!confirmed || !plan || plan.action !== 'restore') return;
    const current = plan;
    return perform('正在恢复…', async () => {
      if (!(Date.parse(current.expires) > Date.now())) throw Error('预览已过期，请重新预览恢复。');
      dispatchEvent(new CustomEvent('claude-config-busy', { detail: true }));
      try {
        const result = await claudeSetupApi<ClaudeResult>(current.zone ? 'claude-timezone-restore' : 'claude-restore', { planId: current.id });
        if (result.success) setMessage(result.message || '已恢复。');
        else setError(result.message || '恢复未完成，请检查备份状态。');
        try { await readBackups(); }
        catch { setError(previous => [previous, '列表刷新失败，请刷新恢复记录。'].filter(Boolean).join(' ')); }
      } catch (cause) {
        throw Error(errorLabel(cause) + ' 请先核对恢复记录，避免重复提交。');
      } finally { dispatchEvent(new CustomEvent('claude-config-busy', { detail: false })); }
    });
  }

  if (!active) return null;
  const restoreLabel = plan?.zone ? '恢复时区' : '恢复';
  return <div className="claude-setup">
    {error && <div className="claude-feedback claude-error" role="alert"><Info size={17}/><p>{error}</p></div>}
    {message && <div className="claude-feedback claude-success" role="status"><Check size={17}/><p>{message}</p></div>}
    {stage && <div className="claude-feedback" role="status"><Clock3 size={17}/><p>{stage}</p></div>}
    {plan && <section className="claude-review" aria-labelledby="claude-review-title">
      <div className="claude-section-title"><h2 id="claude-review-title" ref={review} tabIndex={-1}>
        {plan.zone ? '恢复旧版保存的 Windows 时区' : '恢复 Claude Code 配置'}</h2></div>
      <p className="claude-review-meta">恢复预览有效至 {claudeDateLabel(plan.expires)}。若有后续修改，恢复将停止。</p>
      <PlanChanges changes={plan.changes}/>
      {plan.warnings.map((warning, index) => <p className="claude-inline-note" key={index}>{warning}</p>)}
      {!plan.hasChanges && <p className="claude-inline-note">当前状态已与备份一致，只需完成这条记录。</p>}
      <label className="claude-confirm"><input type="checkbox" checked={confirmed} disabled={disabled}
        onChange={event => setConfirmed(event.target.checked)}/><span>我已核对{plan.zone ? '整机时区变化' : '配置文件变化'}，确认{plan.hasChanges ? restoreLabel : '完成这条恢复记录'}。</span></label>
      <div className="claude-review-actions">
        <button type="button" className="secondary" disabled={disabled} onClick={discard}>取消</button>
        <button type="button" className="primary" disabled={disabled || !confirmed} onClick={() => void restore()}>{plan.hasChanges ? '确认' + restoreLabel : '确认完成恢复记录'}</button>
      </div>
    </section>}
    <section className="claude-backups" aria-label="Claude 配置恢复记录">
      <div className="claude-section-title"><h2><FolderClock size={18}/>配置恢复记录</h2>
        <button type="button" className="text-button" disabled={disabled} onClick={() => void refresh()}><RotateCcw size={14}/>刷新恢复记录</button>
      </div>
      <p className="claude-backup-note">备份仅保存在本机。恢复会还原对应的 settings.json 文件。</p>
      {!settings.length && !stage && !error && <p className="claude-empty">暂无代理配置备份。</p>}
      <div className="claude-backup-list">{settings.map(row => <article className="claude-backup-row" key={row.id}>
        <span className="claude-backup-icon"><FolderClock size={17}/></span>
        <div><h3>{claudeDateLabel(row.createdAt)}</h3><p>{claudeBackupModeLabel(row.mode)} · {claudeBackupStateLabel(row.state)}</p></div>
        <button type="button" className="secondary" disabled={disabled || !row.canRestore} onClick={() => void preview(row.id, false)}>{row.canRestore ? '预览恢复' : '暂不可恢复'}</button>
      </article>)}</div>
    </section>
    {!!zones.length && <section className="claude-backups" aria-label="旧版时区备份">
      <div className="claude-section-title"><h2>旧版时区备份</h2></div>
      <p className="claude-backup-note">恢复会改变整台电脑的显示时区，与代理配置相互独立。</p>
      {zones.map(row => <article className="claude-backup-row" key={row.id}>
        <span className="claude-backup-icon"><Clock3 size={17}/></span>
        <div><h3>{claudeDateLabel(row.createdAt)}</h3><p>{row.beforeLabel} · {claudeBackupStateLabel(row.state)}</p></div>
        <button type="button" className="secondary" disabled={disabled || !row.canRestore} onClick={() => void preview(row.id, true)}>{row.canRestore ? '预览恢复时区' : '暂不可恢复'}</button>
      </article>)}
    </section>}
  </div>;
}
