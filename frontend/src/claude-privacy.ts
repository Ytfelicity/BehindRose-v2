import { browserWarning, listenerWarning, proxyAdvice, type Context, type Terminal } from './claude-health';
import { ipFamily } from './ippure';

export type ExitQuality = { ip: string; asn: number | null; residential: boolean | null; fraudScore: number | null; countryCode: string | null };
export type AddressPair = { ipv4: string | null; ipv6: string | null };
export type ProxyExit = AddressPair & { quality: ExitQuality | null };
export type BrowserExposure = AddressPair & {
  rtc: { provider: string; address: string | null }[];
  dns: { addresses: string[]; providers: string[]; complete: boolean };
};
export type LocalProtection = {
  context: Context; running: boolean; tun: string; capture: string; clashIpv6: string;
  dns: string; policies: { name: string; state: string }[];
};
export type ConnectionReport = {
  state: 'demo' | 'not-found' | 'unknown' | 'changed' | 'observed'; at: string;
  proxyPort: number | null; processes: number; matched: number; otherLoopback: number;
  nonLoopbackV4: number; nonLoopbackV6: number;
};
export function connectionNote(report: ConnectionReport) {
  switch (report.state) {
    case 'demo': return '演示模式不读取进程连接。';
    case 'not-found': return '未找到同一 Windows 会话中的 claude.exe。Node、WSL 等运行方式可能无法识别。';
    case 'changed': return '采样期间进程或代理端口发生变化，本次结果已丢弃。请重试。';
    case 'observed':
      if (![report.matched, report.otherLoopback, report.nonLoopbackV4, report.nonLoopbackV6].every(n => Number.isSafeInteger(n) && n >= 0))
        return '连接统计不完整，请重新检查。';
      if (!(report.matched + report.otherLoopback + report.nonLoopbackV4 + report.nonLoopbackV6))
        return '本次没有观察到已建立的 TCP 连接。可在正常使用 Claude 时再检查。';
      if (!report.proxyPort) return '未能确认 Clash 监听端口，仅按回环和非回环连接分类。';
      if (report.matched) return '观察到与本机代理端口 ' + report.proxyPort + ' 的连接。无法据此确认请求内容、其他连接的路径或公网出口。';
      return '本次没有观察到连接本机代理端口 ' + report.proxyPort + '。请结合 TUN、分流规则和启动终端核对。';
    default: return '无法读取本机连接信息。请检查访问权限，当前路径未知。';
  }
}
export type ExitSample = {
  time: number; port: number; exit: ProxyExit; browser: BrowserExposure | null;
  browserSkipped: boolean;
};
export type Evidence = 'different' | 'same' | 'unknown';
export type Reference = Pick<ExitSample, 'time' | 'port'> & AddressPair & { dns?: BrowserExposure['dns'] };

export function normalIp(address: unknown): string | null {
  const family = ipFamily(address);
  if (!family || typeof address !== 'string') return null;
  return family === 6 ? new URL('https://[' + address + ']/').hostname.slice(1, -1) : address.split('.').map(Number).join('.');
}
export function displayIp(address: string | null, reveal: boolean) {
  if (!address) return '未取得';
  if (reveal) return address;
  if (!address.includes(':')) return address.split('.').slice(0, 2).join('.') + '.•••.•••';
  return address.split(':').slice(0, 2).join(':') + ':••••';
}
export function compareAddress(pair: AddressPair, address: string | null): Evidence {
  const comparable = normalIp(address);
  if (!comparable) return 'unknown';
  const baseline = normalIp(comparable.includes(':') ? pair.ipv6 : pair.ipv4);
  return !baseline ? 'unknown' : baseline === comparable ? 'same' : 'different';
}
export function compareRtc(browser: BrowserExposure): Evidence {
  const states = browser.rtc.map(row => compareAddress(browser, row.address));
  if (states.includes('different')) return 'different';
  if (!states.length || states.includes('unknown')) return 'unknown';
  return 'same';
}
export function asReference(sample: ExitSample): Reference {
  const { time, port, exit: { ipv4, ipv6 }, browser } = sample;
  return { time, port, ipv4, ipv6, dns: browser?.dns.complete ? browser.dns : undefined };
}
export function compareReference(ref: Reference, sample: ExitSample) {
  const lines: string[] = [];
  for (const family of ['ipv4', 'ipv6'] as const) {
    const name = family === 'ipv4' ? 'IPv4' : 'IPv6';
    if (!ref[family] && !sample.exit[family]) continue;
    const result = compareAddress(ref, sample.exit[family]);
    lines.push(name + (result === 'same' ? ' 未变' : result === 'different' ? ' 已变化' : ' 缺少同协议结果，无法对比'));
  }
  if (sample.port !== ref.port) lines.push('Clash 端口已变化');
  const dns = sample.browser?.dns;
  if (ref.dns && dns) {
    if (!dns.complete || ref.dns.providers.join() !== dns.providers.join()) lines.push('DNS 来源不一致或样本不全，无法对比');
    else lines.push(ref.dns.addresses.join() === dns.addresses.join() ? 'DNS 代表地址未变' : 'DNS 代表地址有变化');
  }
  return lines;
}

export function proxyBlocker({ context, running }: LocalProtection) {
  if (context.demo) return '演示环境不修改本机配置。';
  if (!running || !context.clashPort) return '未确认 Clash 进程和唯一的 HTTP / 混合端口。请启动 Clash 后重试。';
  if (listenerWarning(context)) return listenerWarning(context);
  if (!context.settings) return '无法读取 Claude 用户设置，请先核对 settings.json 的格式和访问权限。';
  return '';
}

export function proxyStep(local: LocalProtection, terminal: Terminal | null) {
  const { context } = local;
  const problem = proxyBlocker(local);
  if (problem) return problem;
  const port = context.clashPort;
  const settings = context.settings!;
  if (terminal && !terminal.installed) return '启动终端里找不到 claude。请先核对安装位置和 PATH。';
  if (terminal?.bypassApi || settings.bypassApi)
    return 'NO_PROXY 可能让 API 绕过代理。请先核对例外名单，一键配置会原样保留它。';
  if (terminal?.port && terminal.port !== port)
    return '终端指向 ' + terminal.port + '，Clash 监听 ' + port + '。请核对启动脚本，重新打开终端后再导入摘要。';
  if (settings.port && settings.port !== port)
    return 'Claude 设置指向 ' + settings.port + '，Clash 监听 ' + port + '。可在“一键配置”中更新代理。';
  if (settings.localPair && settings.port === port)
    return '两项代理变量均指向 ' + port + '。请在新开的 Claude Code 会话中核对连接，出口检测仅代表工具箱。';
  if (settings.kind === 'remote' || settings.override)
    return '已有其他代理或自定义接入。请核对目标服务的代理要求。';
  return '可用“一键配置”将 Claude Code 代理指向本机端口 ' + port + '。';
}

export function localWarnings(local: LocalProtection, terminal: Terminal | null) {
  const { context } = local;
  const notes = new Set<string>();
  const blocker = proxyBlocker(local);
  if (blocker) notes.add(blocker);
  if (terminal && !terminal.installed) notes.add('启动终端未找到 claude，请检查安装位置和 PATH。');
  const problems = new Map<string, string[]>();
  for (const [name, info] of [['终端', terminal], ['用户设置', context.settings], ['工具箱进程', context.process]] as const) {
    if (!info) continue;
    for (const note of proxyAdvice(info, context.clashPort)) {
      problems.set(note, [...(problems.get(note) ?? []), name]);
    }
  }
  for (const [note, sources] of problems) notes.add(sources.join('、') + ' · ' + note);
  if (context.systemProxy?.kind === 'local' && context.clashPort && context.systemProxy.port !== context.clashPort)
    notes.add('Windows 的 HTTPS 代理与 Clash 端口不同。若按应用分流，可保留差异。请分别核对浏览器和终端。');
  const web = browserWarning(context);
  if (web) notes.add(web);
  if (local.capture === '已配置' && local.tun !== '运行中')
    notes.add('已保存接管配置，但暂未确认 TUN 网卡正在运行。请核对 Clash 虚拟网卡和服务模式。');
  if (local.capture !== '已配置' || local.dns !== '已配置')
    notes.add('路由或 DNS 防护未确认。若希望系统流量由 Clash 接管，可先查看一键配置的变更范围。');
  const needsReview = local.policies.filter(policy => policy.state !== '已配置').map(policy => policy.name);
  if (needsReview.length) notes.add(needsReview.join('、') + ' 的 DNS 策略需核对。策略状态无法证明实际解析路径。');
  return [...notes];
}

export function exitWarnings(sample: ExitSample, reference: Reference | null) {
  const { exit, browser } = sample;
  const notes: string[] = [];
  if (!exit.ipv4 && !exit.ipv6) notes.push('ipify 未返回有效地址，无法建立出口对照。请检查 Clash 的连接日志。');
  if (!exit.quality) notes.push('未取得 IPPure 数据，IP 类型和风险系数未知。');
  if (reference && [exit.ipv4, exit.ipv6].some(ip => compareAddress(reference, ip) === 'different'))
    notes.push('代理出口与标记的参考地址不同。请核对节点切换、负载均衡和分流规则。');
  if (exit.quality && compareAddress(exit, exit.quality.ip) === 'different')
    notes.push('ipify 和 IPPure 看到的同协议出口不同，质量数据仅属于 IPPure 看到的地址。');
  if (sample.browserSkipped) notes.push('浏览器对照未执行。请检查代理出口和内置页面绑定端口，等其他网络检测结束后重试。');
  if (browser) {
    for (const family of ['ipv4', 'ipv6'] as const) {
      const name = family === 'ipv4' ? 'IPv4' : 'IPv6';
      if (browser[family] && !exit[family]) notes.push('浏览器有 ' + name + ' 出口，代理侧没有同协议样本。请核对该协议的路由。');
      if (compareAddress(exit, browser[family]) === 'different') notes.push('浏览器 ' + name + ' 与代理出口不同。请核对浏览器代理、分流和 TUN 接管。');
    }
    if (compareRtc(browser) === 'different') notes.push('WebRTC 返回了额外地址。请检查浏览器的 UDP 路径和虚拟网卡接管情况。');
    if (compareRtc(browser) === 'unknown') notes.push('WebRTC 样本或同协议浏览器地址不足，无法确认是否存在额外出口。');
    if (!browser.dns.complete) notes.push('DNS 有效来源不足四个，不能据此确认解析路径。');
  }
  return notes;
}
