import { endpoints, type Host, type Probe } from './claude-health';
import { normalIp, type BrowserExposure } from './claude-privacy';

declare global {
  interface Window {
    RoseClaudeCheck?: (host: Host, signal: AbortSignal) => Promise<Probe>;
    RoseClaudeExposure?: (signal: AbortSignal) => Promise<BrowserExposure>;
    RoseEchoIp?: (family: 4 | 6, signal: AbortSignal) => Promise<string | null>;
  }
}

// Run inside the same unprivileged /network document as the website checks.
// no-cors deliberately hides HTTP status, headers, and any response body.
window.RoseClaudeCheck = async (host, signal) => {
  if (!endpoints.some(([allowed]) => allowed === host)) throw Error('未知检测地址。');
  const start = performance.now(), limit = AbortSignal.timeout(8000);
  let state: Probe['state'];
  try {
    await fetch('https://' + host + '/', {
      method: 'HEAD', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      // Fetch requires redirect=follow in no-cors mode. Only the independent
      // native check can report the original status before redirects.
      mode: 'no-cors', redirect: 'follow', signal: AbortSignal.any([signal, limit]),
    });
    state = 'opaque';
  } catch {
    state = signal.aborted ? 'stopped' : limit.aborted ? 'timeout' : 'unknown';
  }
  return { host, state, status: null, milliseconds: Math.round(performance.now() - start) };
};

// Explicit opt-in only. Use the existing browser samplers, without changing
// the network page's selected tests, last results or address history.
window.RoseClaudeExposure = async signal => {
  signal.throwIfAborted();
  const bridge = window.RoseMyIP;
  const [ipv4, ipv6, rtc, sources] = await Promise.all([
    window.RoseEchoIp!(4, signal), window.RoseEchoIp!(6, signal),
    Promise.all(bridge.stunProviders.map(async provider => {
      const row = await bridge.probeRtc(provider.host, signal).catch(() => null);
      return { provider: provider.name, address: row?.status === 'ready' ? normalIp(row.address) : null };
    })),
    bridge.crosscheckDns(signal, () => {}).catch(() => []),
  ]);
  signal.throwIfAborted();
  const summary = bridge.summarizeCrosscheck(sources);
  return { ipv4, ipv6, rtc, dns: {
    addresses: summary.rows.map(row => row.address).sort(),
    providers: [...new Set(sources.filter(row => row.status === 'ready').map(row => row.sourceId))].sort(),
    complete: summary.complete,
  } };
};
