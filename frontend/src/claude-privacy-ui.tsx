import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Check, CircleAlert, CircleDashed, Copy, Eye, EyeOff, Globe2, Monitor, RefreshCw, ShieldCheck, Square, Trash2 } from 'lucide-react';
import { browserRoute, proxyLabel, type ListenerState } from './claude-health';
import { healthSession, measureExit, readProtection } from './claude-health-api';
import { asReference, compareAddress, compareReference, compareRtc, displayIp, exitWarnings, localWarnings,
  type ConnectionReport, type Evidence, type ExitSample, type LocalProtection, type Reference } from './claude-privacy';
import { useWorkbenchConfigurationBusy, workbenchConfigurationBusy } from './claude-setup';
import { ClaudeProxyPanel } from './claude-proxy-panel';
import { TerminalImport, type ClaudePanelProps } from './claude-terminal';

const time = (t: number) => new Date(t).toLocaleTimeString('zh-CN', { hour12: false });
function Field({ name, value }: { name: string; value: string | number | null | undefined }) {
  return <div className="cp-field"><span>{name}</span><strong>{value ?? '未确认'}</strong></div>;
}

function EvidenceLabel({ state }: { state: Evidence }) {
  const Icon = state === 'same' ? Check : state === 'different' ? CircleAlert : CircleDashed;
  return <span className="cp-evidence" data-match={state}><Icon size={13}/>{{ same: '一致', different: '有差异', unknown: '无法对比' }[state]}</span>;
}

function BrowserResults({ sample, reveal }: { sample: ExitSample; reveal: boolean }) {
  const { browser, exit } = sample;
  if (!browser) return <p>{sample.browserSkipped ? '未取得本轮浏览器样本。' : '本轮没有启用浏览器对照。'}</p>;
  const rtc = browser.rtc.filter(row => row.address);
  return <>
    <div className="cp-compare">
      {(['ipv4', 'ipv6'] as const).map(family => <div key={family}>
        <span>浏览器 {family === 'ipv4' ? 'IPv4' : 'IPv6'}</span>
        <code>{displayIp(browser[family], reveal)}</code><EvidenceLabel state={compareAddress(exit, browser[family])}/>
      </div>)}
      <div><span>WebRTC</span><span>{rtc.length} / {browser.rtc.length} 个来源有结果</span><EvidenceLabel state={compareRtc(browser)}/></div>
      <div><span>DNS</span><span>{browser.dns.addresses.length} 个代表地址</span><span>{browser.dns.providers.length} / 4 个来源</span></div>
    </div>
    <details className="cp-detail"><summary>查看 WebRTC 与 DNS 地址</summary>
      {browser.rtc.map(row => <Field key={row.provider} name={row.provider} value={displayIp(row.address, reveal)}/>)}
      {browser.dns.addresses.map((ip, index) => <Field key={index} name={'DNS ' + (index + 1)} value={displayIp(ip, reveal)}/>)}
      <p>WebRTC 与浏览器同协议地址对照。DNS 解析器提供解析服务，地址不同本身不代表泄漏。</p>
    </details>
  </>;
}

export function ClaudePrivacy({ active, terminal, setTerminal }: ClaudePanelProps) {
  const [local, setLocal] = useState<LocalProtection | null>(null);
  const [sample, setSample] = useState<ExitSample | null>(null);
  const [base, setBase] = useState<Reference | null>(null);
  const [includeBrowser, setIncludeBrowser] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [stage, setStage] = useState('');
  const [message, setMessage] = useState('');
  const [watchPort, setWatchPort] = useState<number | null>(null);
  const [portAlert, setPortAlert] = useState('');
  const [connections, setConnections] = useState<ConnectionReport | null>(null);
  const [reset, setReset] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const configBusy = useWorkbenchConfigurationBusy();
  const locked = !!stage || configBusy;
  useEffect(() => {
    const stop = () => { controller.current?.abort(); setReveal(false); setWatchPort(null); setConnections(null); };
    if (!active || configBusy) stop();
    if (configBusy) {
      setLocal(null); setSample(null); setPortAlert(''); setMessage('');
      setReset(key => key + 1);
    }
    window.addEventListener('pagehide', stop);
    return () => { window.removeEventListener('pagehide', stop); controller.current?.abort(); };
  }, [active, configBusy]);

  function warnPort(text: string) {
    setWatchPort(null);
    setConnections(null);
    setPortAlert(text);
    controller.current?.abort();
  }

  useEffect(() => {
    if (!watchPort || !active || configBusy) return;
    let disposed = false, reading = false;
    async function checkPort() {
      if (disposed || reading) return;
      reading = true;
      try {
        const request = await healthSession();
        if (disposed) return;
        const { port, listenerState } = await request<{ port: number | null; listenerState: ListenerState }>({ command: 'claude-ip-port' });
        if (!disposed && port !== watchPort) warnPort(port
          ? 'Clash 监听端口已从 ' + watchPort + ' 变为 ' + port + '。请核对终端和浏览器代理。'
          : '未检测到原来的 Clash 端口。请检查代理是否退出。');
        else if (!disposed && listenerState !== 'recognized') warnPort('原端口的监听进程已无法确认，请核对 Clash 内核。');
      } catch {
        if (!disposed) warnPort('无法继续核对 Clash 端口，请检查本机服务。');
      } finally { reading = false; }
    }
    void checkPort();
    const timer = setInterval(checkPort, 10000);
    window.addEventListener('focus', checkPort);
    return () => { disposed = true; clearInterval(timer); window.removeEventListener('focus', checkPort); };
  }, [watchPort, active, configBusy]);

  async function inspect(action: 'local' | 'exit' | 'connections') {
    if (controller.current || workbenchConfigurationBusy() || !active) return;
    const check = controller.current = new AbortController();
    setStage(action === 'connections' ? '核对当前 TCP 连接' : '核对本机设置');
    setMessage(''); setReveal(false); setConnections(null);
    try {
      const request = await healthSession();
      check.signal.throwIfAborted();
      if (action === 'connections') {
        const report = await request<ConnectionReport>({ command: 'claude-process-check' });
        check.signal.throwIfAborted();
        if (report.state === 'observed' && local?.context.listenerState === 'recognized' && report.proxyPort !== local.context.clashPort)
          warnPort('进程采样时未确认上次的监听端口。');
        setConnections(report);
        return;
      }
      const result = await readProtection(request);
      check.signal.throwIfAborted();
      setLocal(result);
      if (watchPort && (!result.running || result.context.clashPort !== watchPort || result.context.listenerState !== 'recognized')) {
        warnPort('Clash 端口或监听进程已变化，本次没有发起出口请求。');
        return;
      }
      setPortAlert('');
      if (action === 'local') { setMessage('已读取本机状态，未查询公网出口。'); return; }
      const measurement = await measureExit(request, result, includeBrowser, check.signal, setStage);
      check.signal.throwIfAborted();
      setSample(measurement);
      if (!base && (measurement.exit.ipv4 || measurement.exit.ipv6)) setBase(asReference(measurement));
    } catch (error) {
      setMessage(check.signal.aborted ? '已停止，之前的参考地址未变。' :
        error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) ? error.message : '本次检查未完成，请核对本机服务后重试。');
    } finally { controller.current = null; setStage(''); }
  }

  if (!active) return null;
  const exit = sample?.exit;
  const quality = exit?.quality;
  const sameSource = quality && exit ? compareAddress(exit, quality.ip) : 'unknown';
  const localNotes = local && !local.context.demo ? localWarnings(local, terminal) : [];
  const exitNotes = sample ? exitWarnings(sample, base) : [];
  const notes = [...localNotes, ...exitNotes];
  const baselineLines = base && sample && base.time !== sample.time ? compareReference(base, sample) : [];
  const valid = !!(exit?.ipv4 || exit?.ipv6);
  const hasExtra = sample?.browser && compareRtc(sample.browser) === 'different';
  const summary = portAlert || notes[0] || (sample ? '已记录本轮样本，请结合代理分流核对实际路径。'
    : local && !local.context.demo ? '已读取当前配置。可单独核对 Claude 连接，或主动检测工具箱的代理出口。'
    : '通过本机 Clash 查询 IPv4、IPv6 和 IP 归属。再次检测可比较出口变化。');
  async function copy() {
    if (!sample) return;
    const report = ['Claude IP 防护 · ' + time(sample.time),
      '代理 IPv4 ' + (sample.exit.ipv4 ? '已取得' : '未知') + ' / IPv6 ' + (sample.exit.ipv6 ? '已取得' : '未知'),
      'IPPure 对照 ' + ({ same: '一致', unknown: '未知', different: '有差异' }[sameSource]),
      ...(sample.browser ? ['WebRTC ' + ({ same: '一致', unknown: '未知', different: '有差异' }[compareRtc(sample.browser)]),
        'DNS 有效来源 ' + sample.browser.dns.providers.length + ' / 4'] : ['未完成浏览器对照']),
      ...baselineLines, ...exitNotes, '仅反映采样路径，未测 Claude 进程流量或账号状态。'];
    try { await navigator.clipboard.writeText(report.join('\n')); setMessage('已复制本次出口摘要，未包含地址、端口或原始配置。'); }
    catch { setMessage('剪贴板不可用，请检查复制权限。'); }
  }
  return <div className="ch-health cp-privacy" data-sampled={!!sample} data-inspected={!!local}>
    <header className="ch-heading">
      <div><h1>Claude IP 防护</h1><p>核对出口 IP、地址变化与代理例外。检查过程不访问 Claude，也不会修改配置。</p></div>
      <div className="ch-actions">
        {sample && <button type="button" disabled={locked} onClick={copy}><Copy size={14}/>复制脱敏摘要</button>}
        {(local || sample || terminal || connections || base) && <button type="button" disabled={locked} onClick={() => {
          setWatchPort(null); setPortAlert(''); setLocal(null); setSample(null); setBase(null); setTerminal(null); setReveal(false); setIncludeBrowser(false);
          setConnections(null); setReset(key => key + 1); setMessage('已清除本页检查记录和终端摘要。');
        }}><Trash2 size={14}/>清空</button>}
      </div>
    </header>
    <section className="ch-banner cp-summary" data-attention={!!notes.length || !!portAlert} aria-busy={!!stage}>
      <div>
        <div className="ch-title">{notes.length || portAlert ? <CircleAlert size={20}/> : <ShieldCheck size={20}/>}
          <h2 aria-live="polite">{stage || (portAlert ? '请重新核对代理' : local?.context.demo ? '演示模式' : notes.length ? '有 ' + notes.length + ' 项需要核对' : sample ? '已完成出口采样' : local ? '已检查本机设置' : '核对代理出口')}</h2>
        </div>
        <p>{stage ? '可随时停止，离开此页会中止本轮检查。' : summary}</p>
      </div>
      <div className="ch-actions">
        {stage ? <button type="button" className="ch-primary" onClick={() => controller.current?.abort()}><Square size={14}/>停止检查</button>
          : <button type="button" className="ch-primary" disabled={locked} onClick={() => void inspect('exit')}>
            {sample ? <RefreshCw size={15}/> : <ShieldCheck size={15}/>}{sample ? '重新检查出口' : '检查代理出口'}</button>}
      </div>
      <div className="cp-consent">
        <p>ipify 和 IPPure 会看到代理出口。代理不可用时停止，不回退直连。</p>
        <label><input type="checkbox" aria-describedby="browser-disclosure" disabled={locked} checked={includeBrowser} onChange={event => setIncludeBrowser(event.target.checked)}/>同时对照浏览器 IP、WebRTC 和 DNS</label>
        <p id="browser-disclosure">可选。浏览器探针可能绕过 HTTP 代理，让第三方看到其他地址。</p>
        <details><summary>查看检测来源</summary><p>浏览器出口由 ipify 回显。WebRTC 会联系 Google、BlackBerry、Twilio 和 Cloudflare 的 STUN 服务。DNS 快查可能访问 IP-API、Surfshark、MyIPStack、Fastly、Bash.ws、BrowserLeaks 和 IPLeak。</p></details>
      </div>
    </section>
    {portAlert && <div className="cp-port-alert" role="alert">{portAlert} 提醒已暂停，请重新读取本机状态。下方保留上次结果。</div>}
    {(configBusy || message) && <div className="ch-message" role="status">{configBusy ? '配置操作进行中，请稍后再检查。' : message}</div>}
    <ClaudeProxyPanel local={local} terminal={terminal} locked={locked} stale={!!portAlert}
      readLocal={() => void inspect('local')} connections={connections} checkConnections={() => void inspect('connections')}/>
    <div className="ch-grid">
      <div>
        {sample && <section className="ch-card cp-identity">
          <div className="ch-title"><Globe2 size={17}/><h2>代理出口</h2>
            <button type="button" onClick={() => setReveal(!reveal)} disabled={locked} aria-pressed={reveal}>
              {reveal ? <EyeOff size={14}/> : <Eye size={14}/>}{reveal ? '隐藏地址' : '显示完整地址'}</button>
          </div>
          <div className="cp-addresses">
            {(['ipv4','ipv6'] as const).map(key => <div key={key}><span>{key === 'ipv4' ? 'IPv4' : 'IPv6'} · ipify</span>
              <code>{exit ? displayIp(exit[key], reveal) : '—'}</code></div>)}
          </div>
          <div className="cp-facts">
            <Field name="IP 类型" value={quality?.residential == null ? '未知' : quality.residential ? '住宅' : '非住宅'}/>
            <Field name="国家或地区" value={quality?.countryCode ?? '未知'}/>
            <Field name="网络编号" value={quality?.asn == null ? '未知' : 'AS' + quality.asn}/>
            <Field name="风险系数" value={quality?.fraudScore == null ? '未知' : quality.fraudScore + ' / 100'}/>
          </div>
          {sample && <div className="cp-quality"><span>IPPure · {quality ? displayIp(quality.ip, reveal) : '未取得'}</span><EvidenceLabel state={sameSource}/></div>}
          <p>{sample && time(sample.time) + ' · Clash ' + sample.port + '。'}类型与系数仅对应 IPPure 看到的地址，不能预测封号。未取得 IPv6 也不能证明没有 IPv6 流量。</p>
        </section>}
        {sample && <section className="ch-card">
          <div className="ch-title"><ShieldCheck size={17}/><h2>浏览器暴露检查</h2>
            <span>{sample?.browser ? hasExtra ? '有额外地址' : '本轮样本' : '可选'}</span></div>
          <BrowserResults sample={sample} reveal={reveal}/>
          <p>内置页面和探针的出口不一定等于 Claude Code 进程的实际出口。不同协议、服务分流或多出口都可能造成差异。</p>
        </section>}
        {notes.length > 0 && <section className="ch-card cp-notes"><h2>建议核对</h2><ul>{notes.map(note => <li key={note}>{note}</li>)}</ul></section>}
      </div>
      <div>
        <section className="ch-card ch-local">
          <div className="ch-title"><Monitor size={16}/><h2>{local ? '本机防护设置' : '系统与终端'}</h2><a href="#overview">整机配置 <ArrowUpRight size={13}/></a></div>
          {local?.running && !!local.context.clashPort && local.context.listenerState === 'recognized' && !portAlert && <div className="cp-watch">
            <button type="button" aria-pressed={!!watchPort} disabled={locked && !watchPort}
              onClick={() => setWatchPort(watchPort ? null : local.context.clashPort)}>{watchPort ? '关闭端口提醒' : '开启端口提醒'}</button>
            <p>{watchPort ? '每 10 秒核对本机端口 ' + watchPort + '，离开本页即停止。' : '仅在此页提醒端口变化，不查询公网。'}</p>
          </div>}
          {local && <><Field name="TUN 网卡" value={local.tun}/>
          <Field name="路由与 DNS 接管" value={local.capture}/>
          <Field name="DNS 防护配置" value={local.dns}/>
          <Field name="Clash IPv6" value={local.clashIpv6}/></>}
          {local && <details className="cp-detail"><summary>浏览器策略与 Claude 代理</summary>
            {local.policies.map(item => <Field key={item.name} name={item.name + ' DNS'} value={item.state}/>)}
            <Field name="内置页面" value={browserRoute(local.context)}/>
            <Field name="工具箱进程" value={proxyLabel(local.context.process)}/>
          </details>}
          {terminal && <Field name="终端代理" value={proxyLabel(terminal)}/>}
          <TerminalImport key={reset} terminal={terminal} set={setTerminal} locked={locked}/>
          <p>配置状态不能代替实际采样。此页不拦截其他程序的流量。</p>
        </section>
        {(base || sample) && <section className="ch-card">
          <div className="ch-title"><RefreshCw size={16}/><h2>出口变化</h2></div>
          {base ? <>
            <p>参考时间 {time(base.time)} · Clash {base.port}</p>
            {baselineLines.length ? <ul>{baselineLines.map(line => <li key={line}>{line}</li>)}</ul> : <p>已记录参考地址，下一次检查时对比。</p>}
            {sample && base.time !== sample.time && valid && <button type="button" disabled={locked} onClick={() => setBase(asReference(sample))}>将本次设为参考</button>}
          </> : <p>首次取得的代理出口会作为本页参考。后续复测会提示地址是否变化。</p>}
          <p>只保留在本页内存中，刷新或清空后移除。</p>
        </section>}
      </div>
    </div>
  </div>;
}
