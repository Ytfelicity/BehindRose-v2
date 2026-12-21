import { endpoints, listenerWarning, type Context, type NativeRun, type Probe, type Route } from './claude-health';
import type { ExitSample, LocalProtection, ProxyExit } from './claude-privacy';

type HealthRequest = { command: 'claude-health-inspect' } | { command: 'claude-health-start'; mode: Route }
  | { command: 'health' | 'claude-ip-port' | 'claude-process-check' } | { command: 'claude-ip-start'; proxyPort: number }
  | { command: 'claude-health-status' | 'claude-health-stop'; runId: string };

export async function healthSession() {
  const response = await fetch('/api/session', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw Error('请检查本机服务是否已启动。');
  const session = await response.json();
  if (!session.ready || !session.token) throw Error('本机服务尚未就绪，请稍后重试。');
  return async function request<T>(body: HealthRequest) {
    const reply = await fetch('/api/local', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-BehindRose-Token': session.token },
      body: JSON.stringify(body), signal: AbortSignal.timeout(6000), keepalive: body.command === 'claude-health-stop',
    });
    const result = await reply.json();
    if (!reply.ok || !result.data) throw Error('体检未完成。请确认本机服务、代理端口和其他体检的运行状态。');
    return result.data as T;
  };
}
type Session = Awaited<ReturnType<typeof healthSession>>;

export async function readContext(request: Session) {
  return request<Context>({ command: 'claude-health-inspect' });
}

type Finding = { title: string; state: string };
type Health = { host: { running: boolean }; tunRuntime?: Finding; findings: Finding[]; singMix?: Finding; clashIpv6?: Finding };

export async function readProtection(request: Session): Promise<LocalProtection> {
  const [context, health] = await Promise.all([readContext(request), request<Health>({ command: 'health' })]);
  const state = (name: string) => health.findings.find(item => item.title === name)?.state ?? '未确认';
  return {
    context, running: health.host.running === true, tun: health.tunRuntime?.state ?? '未确认',
    capture: state('系统流量接管'), clashIpv6: health.clashIpv6?.state ?? '未确认', dns: health.singMix?.state ?? '未确认',
    policies: ['Chrome', 'Edge', 'Firefox'].map(name => ({ name, state: state(name + ' DNS') })),
  };
}

type ExitRun = NativeRun & { exit?: ProxyExit };
export async function measureExit(request: Session, local: LocalProtection, includeBrowser: boolean,
  signal: AbortSignal, stage: (text: string) => void): Promise<ExitSample> {
  const { context, running } = local, port = context.clashPort;
  if (context.demo) throw Error('演示模式只展示示例设置，不发起联网检查。');
  if (!running || !port) throw Error('未确认 Clash 正在运行或监听端口不明确，已停止，未尝试直连。');
  if (listenerWarning(context)) throw Error(listenerWarning(context));
  signal.throwIfAborted();
  stage('正在通过 Clash 核对出口');
  let run = await request<ExitRun>({ command: 'claude-ip-start', proxyPort: port });
  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    void request({ command: 'claude-health-stop', runId: run.runId }).catch(() => {});
  };
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  deadline.addEventListener('abort', cancel, { once: true });
  try {
    deadline.throwIfAborted();
    while (run.state === 'running') {
      await new Promise(resolve => setTimeout(resolve, 350));
      deadline.throwIfAborted();
      run = await request<ExitRun>({ command: 'claude-health-status', runId: run.runId });
      deadline.throwIfAborted();
    }
    if (run.state !== 'done' || !run.exit || run.proxyPort !== port) throw Error('代理检查中断，请确认端口后复测。');
  } catch (error) {
    cancel();
    throw error;
  } finally { deadline.removeEventListener('abort', cancel); }
  const exit = run.exit;
  let browser = null;
  if (includeBrowser && (exit.ipv4 || exit.ipv6)) {
    stage('正在对照浏览器、DNS 和 WebRTC');
    const stop = new AbortController();
    const bounded = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(22000)]);
    try {
      const frame = await getBrowserProbe(bounded);
      bounded.throwIfAborted();
      const fresh = await request<{ port: number | null; listenerState: Context['listenerState'] }>({ command: 'claude-ip-port' });
      bounded.throwIfAborted();
      if (fresh.port === port && fresh.listenerState === 'recognized' && (context.webViewProxyPort == null || context.webViewProxyPort === port)
          && !frame.RoseBrowserSampling?.isRunning() && !frame.RoseConnectivity?.isRunning())
        browser = await frame.RoseClaudeExposure!(bounded);
    } catch {
      // A failed optional browser check must not erase completed proxy results.
      signal.throwIfAborted();
    } finally { stop.abort(); }
  }
  signal.throwIfAborted();
  return { time: Date.now(), port, exit, browser, browserSkipped: includeBrowser && !browser };
}

async function getBrowserProbe(signal: AbortSignal) {
  const frame = document.getElementById('network-frame') as HTMLIFrameElement;
  const probe = frame.contentWindow?.RoseClaudeCheck;
  if (probe && frame.contentWindow?.RoseEchoIp) return frame.contentWindow;
  return new Promise<Window>((resolve, reject) => {
    const limit = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    const finish = () => {
      frame.removeEventListener('load', finish);
      limit.removeEventListener('abort', finish);
      const check = frame.contentWindow?.RoseClaudeCheck;
      if (!limit.aborted && check && frame.contentWindow?.RoseEchoIp) resolve(frame.contentWindow);
      else reject(Error('网络检测页面尚未就绪，请刷新后重试。'));
    };
    if (limit.aborted) return finish();
    frame.addEventListener('load', finish, { once: true });
    limit.addEventListener('abort', finish, { once: true });
    if (!frame.hasAttribute('src')) frame.src = '/network';
  });
}

export async function measure(request: Session, mode: Route, context: Context, signal: AbortSignal,
  progress: (native: Probe[], browser: Probe[]) => void) {
  if (context.demo) throw Error('演示模式仅可查看示例配置，不会发起联网体检。');
  if (mode === 'clash' && !context.clashPort)
    throw Error('未检测到唯一可用的 Clash 端口。请检查 Clash，或选择工具箱默认网络后再试。');
  if (mode === 'clash' && listenerWarning(context)) throw Error(listenerWarning(context));
  const check = (await getBrowserProbe(signal)).RoseClaudeCheck!;
  signal.throwIfAborted();
  let run = await request<NativeRun>({ command: 'claude-health-start', mode });
  const stop = new AbortController();
  const combined = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(14000)]);
  const cancel = () => { void request({ command: 'claude-health-stop', runId: run.runId }).catch(() => {}); };
  const browser: Probe[] = [];
  combined.addEventListener('abort', cancel, { once: true });
  try {
    if (combined.aborted) { cancel(); combined.throwIfAborted(); }
    if (mode === 'clash' && run.proxyPort !== context.clashPort) throw Error('Clash 端口已变化，请重新检测。');
    async function poll() {
      while (run.state === 'running') {
        await new Promise(resolve => setTimeout(resolve, 320));
        combined.throwIfAborted();
        run = await request<NativeRun>({ command: 'claude-health-status', runId: run.runId });
        combined.throwIfAborted();
        progress(run.results, [...browser]);
      }
      if (run.state !== 'done') throw Error('体检已中断，本次结果未加入对比。');
    }
    await Promise.all([poll(), ...endpoints.map(async ([host]) => {
      const row = await check(host, combined);
      combined.throwIfAborted();
      browser.push(row);
      progress(run.results, [...browser]);
    })]);
    return { browser, native: run.results };
  } catch (error) {
    stop.abort();
    throw error;
  } finally { combined.removeEventListener('abort', cancel); }
}
