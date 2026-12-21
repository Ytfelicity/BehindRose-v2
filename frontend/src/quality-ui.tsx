import { useEffect, useRef, useState } from 'react';
import { CircleHelp, Copy, Globe2, LoaderCircle, Monitor, Play, Router, Square } from 'lucide-react';
import { Button } from '@/components/motion/button';
import { SparkActions } from './reactbits-integration';
import { qualityApi, idleQuality, type QualityReport } from './quality-api';
import { ipFamily, ipPureRisk, IPPURE_RISK_BANDS } from './ippure';
import { ProxyPortPicker, validProxyPort } from './proxy-port-picker';

const valueText = (value: unknown) => value === null || value === undefined || value === '' ? '未知' : String(value);
// Host diagnostics keep their provider names; use neutral wording in the UI.
const qualityText = (value: string) => value.replace(/\bIPPure\b/gi, 'IP 质量服务');
function comparableIp(address: string) { try { return address.includes(':') ? new URL('http://[' + address + ']/').hostname.toLowerCase() : address; } catch { return address.toLowerCase(); } }
function Region({ code, name }: { code?: string | null; name?: string | null }) {
  const known = typeof code === 'string' && /^[A-Za-z]{2}$/.test(code);
  return <span className="quality-region">{known ? <img src={'/flags/' + code.toLowerCase() + '.svg'} alt="" width="24" height="18" onError={event => { event.currentTarget.hidden = true; }}/> : <Globe2 size={15}/>}<span>{valueText(name || code)}</span></span>;
}
function Results({ report }: { report: QualityReport }) {
  const data = report.Data, risk = ipPureRisk(data), ipv6 = ipFamily(data.ip) === 6;
  const bandIndex = risk ? IPPURE_RISK_BANDS.indexOf(risk) : 0, start = IPPURE_RISK_BANDS[bandIndex - 1]?.end ?? 0;
  const position = risk ? (bandIndex + (data.fraudScore! - start) / (risk.end - start)) / 6 * 100 : 0;
  const kind = data.isResidential === true ? '住宅 IP' : data.isResidential === false ? '机房 IP' : '未知';
  const broadcast = data.isBroadcast === true ? '广播 IP' : data.isBroadcast === false ? '原生 IP' : '未知';
  return <>
    <div className="ippure-summary">
      <div className="ippure-risk" data-known={!!risk}>
        <span>IP 风险系数</span>
        <strong className="ippure-score">{risk ? data.fraudScore + '%' : '—'}</strong>
        <span className="ippure-risk-label">{risk?.label || (ipv6 ? 'IPv6 不计算风险系数' : '未取得风险系数')}</span>
        {risk && <div className="ippure-scale" aria-label="IP 风险分档">
          <div className="ippure-bands">{IPPURE_RISK_BANDS.map(band => <span key={band.end} style={{ backgroundColor: band.color }} title={band.label + ' · ≤ ' + band.end}/>)}</div>
          <span className="ippure-indicator" style={{ left: position + '%' }} aria-hidden="true"/>
          <div className="ippure-scale-labels"><span>0</span><span>15</span><span>25</span><span>40</span><span>50</span><span>70</span><span>100</span></div>
        </div>}
        <small>数值越高表示风险越高，分值与分档直接采用检测结果。</small>
        <p className="quality-footnote">检测路径：{report.Head.Proxy ? '指定本机 HTTP 代理' : '本机默认网络'}。缺失字段显示未知。</p>
      </div>
      <div className="ippure-details">
        <dl className="ippure-classifications">
          <div><dt>IP 类型</dt><dd>{kind}</dd></div>
          <div><dt>地区属性</dt><dd>{broadcast}</dd></div>
        </dl>
        <dl className="quality-facts">
          <div><dt>检测出口 · IPv{report.Head.Family}</dt><dd className="mono">{data.ip}</dd></div>
          <div><dt>网络 / ASN</dt><dd>{valueText(data.asOrganization)} · {data.asn == null ? 'ASN 未知' : 'AS' + data.asn}</dd></div>
          <div><dt>国家 / 地区</dt><dd><Region code={data.countryCode} name={data.country}/></dd></div>
          <div><dt>省州 / 城市</dt><dd>{[data.region, data.city].filter(Boolean).join(' · ') || '未知'}</dd></div>
          <div><dt>邮编</dt><dd>{valueText(data.postalCode)}</dd></div>
          <div><dt>时区</dt><dd>{valueText(data.timezone)}</dd></div>
          <div><dt>经度 / 纬度</dt><dd>{valueText(data.longitude)} / {valueText(data.latitude)}</dd></div>
          <div><dt>采样时间</dt><dd>{new Date(report.Head.Time).toLocaleString('zh-CN')}</dd></div>
        </dl>
      </div>
    </div>
  </>;
}

export function IpQuality() {
  const [snapshot, setSnapshot] = useState(idleQuality), [proxy, setProxy] = useState(true), [port, setPort] = useState(''), [message, setMessage] = useState(''), [pending, setPending] = useState(false), [connectionError, setConnectionError] = useState('');
  const version = useRef(0), actionPending = useRef(false), restored = useRef(false), selectionEdited = useRef(false);
  const publishedReport = useRef('');
  const running = snapshot.state === 'running', locked = running || pending;
  const [browserIp, setBrowserIp] = useState('');
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(document.getElementById('quality-root')!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // Restore the last snapshot on startup. A hidden view needs updates only
    // while a query is in flight, including a job started before navigation.
    if (!visible && !running && restored.current) return;
    let disposed = false, timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const revision = version.current;
      if (!actionPending.current) try {
        const state = await qualityApi('quality-status');
        if (!disposed && revision === version.current && !actionPending.current) {
          setSnapshot(state);
          if (state.state === 'running' || !restored.current && !selectionEdited.current && state.id) {
            setProxy(state.route === 'proxy');
            if (state.route === 'proxy') setPort(state.proxyPort ? String(state.proxyPort) : '');
          }
          restored.current = true;
          setConnectionError('');
        }
      } catch (error) { if (!disposed && revision === version.current && !actionPending.current) setConnectionError((error as Error).message); }
      if (!disposed && (visible || running)) timer = setTimeout(poll, 1000);
    };
    void poll();
    return () => { disposed = true; clearTimeout(timer); };
  }, [visible, running]);
  useEffect(() => {
    if (!snapshot.report) return;
    const key = snapshot.id + ':' + snapshot.report.Head.Time;
    if (publishedReport.current === key) return;
    publishedReport.current = key;
    window.dispatchEvent(new CustomEvent('quality-report', { detail: snapshot.report }));
  }, [snapshot]);
  useEffect(() => {
    const source = document.getElementById(snapshot.family === 6 ? 'ip6-address' : 'ip4-address');
    if (!source) return;
    const read = () => setBrowserIp(source.textContent || ''); read();
    const observer = new MutationObserver(read); observer.observe(source, { childList: true, characterData: true, subtree: true }); return () => observer.disconnect();
  }, [snapshot.family]);
  const start = async () => {
    if (actionPending.current || running) return;
    const proxyPort = proxy ? Number(port) : 0;
    if (proxy && !validProxyPort(port)) { setMessage('请选择或填写 1–65535 的本机 HTTP / 混合端口'); return; }
    version.current++; actionPending.current = true; setPending(true); setMessage('');
    try { setSnapshot(await qualityApi('quality-start', { proxyPort })); setConnectionError(''); }
    catch (error) { setMessage((error as Error).message); } finally { actionPending.current = false; setPending(false); }
  };
  const stop = async () => {
    if (actionPending.current) return; version.current++; actionPending.current = true; setPending(true);
    try { setSnapshot(await qualityApi('quality-stop')); setConnectionError(''); } catch (error) { setMessage((error as Error).message); } finally { actionPending.current = false; setPending(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(JSON.stringify(snapshot, null, 2)); setMessage('已复制 IP 质量 JSON 报告'); } catch { setMessage('复制失败，请检查剪贴板权限'); } };
  const mismatch = snapshot.report && ipFamily(browserIp) && comparableIp(snapshot.report.Head.IP) !== comparableIp(browserIp);
  const invalid = proxy && !!port && !validProxyPort(port);
  const previousPath = snapshot.report?.Head.Proxy ? '本机代理' + (snapshot.proxyPort ? ' · ' + snapshot.proxyPort : '') : '本机默认网络';
  const pathChanged = snapshot.report && (snapshot.report.Head.Proxy !== proxy || proxy && snapshot.proxyPort !== Number(port));
  const choose = (useProxy: boolean) => { selectionEdited.current = true; setProxy(useProxy); setMessage(''); };
  return <section className="ip-quality" id="ip-quality" aria-labelledby="quality-title" data-state={snapshot.state}>
    <div className="quality-heading"><h2 id="quality-title">IP 质量体检</h2></div>
    <p className="quality-intro">选择一次查询的出口，查看 IP 归属、网络类型与风险系数。</p>
    <div className="quality-setup">
      <fieldset className="quality-routes" disabled={locked}>
        <legend>检测出口</legend>
        {([['proxy', Router, '本机 HTTP 代理', '仅走指定端口，失败时停止'], ['default', Monitor, '本机默认网络', '跟随系统设置，可能直接连接']] as const).map(([route, Icon, title, hint]) =>
          <label key={route}>
            <Icon size={21} strokeWidth={1.7}/>
            <span><strong>{title}</strong><small>{hint}</small></span>
            <input type="radio" name="quality-route" aria-label={title} value={route} checked={(route === 'proxy') === proxy} onChange={() => choose(route === 'proxy')}/>
          </label>)}
      </fieldset>
      {proxy && <ProxyPortPicker value={port} disabled={locked} onChange={value => { selectionEdited.current = true; setPort(value); setMessage(''); }}/>}
      <div className="quality-message" id="quality-message" role="status">{invalid ? '端口应是 1–65535 的整数' : qualityText(message || snapshot.error || connectionError)}</div>
      <SparkActions><div className="quality-controls">
        {running ? <Button data-beui className="detection-stop-action" variant="ghost" disabled={pending} onClick={stop}><Square size={14}/>停止体检</Button>
          : <Button data-beui className="detection-primary-action" disabled={locked || proxy && !validProxyPort(port)} onClick={start}>
            {pending ? <LoaderCircle size={17}/> : <Play size={16} fill="currentColor"/>}{pending ? '正在提交…' : snapshot.report ? '重新质量体检' : '开始质量体检'}
          </Button>}
        <div className="quality-progress" role="status" aria-live="polite">
          {running && <LoaderCircle className="task-spinner" size={15}/>}
          <span>{running || snapshot.state !== 'idle' && !snapshot.report && !pathChanged ? qualityText(snapshot.stage) : '向在线服务查询一次 · 最长 20 秒'}</span>
        </div>
      </div></SparkActions>
    </div>
    {snapshot.report && <div className="quality-receipt">
      <h3>{pathChanged ? '上次结果' : '体检结果'}<small>{previousPath}</small></h3>
      <Button data-beui variant="outline" onClick={copy}><Copy size={14}/>复制 JSON</Button>
    </div>}
    {pathChanged && <p className="quality-mismatch"><CircleHelp size={16}/>已切换检测出口。下方保留上次数据，请重新体检以查看当前出口。</p>}
    {mismatch && <p className="quality-mismatch"><CircleHelp size={16}/>本次检测出口 {snapshot.report!.Head.IP} 与浏览器公网 IP {browserIp} 不同。下方报告只代表本次查询的出口，可能受到分流规则影响。</p>}
    {snapshot.report && <Results report={snapshot.report}/>}
    <details className="quality-about"><summary>检测方式与范围</summary>
      <p>点击后向在线 IP 质量服务查询一次，最长等待 20 秒。原始分值和类型标记直接采用返回结果。</p>
      <p>由本机服务的独立浏览器正常访问官方接口，需要 WebView2 Runtime。默认选择已有本机 HTTP 代理，端口只用于本次请求，连接失败不回退直连；“本机默认网络”沿用系统现有网络行为，可能与浏览器分流不同。工具不会切换节点或修改代理配置。</p>
      <p>IPv4 / IPv6 由本次网络连接决定；IPv6 不计算风险系数。分值只代表数据源的判断。</p>
      <p>接口受网络和网站验证影响。失败时显示未取得结果；请以同一出口、同一时间的查询作对照。</p>
    </details>
  </section>;
}
